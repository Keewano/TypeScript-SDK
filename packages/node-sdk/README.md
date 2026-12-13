# @keewano/node-sdk

Keewano analytics SDK for Node.js services and processes. It reports analytics from a server, not
a device: one process relays events on behalf of many entities. It is the right fit for
server-authoritative events - an order your checkout service confirms, a subscription renewal a
billing webhook receives, usage credits your SaaS backend grants, a reservation your booking service
books - attributed to the entity who triggered them. A game server that validates purchases for its
players works the same way.

Built on `@keewano/core`; it reuses the same wire-compatible engine as the React Native SDK, with no React or React Native dependencies.

## Installation

```bash
npm install @keewano/node-sdk
```

Requires Node.js >= 20 (built-in global `fetch`). There is no native code and no React dependency.

`dataDir` deliberately has no default. A queue holds batches addressed to one project, and each
batch carries its own entity, so a process that finds a neighbour's file ships that neighbour's
entities into its own project. Point `dataDir` at a private, persistent location: the same one across
restarts, a different one per service and per replica.

## Relay model

The Node SDK runs as a relay: one server process reports analytics on behalf of many entities. It keeps no identity of its own.

- Entity id: required. Every report names the entity it is about (`Keewano.report*({ entityId, ... })`, or `reportEntityBatch({ entityId, build })` to ship an entity's queue at once), where `entityId` is a UUID string or a numeric (up to 64-bit) `bigint`. Events with no entity have nowhere to land, so a missing or all-zero entity id is rejected. The earlier user names (`userId`, `reportUserBatch`, `maxUsers`, `userIdleMs` and their types) still work and are deprecated.
- Install id: the entity's id. A device SDK uses a per-device install id to track an anonymous user until the real user id is known, which never happens on a server where the entity id is always supplied. A relay has no per-device id, so each batch ships the id of the entity it belongs to as its install id; the project id from the API key (or the `installId` override) is used only for a batch the process emits for itself.
- Data session id and batch numbers: per entity. An entity's queue is one data session, its batches are numbered from 0, and after `entityIdleMs` of silence the entity is forgotten; the next event opens a new session.
- No consent gate, no environment burst, no crash hook: a relay reports only what the host emits per entity, not the process's own telemetry.

## Usage

```ts
import { Keewano } from '@keewano/node-sdk';

await Keewano.init({ apiKey: 'YOUR_API_KEY', dataDir: '/var/lib/my-service/keewano' });

// e.g. in the handler that confirms a plan upgrade
const entityId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
Keewano.reportInstallCampaign({ entityId, campaign: 'summer_promo' });
Keewano.reportInAppPurchase({
  entityId,
  productName: 'pro_annual',
  price: { priceUsdCents: 9900 },
});

await Keewano.shutdown();
```

Each report names the entity. An entity's events are aggregated into one batch and shipped after `entityIdleMs` of silence (30 seconds by default), when the oldest queued event is `flushIntervalMs` old (also 30 seconds by default), sooner when the batch reaches 50 KB, and `reportEntityBatch({ entityId, build })` ships an entity's queue at once. On a host whose disk does not outlive the process, pass `persistent: false` instead of a `dataDir`: batches then live in memory until shipped. `dataDir` is required unless you supply your own `storage`; there is no default location, because a directory holds batches addressed to one project; the processes of one service may share it, each takes a directory of its own inside it and ships what a dead one left behind. `shutdown` seals every queue and gives whatever is still queued a bounded chance to ship (3 seconds by default, `shutdownGraceMs` to change it), so the sequence above delivers even from a script that exits straight after reporting.

The `build` callback runs synchronously and receives a reporter scoped to that one entity's batch. Using the reporter after `build` returns, or from an `async` build, throws instead of attributing events to the wrong entity.

The surface is `init`, `shutdown`, `isReady`, one `report*` call per event family (each taking the entity's `entityId`), and `reportEntityBatch`. Versus the React Native SDK: relay-only (not single-user), no UI tracking, the entity's id as the install id (not a per-device one), Node 20+, file-system storage.

## Custom events

For events specific to your product beyond the built-in set, see
[Custom Events Codegen](https://docs.keewano.com/sdks/keewano-codegen) and use the `node` target. Each
event gets two helpers: one that takes the entity's id - `reportCartItemCount(entityId, 3)` - and a
`batch` twin that takes the per-batch reporter inside `reportEntityBatch` -
`batchReportCartItemCount(reporter, 3)`.

## Documentation

|                                                                                           |                                                              |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [Node.js (Server Relay)](https://docs.keewano.com/sdks/typescript-sdk/nodejs)             | The full server guide - batches, identity, offline, shutdown |
| [Configuration](https://docs.keewano.com/sdks/typescript-sdk/configuration)               | Every `init` option                                          |
| [Event Types](https://docs.keewano.com/sdks/typescript-sdk/event-types)                   | The full map of events                                       |
| [In-App Purchases](https://docs.keewano.com/sdks/typescript-sdk/in-app-purchases)         | Purchases and granted items                                  |
| [Subscription Revenue](https://docs.keewano.com/sdks/typescript-sdk/subscription-revenue) | Recurring revenue and perks                                  |
| [Item Economy](https://docs.keewano.com/sdks/typescript-sdk/item-economy)                 | Credits, points and balances: exchanges and resets           |
| [Custom Events](https://docs.keewano.com/sdks/typescript-sdk/custom-events)               | Your own typed events                                        |
| [All TypeScript guides](https://docs.keewano.com/sdks/typescript-sdk)                     | Every guide shared by the TypeScript SDKs                    |

## License

MIT
