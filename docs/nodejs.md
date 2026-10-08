[Back to overview](README.md)

# Node.js (Server Relay)

The Node.js SDK reports Keewano analytics from a server, not a device. One process
relays events on behalf of many end users: every report names the user it is about, the
SDK aggregates each user's events into batches tagged with that user's id, and ships them.
The wire format is identical to the React Native SDK, so the same backend ingests both.

It is the right fit for server-authoritative events - a purchase your backend validates,
a subscription a billing webhook confirms, an item your economy service grants - that you
want attributed to the player who triggered them.

## 1. Install

```bash
npm install @keewano/node-sdk
```

Requires Node.js >= 20 (the SDK uses the built-in global `fetch`). There is no native
code and no React dependency.

## 2. Initialise

Call `init` once when your process starts. It needs two things: your `apiKey`, and
where to keep batches on disk - either a `dataDir` for the built-in storage or your
own `storage` adapter.

```typescript
import { Keewano } from '@keewano/node-sdk';

await Keewano.init({
  apiKey: 'your-project-api-key',
  dataDir: '/var/lib/my-service/keewano',
});
```

There is deliberately no default directory. A queue holds batches addressed to one
project, and each batch carries its own end user, so a process that finds a neighbour's
file ships that neighbour's users into its own project. Point `dataDir` at a private,
persistent location: the same one across restarts, a different one per service and per
replica.

Unlike the device SDKs, `init` does nothing on its own - no environment burst, no
background listeners. It only prepares the send loop and the per-user queues. Every event
is supplied later, per user, through the report calls or `reportUserBatch`.

### Configuration

| Option            | Type                                          | Default              | What it does                                                                                                                                                                                                                                                                                                                   |
| ----------------- | --------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apiKey`          | `string`                                      | (required)           | Your project key, sent as the `K-Token` header.                                                                                                                                                                                                                                                                                |
| `endpoint`        | `string`                                      | production URL       | Override the ingress URL. Useful for staging or self-host.                                                                                                                                                                                                                                                                     |
| `dataDir`         | `string`                                      | (required)           | Directory the default storage uses for on-disk batches. Required unless you supply `storage` or set `persistent: false`; ignored when you supply `storage`. Belongs to one service; its processes and replicas may share it - see [Many processes, one `dataDir`](#many-processes-one-datadir).                                |
| `storage`         | `StorageAdapter`                              | `NodeStorageAdapter` | Custom storage backend; replaces the file-system default. Gets the shared `keewano` root and no per-process directory: one adapter instance, one process.                                                                                                                                                                      |
| `installId`       | `string`                                      | project id           | Override the process install id (a 36-char hyphenated UUID). Defaults to the project id from the API key. A batch that belongs to an end user ships that user's id as its install id, so this value reaches the wire only for a batch the process emits for itself.                                                            |
| `getExtraHeaders` | `() => Record<string,string> \| Promise<...>` | none                 | Extra HTTP headers on every request (for example an auth token for a proxy in front of staging). Resolved once per send cycle, so a short-lived token can refresh. Reserved `K-*` / `Content-*` headers always win.                                                                                                            |
| `customEventSet`  | `CustomEventSet`                              | none                 | Your generated custom-events schema. See [Custom Events](custom-events.md).                                                                                                                                                                                                                                                    |
| `shutdownGraceMs` | `number`                                      | `3000`               | How long `shutdown` may spend shipping what is still queued. `0` skips that entirely and leaves the queue for the next run.                                                                                                                                                                                                    |
| `maxUsers`        | `number`                                      | `10000`              | How many end users may hold an event queue at once. At the limit, the least recently active user's queue is sealed and shipped to make room. Bounds memory: at most `maxUsers` queues of 50 KB of events each.                                                                                                                 |
| `userIdleMs`      | `number`                                      | `30000`              | How long a user may be silent before the queue is sealed, shipped and the user forgotten. The next event of that user opens a new data session numbered from 0. Checked four times per window (never more often than every 250 ms), so a seal lands within 1.25 windows, or the window plus 250 ms for windows under a second. |
| `flushIntervalMs` | `number`                                      | `30000`              | How long an event may wait in a user's queue while the user stays active. When the oldest queued event reaches this age the queue is sealed and shipped, so a busy user's events are not held until the 50 KB cut. Checked on the same schedule as `userIdleMs`.                                                               |
| `persistent`      | `boolean`                                     | `true`               | Set to `false` on a host whose disk does not outlive the process (a container without a volume): batches are kept in memory instead of on disk and no `dataDir` or `storage` is taken. See [No persistent disk](#no-persistent-disk).                                                                                          |

> [!NOTE]
> The Node SDK has no consent gate and no opt-out flags. Those belong to the device SDKs,
> which capture user behaviour automatically; a relay only ships what you hand it per user.

## 3. Report events for a user

Every report call names the end user it is about. The event joins that user's queue; the
SDK aggregates a user's events into one batch and ships it when the user has been silent
for `userIdleMs` (30 seconds by default), when the oldest queued event is `flushIntervalMs`
old (also 30 seconds by default), when the batch reaches 50 KB, when the user is evicted to
make room for others, or on `shutdown`.

```typescript
const userId = '11111111-1111-4111-8111-111111111111';

