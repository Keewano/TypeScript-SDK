/**
 * Adoption of batches no process owns any more: the flat files an older
 * version left in the batches root, and the directories of processes
 * that are gone. A directory is claimed by renaming it into this
 * process's own, which is atomic, so two processes reaping at once
 * cannot both take it; its batches are then moved up where this
 * process's send loop ships them, and the rest of it is removed. A
 * claim an earlier sweep could not finish is finished first.
 */

import type { AdoptDirectoryArgs, MoveBatchInArgs } from '../types/processDir';
import type { NodeRuntime } from '../types/runtime';

import { hostname } from 'node:os';

import { newUuid } from '@keewano/core';

import { BATCHES_DIR } from './helpers/constants';
import { DIRECTORY_LOCK, ownerIsGone, readLock } from './processDir';

const CLAIM_HEX_CHARS = 8;

/**
 * Bring every leftover batch into this process's directory and wake the
 * loop when something arrived. Never throws: adoption is a service to
 * neighbours, not a reason for this process to fail.
 *
 * @returns How many batch files were adopted.
 */
async function adoptLeftovers(runtime: NodeRuntime): Promise<number> {
  const { processDir } = runtime;
  if (processDir === null) return 0;
  const { storage } = processDir;
  let adopted = 0;
  try {
    adopted += await adoptFlatBatches({ runtime, dir: BATCHES_DIR });
    for (const claimed of await storage.listDirectories({ dir: processDir.dir })) {
      adopted += await adoptDirectory({ runtime, dir: `${processDir.dir}/${claimed}` });
      await storage.removeTree({ dir: `${processDir.dir}/${claimed}` });
    }
    for (const sibling of await storage.listDirectories({ dir: BATCHES_DIR })) {
      if (sibling === processDir.owner) continue;
      const dir = `${BATCHES_DIR}/${sibling}`;
      const lock = await readLock({ storage, dir });
      if (lock !== null && !ownerIsGone({ lock, hostname: hostname(), nowMs: Date.now() })) {
        continue;
      }
      const claimed = `${processDir.dir}/claim-${newUuid().replaceAll('-', '').slice(0, CLAIM_HEX_CHARS)}`;
      if (!(await storage.move({ from: dir, to: claimed }))) continue;
      adopted += await adoptDirectory({ runtime, dir: claimed });
      await storage.removeTree({ dir: claimed });
    }
  } catch (error: unknown) {
    console.error('Keewano: adopting leftover batches failed.', error);
  }
  if (adopted > 0) runtime.loopDispatcher.signalSend();
  return adopted;
}

/** The batch files directly in `dir`, moved into this process's directory. */
async function adoptFlatBatches({ runtime, dir }: AdoptDirectoryArgs): Promise<number> {
  let moved = 0;
  for (const name of await runtime.storage.listFiles({ dir, pattern: '*.kwub' })) {
    if (await moveBatchIn({ runtime, fromDir: dir, name })) moved += 1;
  }
  return moved;
}

/** Every batch file under `dir`, at any depth, moved into this process's directory. */
async function adoptDirectory({ runtime, dir }: AdoptDirectoryArgs): Promise<number> {
  const { processDir } = runtime;
  if (processDir === null) return 0;
  let moved = await adoptFlatBatches({ runtime, dir });
  for (const sub of await processDir.storage.listDirectories({ dir })) {
    moved += await adoptDirectory({ runtime, dir: `${dir}/${sub}` });
  }
  return moved;
}

/**
 * Move one batch file into this process's directory. A batch file name
 * carries its session's random suffix, so a name is unique across
 * directories and nothing is overwritten.
 */
async function moveBatchIn({ runtime, fromDir, name }: MoveBatchInArgs): Promise<boolean> {
  const { processDir } = runtime;
  if (processDir === null) return false;
  return processDir.storage.move({
    from: `${fromDir}/${name}`,
    to: `${runtime.batchesDir}/${name}`,
  });
}

/** Look for leftovers on a period; unref'd, so it never keeps the host alive. */
function startReaper(runtime: NodeRuntime): void {
  const { processDir } = runtime;
  if (processDir === null) return;
  const timer = setInterval(() => {
    void adoptLeftovers(runtime);
  }, DIRECTORY_LOCK.REAP_PERIOD_MS);
  timer.unref();
  processDir.reaper = timer;
}

function stopReaper(runtime: NodeRuntime): void {
  const { processDir } = runtime;
  if (processDir?.reaper != null) {
    clearInterval(processDir.reaper);
    processDir.reaper = null;
  }
}

export { adoptLeftovers, startReaper, stopReaper };
