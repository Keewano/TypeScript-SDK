/**
 * Contracts for the batch-queue write bookkeeping.
 */

import type { EncodedBatch, OnShipPassArgs, StorageAdapter } from '@keewano/core';

import type { WebSdkRuntime } from '../../types/runtime';

/**
 * Arguments of `persistQueuedBatches`.
 *
 * runtime - Session whose dispatcher is drained into the queue.
 * onBatchesSealed - Optional synchronous observer of the batches this
 *   persist sealed, invoked once before the first storage write and
 *   after the queue bookkeeping has been updated.
 * allocBatchNum - Numbering for the sealed batches when it is not the
 *   session's own: an identity switch writes the old identity's last
 *   batch after the session has moved on.
 * filenameSuffix - The suffix those batches are written under, for the
 *   same case; the session's own otherwise.
 * afterSwap - Optional synchronous hook the persist runs right after
 *   its swap, before the write; see core's `persistAccumulatedBatch`.
 */
interface PersistQueuedBatchesArgs {
  runtime: WebSdkRuntime;
  onBatchesSealed?: (batches: readonly EncodedBatch[]) => void;
  allocBatchNum?: () => number;
  filenameSuffix?: string;
  afterSwap?: () => void;
}

/**
 * Observers the send loop reports through, because it drains the same
 * queue from inside core.
 *
 * onPassEnd - Reports the end of every loop iteration's decision; the
 *   loop's own persist has settled by then.
 * onShipPass - Reports what a completed ship pass left on disk.
 */
interface QueueObservers {
  onPassEnd: () => void;
  onShipPass: (args: OnShipPassArgs) => void;
}

/**
 * Arguments of `readQueueSeed`.
 *
 * storage - The queue adapter.
 * filenameSuffix - Filename suffix of the session this page reports
 *   under.
 */
interface ReadQueueSeedArgs {
  storage: StorageAdapter;
  filenameSuffix: string;
}

/**
 * What a boot-time read of the queue directory tells the session.
 *
 * sessionNextBatchNum - One past the highest batch number on disk that
 *   carries this session's filename suffix (0 when none does). A
 *   continuing session numbers from its own files, so other tabs'
 *   sessions leave no gaps in its sequence.
 * queueEmpty - `true` only when the directory was read and held no
 *   batches. A read that failed reports `false`, because a session
 *   that cannot see the queue must not assume it is empty.
 */
interface QueueSeed {
  sessionNextBatchNum: number;
  queueEmpty: boolean;
}

export type { PersistQueuedBatchesArgs, QueueObservers, QueueSeed, ReadQueueSeedArgs };