Keewano.reportInAppPurchase({ userId, productName: 'gold_pack', price: { priceUsdCents: 499 } });
Keewano.reportInAppPurchaseItemsGranted({
  userId,
  productName: 'gold_pack',
  items: [{ name: 'gold', count: 1000 }],
});
Keewano.reportOnboardingMilestone({ userId, name: 'tutorial_done' });
```

The calls are synchronous and return nothing: the event is in the user's queue when they
return. They throw for an invalid or empty `userId`, and before `init` has finished.

### Sessions and memory

A user's queue is one data session. It is created the first time the user is seen, its
batches are numbered from 0, and it ends when the user is silent for `userIdleMs` or is
evicted: the queue is sealed, shipped and forgotten. The next event of that user opens a
new session, again numbered from 0, which is how the backend tells the two visits apart.

At most `maxUsers` users (10000 by default) hold a queue at once; when a new user arrives
at the limit, the least recently active user's queue is sealed and shipped to make room.
A queue is sealed as soon as it holds 50 KB of events, so memory is bounded by
`maxUsers` times 50 KB plus bookkeeping.

### Flush a user now: `reportUserBatch`

`reportUserBatch` collects the events of its `build` callback into the user's queue and
seals that queue at once, including whatever the per-user calls had already queued for
that user. Use it when a caller needs the batch on its way now - a webhook that must not
wait for the idle window, or a script that reports and exits.

```typescript
await Keewano.reportUserBatch({
  userId: '11111111-1111-4111-8111-111111111111',
  build: (user) => {
    user.reportInAppPurchase({ productName: 'gold_pack', price: { priceUsdCents: 499 } });
    user.reportInAppPurchaseItemsGranted({
      productName: 'gold_pack',
      items: [{ name: 'gold', count: 1000 }],
    });
  },
});
```

The promise resolves once the batch is persisted (on disk, or in memory with
`persistent: false`); it ships on the next send-loop
pass, which is woken immediately. If the batch cannot be written (disk full, permissions),
the promise rejects and the events of that call are not queued - handle or log the
rejection on your side. One exception: a queue large enough to split into multiple
batches can lose one batch to a failed write while the others land; those will ship, so
re-reporting the same events after a rejection can duplicate them on the server. A
`build` that throws leaves the events it already emitted in the user's queue, where they
ship with the next seal. A `build` that emits nothing into an empty queue writes nothing
and ships nothing.

### Identifying the user

`userId` is required - a batch with no user has nowhere to land. It accepts either form:

```typescript
// a 36-char hyphenated UUID
await Keewano.reportUserBatch({ userId: '11111111-1111-4111-8111-111111111111', build });

// or a numeric id (up to 64-bit), passed as a bigint
await Keewano.reportUserBatch({ userId: 1234567890n, build });
```

A numeric id is packed into the last 8 bytes of the user UUID, the same layout the device
SDKs use for `setUserId`, so the backend sees one consistent identity per player. The
all-zero / empty id is rejected.

### The build callback must be synchronous

The reporter is only live for the duration of the `build` call. Keep `build` synchronous
and emit every event inline. Three misuses throw rather than silently mis-attributing
events:

- an `async` build (the SDK rejects the returned promise),
- using the `user` reporter after `build` has returned (a captured reference),
- calling `reportUserBatch` again from inside a `build` (a nested call).

```typescript
// WRONG - the reporter is dead once build returns
let captured;
await Keewano.reportUserBatch({
  userId,
  build: (user) => {
    captured = user;
  },
});
captured.reportInstallCampaign('promo'); // throws

// WRONG - async build is rejected
await Keewano.reportUserBatch({
  userId,
  build: async (user) => {
    await load();
  },
}); // rejects
```

Do any async work - load the data, validate the receipt - BEFORE the call, then emit
synchronously inside `build`.

> [!NOTE]
> Onboarding-milestone dedup is scoped per user session (the lifetime of the user's
> queue), so the same milestone reported for two different users never collides, and a
> repeat for the same user within the session is numbered.

### Wrap it once

The `userId` + `build` pair is the attribution contract, but you do not have to spell it
out at every call site. Write one thin helper module and call one-liners everywhere:

```typescript
// analytics.ts - written once
import type { UserReporter } from '@keewano/node-sdk';

