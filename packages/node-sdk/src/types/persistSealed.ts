/**
 * Args bag for `enqueueSealedBatches` and `persistSealedBatches`.
 *
 * runtime - The installed runtime; owns the storage, the persist chain
 *   and the loop dispatcher that is woken once the batches are on disk.
 * sealed - What one seal of an entity queue handed over.
 */

import type { SealedUserBatches } from '@keewano/core';

import type { NodeRuntime } from './runtime';

interface PersistSealedBatchesArgs {
  runtime: NodeRuntime;
  sealed: SealedUserBatches;
}

export type { PersistSealedBatchesArgs };
