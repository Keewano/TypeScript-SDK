/**
 * Configuration accepted by `Keewano.init` on Node.
 *
 * The Node SDK runs in relay mode: a single server process reports
 * telemetry on behalf of many end users. It keeps no self-telemetry of
 * its own (no environment burst, no crash observer, no consent gate), so
 * the config is deliberately small - everything user-facing is supplied
 * per call through `Keewano.reportUserBatch`.
 *
 * apiKey - project-scoped secret sent as `K-Token`. Required.
 * endpoint - override the default ingress URL (staging / self-host).
 * getExtraHeaders - optional provider for extra HTTP headers attached to
 *   every request; resolved once per send-loop iteration, sync or async.
 * storage - custom `StorageAdapter`. Supply this or `dataDir`. A custom
 *   adapter gets the shared batches root and no per-process directory:
 *   one adapter instance serves one process.
 * dataDir - sandbox root for the default `NodeStorageAdapter`; ignored
 *   when `storage` is supplied. Required otherwise, except with
 *   `persistent: false`, and deliberately without a default: a queue
 *   directory holds batches addressed to one project, and a batch
 *   carries its own user and payload, so a process that finds a
 *   neighbour's file ships that neighbour's end users into its own
 *   project. A host-wide default made that the out-of-the-box
 *   configuration. Point it at a persistent location of this service's
 *   own, the same one across restarts. The processes and replicas of one
 *   service may share it: each takes a directory of its own inside it,
 *   and whatever a dead one leaves behind is shipped by a live one.
 * shutdownGraceMs - how long `shutdown()` may spend shipping what is
 *   still queued, in whole milliseconds. Defaults to 3000. `0` skips
 *   the drain and tears down immediately, leaving the queue for the
 *   next launch.
 * maxUsers - how many end users may hold an event queue at once.
 *   Defaults to 10000. When a new user arrives at the limit, the least
 *   recently active user's queue is sealed and shipped to make room.
 * userIdleMs - how long an end user may be silent before the queue is
 *   sealed, shipped and the user forgotten, in whole milliseconds.
 *   Defaults to 30000. The next event of that user opens a new data
 *   session numbered from 0.
 * flushIntervalMs - how long an event may wait in a user's queue while
 *   the user stays active, in whole milliseconds. Defaults to 30000.
 *   When the oldest queued event reaches this age the queue is sealed
 *   and shipped, so a busy user's events are not held until the 50 KB
 *   cut.
 * persistent - whether what the SDK writes outlives the process.
 *   Defaults to `true`. `false` is for a host whose disk does not (a
 *   container without a volume): batches are kept in memory instead of
 *   on disk, no `dataDir` or `storage` is taken, and whatever has not
 *   shipped when the process dies is gone - so call `shutdown()` on the
 *   termination signal, which flushes everything still held.
 * installId - override the process install id (a 36-char hyphenated
 *   UUID), sent for a batch that belongs to no end user; a user batch
 *   ships the user's id. Defaults to the project id from the API key.
 * customEventSet - schema for the host's custom events, produced by
 *   `@keewano/codegen`. When present the send loop registers it once per
 *   session before any batch ships.
 */

import type { CustomEventSet, StorageAdapter } from '@keewano/core';

interface NodeKeewanoConfigBase {
  apiKey: string;
  endpoint?: string;
  getExtraHeaders?: () => Record<string, string> | Promise<Record<string, string>>;
  installId?: string;
  customEventSet?: CustomEventSet;
  shutdownGraceMs?: number;
  maxUsers?: number;
  userIdleMs?: number;
  flushIntervalMs?: number;
}

/**
 * Name the directory, bring the adapter, or declare the disk disposable
 * (`persistent: false`), never none of them: the union is what makes
 * the host-wide default unrepresentable rather than merely discouraged.
 *
 * The `dataDir` branch is last on purpose. TypeScript reports the final
 * member when nothing matches, and a caller who forgot both is far more
 * likely to want the directory than to want to write an adapter - with
 * the branches the other way round the compiler tells them `storage` is
 * missing and sends them off to implement one.
 */
type NodeKeewanoConfig = NodeKeewanoConfigBase &
  (
    | { persistent: false; dataDir?: never; storage?: never }
    | { storage: StorageAdapter; dataDir?: never; persistent?: true }
    | { dataDir: string; storage?: never; persistent?: true }
  );

export type { NodeKeewanoConfig, NodeKeewanoConfigBase };
