/**
 * The origin's `.kwub` queue as this session writes it, plus the two
 * facts the exit path gates on: whether sending now can reorder the
 * session, and whether the server already knows the schema hash the
 * batches carry.
 *
 * Both facts are only correct while EVERY writer reports, so they are
 * assigned in this module alone, with the one exception below: the
 * facade's and the send loop's persists all run through
 * {@link persistQueuedBatches}, the send loop reports its ship passes
 * and pass ends through {@link queueObservers}, and
 * {@link canSendAtExit} is the single read. A future flush path that forgets the bookkeeping cannot
 * compile its way past the wrapper. The exception is the exit
 * journal: it queues a page's tail outside both paths, so it lowers
 * `exitSendSafe` itself.
 */

import type { EncodedBatch } from '@keewano/core';

import type {
  PersistQueuedBatchesArgs,
  QueueObservers,
  QueueSeed,
  ReadQueueSeedArgs,
} from './types/batchQueue';
import type { WebSdkRuntime } from '../types/runtime';

import { listBatches, persistAccumulatedBatch } from '@keewano/core';

import { allocBatchNum } from '../runtime';

/** Directory name (relative to the queue storage adapter root) under which batch files live. */
const BATCHES_DIR = 'keewano';

/**
 * Read what a previous visit left behind, which decides two things at
 * once: where a continuing session's batch numbering resumes, and
 * whether the exit path may send at all.
 *
 * A listing failure must not fail boot, so it reports the numbering it
 * would have used for an empty queue - a same-second overwrite is the
 * accepted worst case - while reporting the queue as NOT empty, since
 * a session that could not see the directory has no grounds to claim
 * nothing is waiting in it.
 */
async function readQueueSeed({ storage, filenameSuffix }: ReadQueueSeedArgs): Promise<QueueSeed> {
  try {
    const files = await listBatches({ storage, dir: BATCHES_DIR });
    let maxSessionBatchNum = -1;
    for (const file of files) {
      if (file.filenameSuffix === filenameSuffix && file.batchNum > maxSessionBatchNum) {
        maxSessionBatchNum = file.batchNum;
      }
    }
    return {
      sessionNextBatchNum: maxSessionBatchNum + 1,
      queueEmpty: files.length === 0,
    };
  } catch {
    return { sessionNextBatchNum: 0, queueEmpty: false };
  }
}

/**
 * Drain whatever the dispatcher accumulated into the queue, wired to
 * this session's storage, codec, batch numbering and filename suffix.
 * It waits while a page back from the back/forward cache settles which
 * session that is. A caller sealing under another numbering and suffix
 * (an identity switch writing the old identity's last batch) passes its
 * own, with the hook the persist runs after its swap.
 *
 * @returns Core's persist result: `true` when every sealed slice
 *   landed on disk or there was nothing to persist.
 */
function persistQueuedBatches(args: PersistQueuedBatchesArgs): Promise<boolean> {
  const { runtime } = args;
  const { returning } = runtime.session;
  if (returning !== null) return returning.then(() => persistQueuedBatches(args));
  const filenameSuffix = args.filenameSuffix ?? runtime.batchFilenameSuffix;
  return persistAccumulatedBatch({
    storage: runtime.queueStorage,
    dispatcher: runtime.dispatcher,
    dir: BATCHES_DIR,
    allocBatchNum: args.allocBatchNum ?? (() => allocBatchNum(runtime)),
    filenameSuffix,
    codec: runtime.codec,
    ...(args.afterSwap === undefined ? {} : { afterSwap: args.afterSwap }),
    onBatchesSealed: (batches: readonly EncodedBatch[]) => {
      /**
       * These batches are queued from this moment on, so a later exit
       * may not send past them - including the ones handed to an exit
       * send below, whose delivery is never confirmed.
       */
      runtime.exitSendSafe = false;
      runtime.lastSealed = batches;
      runtime.lastSealedSuffix = filenameSuffix;
      args.onBatchesSealed?.(batches);
    },
  }).finally(() => releaseLastSealed(runtime));
}

/**
 * Persists are serialized per dispatcher, and each one brackets its
 * seal-to-save span with `notePersistStart` / `notePersistEnd`, so while
 * a persist is pending `lastSealed` is exactly the batches still being
 * written. Outside that span they are on disk and need no second copy.
 */
function releaseLastSealed(runtime: WebSdkRuntime): void {
  if (!runtime.dispatcher.hasPendingPersist) runtime.lastSealed = [];
}

/** Queue observers for the send loop; see {@link QueueObservers}. */
function queueObservers(runtime: WebSdkRuntime): QueueObservers {
  return {
    onPassEnd: () => releaseLastSealed(runtime),
    onShipPass: ({ remaining }) => {
      /**
       * A ship pass runs only past the loop's registration gate, so a
       * completed pass is this tab's proof that the server knows the
       * schema hash stamped on every batch it persists.
       */
      runtime.customEventsRegistered = true;
      if (remaining === 0) {
        runtime.exitSendSafe = true;
        /**
         * The exit copies this guard protected are drained: a later
         * teardown that only persists may wake the loop again without
         * shipping a duplicate. Left set, the guard would silence every
         * wake for the rest of the page - a hide, a return with new
         * events, and a second hide would leave that batch to the
         * throttled hidden-tab timer, or lose it outright on the
         * memory-only fallback.
         */
        runtime.exitSendStarted = false;
      }
    },
  };
}

/**
 * `true` when the exit path may deliver the batches it just sealed
 * instead of only persisting them. Two independent conditions:
 *
 *   - nothing of this session is still queued, because the server
 *     drops a lower-numbered batch that arrives after a higher one;
 *   - the declared custom-event schema is registered, because a batch
 *     stamped with a hash the server never saw is rejected - and on
 *     the next visit that rejection is indistinguishable from a
 *     duplicate, so the disk copy is deleted and the events are lost.
 */
function canSendAtExit(runtime: WebSdkRuntime): boolean {
  const schemaKnown = runtime.customEventSet === undefined || runtime.customEventsRegistered;
  return runtime.exitSendSafe && schemaKnown;
}

export { BATCHES_DIR, canSendAtExit, persistQueuedBatches, queueObservers, readQueueSeed };