import { Keewano } from '@keewano/node-sdk';

export const track = (userId: string | bigint, emit: (user: UserReporter) => void) =>
  Keewano.reportUserBatch({ userId, build: emit });

export const trackPurchase = (userId: string, productName: string, priceUsdCents: number) =>
  track(userId, (user) => {
    user.reportInAppPurchase({ productName, price: { priceUsdCents } });
  });
```

```typescript
// any other module
import { trackPurchase } from './analytics';

await trackPurchase(playerId, 'gold_pack', 499);
```

### Many components, one process

`Keewano` is a process-wide singleton. Call `init` once in your entry point; every other
module just imports `Keewano` (or your helper) and reports - no instance passing, no
wiring. Reports for the same user from different components join that user's queue;
different users never share a batch.

Two rules keep components independent:

- Do not call `reportUserBatch` from inside another call's `build` (it throws
  "nested call inside build"). If handler A triggers component B, let B report after A's
  `build` has returned.
- Report per webhook / per action as events happen; the SDK aggregates each user's
  events into batches on its own.

Separate processes (microservices, pm2 cluster workers) each run their own `init`; they may
share one `dataDir` - see [Many processes, one `dataDir`](#many-processes-one-datadir).

## 4. What you can report

Every report takes the end user: `Keewano.reportX({ userId, ... })` directly, or
`user.reportX(...)` inside a `reportUserBatch` build. Each one behaves exactly as it does
on the device SDKs - follow the linked guide and add `userId` to the arguments; the calls
that take a single string there take `{ userId, name }`, `{ userId, campaign }`,
`{ userId, language }` and `{ userId, message }` here.

| Method(s)                                                     | Guide                                           |
| ------------------------------------------------------------- | ----------------------------------------------- |
| `reportInAppPurchase`, `reportInAppPurchaseItemsGranted`      | [In-App Purchases](in-app-purchases.md)         |
| `reportAdOffered`, `reportAdRevenue`, `reportAdItemsGranted`  | [Ad Revenue](ad-revenue.md)                     |
| `reportSubscriptionRevenue`, `reportSubscriptionItemsGranted` | [Subscription Revenue](subscription-revenue.md) |
| `reportItemsExchange`, `reportItemsReset`                     | [Item Economy](item-economy.md)                 |
| `reportOnboardingMilestone`                                   | [Tutorial Tracking](onboarding.md)              |
| `reportABTestGroupAssignment`                                 | [A/B Tests](ab-testing.md)                      |
| `reportInstallCampaign`, `reportGameLanguage`                 | [Marketing Campaign](install-campaign.md)       |
| `reportCustomEvent`                                           | [Custom Events](custom-events.md)               |
| `logError`                                                    | a free-form error string for this user          |

> [!NOTE]
> UI events (button clicks, windows, screens) and the identity / consent calls are not
> part of the relay surface - they describe one device's session, which a server does not
> have.

## 5. Custom events

Declare your events with `@keewano/codegen` - the first `add` creates
`keewano.events.json` in the directory you run it from - then generate a typed schema
targeting the Node relay, with `--code` naming the directory the module is written into:

```bash
npx @keewano/codegen add BestScore --type uint
npx @keewano/codegen --target node --code src/analytics
```

Pass the generated `customEventSet` to `init` (the send loop registers it once per session,
before the first batch ships), then emit through the generated wrappers - or
`user.reportCustomEvent(...)` directly - inside a `build` callback:

```typescript
import { Keewano } from '@keewano/node-sdk';
import { customEventSet, reportBestScore } from './src/analytics/keewano-events.generated';

