/**
 * Where sealed entity batches go: one `.kwub` per batch under the entity
 * session's file-name suffix, then a wake of the send loop. Writes are
 * chained on the runtime so two seals never interleave their files,
 * and the chain's tail is what a caller awaits when it promised the
 * host durability (`reportEntityBatch`).
 */

import type { PersistSealedBatchesArgs } from '../types/persistSealed';

import { BinaryCodec, saveBatch } from '@keewano/core';

const CODEC = new BinaryCodec();

/**
 * Append the persistence of `sealed` to the runtime's chain and return
 * that step's own outcome: `true` when every batch landed.
 */
function enqueueSealedBatches(args: PersistSealedBatchesArgs): Promise<boolean> {
  const { runtime } = args;
  const step: Promise<boolean> = runtime.persistChain
    .then(() => persistSealedBatches(args))
    .finally(() => {
      runtime.pendingPersists.delete(step);
    });
  /** The stored tail never rejects, or one failed save would stall every later seal. */
  runtime.persistChain = step.catch(() => false);
  runtime.pendingPersists.add(step);
  return step;
}

async function persistSealedBatches({
  runtime,
  sealed,
}: PersistSealedBatchesArgs): Promise<boolean> {
  let saved = 0;
  for (const batch of sealed.batches) {
    try {
      await saveBatch({
        storage: runtime.storage,
        dir: runtime.batchesDir,
        codec: CODEC,
        batch,
        filenameSuffix: sealed.filenameSuffix,
      });
      saved += 1;
    } catch (error: unknown) {
      console.error('Keewano: batch save failed; dropping.', error);
    }
  }
  if (saved > 0) runtime.loopDispatcher.signalSend();
  return saved === sealed.batches.length;
}

export { enqueueSealedBatches };
