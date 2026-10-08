# @keewano/node-sdk

Keewano analytics SDK for Node.js services and processes. Built on `@keewano/core`; it reuses the same wire-compatible engine as the React Native SDK, with no React or React Native dependencies.

## Documentation

See the [Node.js guide](https://github.com/Keewano/TypeScript-SDK/blob/main/docs/nodejs.md) and the [documentation index](https://github.com/Keewano/TypeScript-SDK/blob/main/docs/README.md).

## Installation

```bash
npm install @keewano/node-sdk
```

Requires Node.js >= 20 (built-in global `fetch`).

## Relay model

The Node SDK runs as a relay: one server process reports analytics on behalf of many end users. It keeps no identity of its own.

- User id: required. Every report names the end user it is about (`Keewano.report*({ userId, ... })`, or `reportUserBatch({ userId, build })` to ship a user's queue at once), where `userId` is a UUID string or a numeric (up to 64-bit) `bigint`. Events with no user have nowhere to land, so a missing or all-zero user id is rejected.
- Install id: the end user's id. A device SDK uses a per-device install id to track an anonymous user until the real user id is known, which never happens on a server where the user id is always supplied. A relay has no per-device id, so each batch ships the id of the user it belongs to as its install id; the project id from the API key (or the `installId` override) is used only for a batch the process emits for itself.
- Data session id and batch numbers: per user. A user's queue is one data session, its batches are numbered from 0, and after `userIdleMs` of silence the user is forgotten; the next event opens a new session.
- No consent gate, no environment burst, no crash hook: a relay reports only what the host emits per user, not the process's own telemetry.

## Usage

```ts
import { Keewano } from '@keewano/node-sdk';

await Keewano.init({ apiKey: 'YOUR_API_KEY', dataDir: '/var/lib/my-service/keewano' });

const userId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
Keewano.reportInstallCampaign({ userId, campaign: 'summer_promo' });
Keewano.reportInAppPurchase({ userId, productName: 'gold_pack', price: { priceUsdCents: 499 } });

await Keewano.shutdown();
```

Each report names the end user. A user's events are aggregated into one batch and shipped after `userIdleMs` of silence (30 seconds by default), when the oldest queued event is `flushIntervalMs` old (also 30 seconds by default), sooner when the batch reaches 50 KB, and `reportUserBatch({ userId, build })` ships a user's queue at once. On a host whose disk does not outlive the process, pass `persistent: false` instead of a `dataDir`: batches then live in memory until shipped. `dataDir` is required unless you supply your own `storage`; there is no default location, because a directory holds batches addressed to one project; the processes of one service may share it, each takes a directory of its own inside it and ships what a dead one left behind. `shutdown` seals every queue and gives whatever is still queued a bounded chance to ship (3 seconds by default, `shutdownGraceMs` to change it), so the sequence above delivers even from a script that exits straight after reporting.

The `build` callback runs synchronously and receives a reporter scoped to that one user's batch. Using the reporter after `build` returns, or from an `async` build, throws instead of attributing events to the wrong user.

The surface is `init`, `shutdown`, `isReady`, one `report*` call per event family (each taking the end user's `userId`), and `reportUserBatch`. Versus the React Native SDK: relay-only (not single-user), no UI tracking, the user's id as the install id (not a per-device one), Node 20+, file-system storage.

## License

MIT
