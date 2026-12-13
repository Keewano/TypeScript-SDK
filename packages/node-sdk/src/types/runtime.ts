/**
 * Node runtime singleton state. Extends the platform-agnostic
 * `KeewanoRuntime` contract (dispatcher, storage, installId, userId,
 * customEventSet, onboardingCounters, preSdkInFlight) with the Node relay
 * lifecycle fields below. Produced by `Keewano.init`, cleared by
 * `Keewano.shutdown`.
 *
 * The relay SDK keeps no self-telemetry, so several base fields are inert
 * or borrowed: `dispatcher` is the sink the shared `report*` functions
 * write to, `loopDispatcher` between calls and the reporting entity's
 * queue while a call is on the stack; `installId` is the process install
 * id (API-key claim, `config.installId` override, or the all-zero
 * server-relay marker), sent as `K-InstallId` only for a batch that
 * belongs to no entity (an entity batch ships the entity's id) and never
 * persisted to disk; `userId` is the all-zero "no user" marker;
 * `onboardingCounters` is swapped for the reporting entity's own map
 * while a call is on the stack.
 *
 * config - the caller-supplied config (re-init checks, send-loop wiring).
 * endpoint - resolved ingress URL (config override or library default).
 * shutdownGraceMs - how long teardown may spend shipping what is still
 *   queued; resolved once at init so exit reads a number, not a config.
 * dataSessionId - 16-byte UUID, freshly generated once per init, for a
 *   batch the process emits for itself; an entity batch carries the id of
 *   the entity's own session instead.
 * loopDispatcher - the empty dispatcher that drives the send loop's wait
 *   and wake; it never accumulates events.
 * batchesDir - directory under the storage root this process writes its
 *   batches to: its own one under the batches root with the default
 *   storage, the batches root itself with a custom adapter or no disk.
 * processDir - the lock and timers of that own directory; `null` with a
 *   custom adapter or no disk.
 * entities - the per-entity event queues, one data session each.
 * entityIdleMs - how long an entity may be silent before the queue is sealed
 *   and the entity forgotten.
 * flushIntervalMs - how long an event may wait in a queue while its entity
 *   stays active before the queue is sealed.
 * idleSweep - the interval that applies `entityIdleMs` and
 *   `flushIntervalMs`; `null` once shutdown has stopped it.
 * persistChain - tail of the chained writes of sealed entity batches;
 *   resolves to whether the latest write landed. Never rejects.
 * pendingPersists - the chained writes that have not settled yet; a
 *   caller that promised durability awaits the ones its own call started.
 * sendLoopAbort - AbortController that stops the background send loop on
 *   shutdown.
 * sendLoopPromise - resolves when the send loop has exited; `null` before
 *   the loop starts. Shutdown awaits it before clearing the runtime.
 * nextBatchNum - monotonic counter for the next batch the process emits
 *   for itself; seeded at init from the highest on-disk batchNum + 1 (0 on
 *   a fresh dataDir) so a restart never reuses a number an unsent batch
 *   carries. Entity batches number within their own session instead.
 */

import type { KEventDispatcher, KMultiUserDispatcher, KeewanoRuntime } from '@keewano/core';

import type { NodeKeewanoConfig } from './config';
import type { ProcessDir } from './processDir';

interface NodeRuntime extends KeewanoRuntime {
  config: NodeKeewanoConfig;
  endpoint: string;
  shutdownGraceMs: number;
  dataSessionId: Uint8Array;
  batchesDir: string;
  processDir: ProcessDir | null;
  loopDispatcher: KEventDispatcher;
  entities: KMultiUserDispatcher;
  entityIdleMs: number;
  flushIntervalMs: number;
  idleSweep: ReturnType<typeof setInterval> | null;
  persistChain: Promise<boolean>;
  pendingPersists: Set<Promise<boolean>>;
  sendLoopAbort: AbortController;
  sendLoopPromise: Promise<void> | null;
  nextBatchNum: number;
}

export type { NodeRuntime };
