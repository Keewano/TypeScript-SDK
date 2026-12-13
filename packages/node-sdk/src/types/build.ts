/**
 * Argument bags for the lifecycle construction helpers in `build.ts`.
 */

import type {
  CustomEventSet,
  KEventDispatcher,
  KMultiUserDispatcher,
  StorageAdapter,
} from '@keewano/core';

import type { NodeKeewanoConfig } from './config';
import type { ProcessDir } from './processDir';

/**
 * Inputs for `buildDispatcher`, shared by the inert send-loop dispatcher
 * (built at init) and the per-entity batch dispatcher (built per
 * `reportEntityBatch`).
 *
 * installId - 16-byte UUID stamped on the dispatcher's batches; the relay's
 *   project id, or all-zero when the API key carries none (the dispatcher
 *   accepts the all-zero server-relay sentinel). Never persisted to disk,
 *   and not what an entity batch ships as `K-InstallId` (that is the entity's id).
 * userId - 16-byte UUID for this dispatcher. All-zero "no user" marker for
 *   the inert dispatcher; the entity's id for a per-entity batch.
 * dataSessionId - 16-byte non-zero session UUID for this run.
 * customEventSet - optional codegen event set; seeds the batch version.
 */
interface BuildDispatcherArgs {
  installId: Uint8Array;
  userId: Uint8Array;
  dataSessionId: Uint8Array;
  customEventSet: CustomEventSet | undefined;
}

/**
 * Inputs for `buildRuntime`.
 *
 * config - caller-supplied init config.
 * endpoint - resolved ingress URL.
 * shutdownGraceMs - resolved teardown drain budget, in milliseconds.
 * storage - resolved storage adapter.
 * batchesDir - directory the batches are written to (see {@link NodeRuntime}).
 * processDir - this process's own directory handle, or `null`.
 * dispatcher - the constructed inert send-loop dispatcher.
 * entities - the per-entity queues, built with the persistence hook wired.
 * entityIdleMs - resolved idle window for the queues.
 * flushIntervalMs - resolved bound on how long an event waits while its
 *   entity stays active.
 * installId - 16-byte relay install id (see {@link NodeRuntime}).
 * userId - 16-byte all-zero "no user" marker.
 * dataSessionId - 16-byte session UUID for this run.
 */
interface BuildRuntimeArgs {
  config: NodeKeewanoConfig;
  endpoint: string;
  shutdownGraceMs: number;
  storage: StorageAdapter;
  batchesDir: string;
  processDir: ProcessDir | null;
  dispatcher: KEventDispatcher;
  entities: KMultiUserDispatcher;
  entityIdleMs: number;
  flushIntervalMs: number;
  installId: Uint8Array;
  userId: Uint8Array;
  dataSessionId: Uint8Array;
}

export type { BuildDispatcherArgs, BuildRuntimeArgs };