await Keewano.init({ apiKey: '...', dataDir: '/var/lib/my-service/keewano', customEventSet });
await Keewano.reportUserBatch({
  userId,
  build: (user) => reportBestScore(user, 12345),
});
```

The `node` target emits wrappers that take the per-batch `UserReporter` as their first
argument. See [Custom Events](custom-events.md) and the [Codegen Reference](codegen.md).

## 6. Offline and persistence

With the default file-system adapter, every batch is written to disk before any
network attempt, so a crash or a dropped connection does not lose already-persisted
data. If you supply `storage`, that durability guarantee depends on the adapter's
implementation. The send loop retries on its own schedule and the store is bounded by
a size cap. This is the same engine the device SDKs use - see
[Offline Analytics](offline.md) for the full behaviour.

### No persistent disk

On a host whose disk does not outlive the process - a Kubernetes pod without a volume, a
container that is replaced rather than restarted - a `dataDir` would only cost writes.
Pass `persistent: false` instead of a `dataDir` or `storage`:

```typescript
await Keewano.init({ apiKey: 'your-project-api-key', persistent: false });
```

Batches then wait in memory until shipped; the send loop, its retries and the size cap
work exactly as with a disk. Two things follow. What the process has not shipped when it
dies is gone, so keep `flushIntervalMs` within what you can afford to lose and call
`shutdown` on the termination signal: Kubernetes sends SIGTERM and waits
`terminationGracePeriodSeconds` (30 by default) before SIGKILL, so a handler like the one
below, with `shutdownGraceMs` under that, ships everything still held. And memory is bounded
by `maxUsers` queues of 50 KB plus the 50 MB cap on batches waiting to ship.

```typescript
process.on('SIGTERM', () => {
  Keewano.shutdown().finally(() => process.exit(0));
});
```

### Many processes, one `dataDir`

The processes of one service - `cluster` workers, pm2 instances, replicas sharing a
volume - may point at the same `dataDir`. Each process takes a directory of its own under
it (`keewano/<host>-<pid>-<random>/`) and writes only there, so no file is ever shipped
twice or overwritten by a neighbour. The directory carries a lock the process rewrites
every 5 seconds. Every process also looks around every 15 seconds: a neighbouring
directory whose owner is gone - its process no longer exists on this host, or its lock has
not been rewritten for 30 seconds - is claimed with one atomic rename and its batches are
shipped by the finder. A restart therefore picks up what the previous run left behind at
once, and a crashed worker's batches leave with the next sweep of any live one. Batches an
older version left directly under `keewano/` are picked up the same way. A clean
`shutdown` removes the lock; the directory is unclaimed from then on and goes with the next
sweep. The 50 MB cap on batches waiting to ship applies to each process directory.

Two things to keep in mind. Directories of one service only: a batch carries its own user
and project, so a process that finds another service's file would ship that service's
users into its own project. And the 30-second silence rule assumes the processes sharing
a `dataDir` agree on the time of day, which holds on one host and on hosts with
synchronized clocks; a process paused for longer than that (a debugger, a frozen
container) loses its directory to a neighbour, which ships what it held; the paused
process starts a fresh directory when it resumes.

Restarting a process is safe: on init the SDK adopts what the previous run left behind and
resumes batch numbering after the highest number it finds, so a restart never overwrites or
renumbers batches a previous run left behind. User sessions do not survive a restart: a
user seen again afterwards starts a new session, numbered from 0 under a new file-name
suffix, so the files of the old session are not overwritten either.

## 7. Shutting down

The send loop runs for the life of the process; you rarely need to stop it. On a clean
exit, call `shutdown` to stop the send loop and release resources:

```typescript
await Keewano.shutdown();
```

`shutdown` first seals every user queue onto disk, so events reported through the
per-user calls and still waiting for their idle window are not lost. What is on disk and
not yet shipped gets one bounded chance
to leave before the loop stops - `shutdown` waits up to `shutdownGraceMs` (3 seconds by
default) for the queue to drain, and gives up early if a pass makes no progress, so an
unreachable endpoint never stalls your exit. This matters most for a script or a job
that reports and exits immediately: a long-lived server has a loop that would have
shipped the batch anyway, but a one-shot process has no next run to sweep it.

Whatever the grace does not cover stays on disk for the next run of the same `dataDir`;
with `persistent: false` it is lost with the process. Set `shutdownGraceMs: 0` to skip the
drain and exit at once.

`Keewano.isReady()` returns `true` once `init` has installed the runtime. Calling a
report before that throws ("SDK not initialized"), so `await` your `init` call during
process startup before reporting.

Awaiting `init` is not on its own proof that the SDK started: it returns without starting
the send loop when the `apiKey` is missing, empty, whitespace-only, or malformed
(surrounding whitespace, control characters, or characters outside the ByteString range,
any of which would fail the transport's header check on every attempt). Each of those
logs the reason, and `isReady()` stays `false` - check it if a caller needs to know.
`init` does reject when the `dataDir` cannot be written: its first write is the lock that
marks this process's directory, and a directory without one would be taken by a
neighbour's sweep while this process writes into it.

## How it differs from the device SDKs

|              | React Native / Expo                         | Node.js                                                 |
| ------------ | ------------------------------------------- | ------------------------------------------------------- |
| Model        | one device, one user                        | one process, many users                                 |
| Events       | mostly automatic (taps, screens, lifecycle) | explicit, per user                                      |
| Identity     | anonymous install id, then `setUserId`      | `userId` required per batch; install id = the user's id |
| Consent gate | optional                                    | none                                                    |
| Storage peer | `react-native-fs` / `expo-file-system`      | Node file system (built-in)                             |

---

Related: [In-App Purchases](in-app-purchases.md) | [Custom Events](custom-events.md) | [Offline Analytics](offline.md) | [Data Format](data-format.md)
