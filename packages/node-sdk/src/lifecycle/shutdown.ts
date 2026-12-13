/**
 * SDK teardown. `shutdown()` is the single serialized entry point: it
 * joins an in-flight init, aborts the send loop, awaits its exit so the
 * dispatcher is no longer racing a live tick, cancels the idle timer,
 * and clears the runtime singleton.
 *
 * What is in memory is the entity queues: events reported through the
 * per-entity API wait there for the idle window or the cut threshold, and
 * a process that exits would take them along. So teardown first seals
 * every queue onto disk, then gives the disk queue a bounded chance to
 * leave - a long-lived server has a loop that will ship it, a script has
 * no next launch at all. See `finalShip.ts`. Last of all it gives up
 * this process's batch directory: the lock goes, and the directory too
 * when it is empty, so a neighbour can adopt any leftovers at once.
 */

import { clearRuntime, getInitPromise, getRuntimeOrNull } from '../runtime';
import { shipQueuedBeforeExit } from './finalShip';
import { within } from './helpers/within';
import { serializeLifecycle } from './helpers/serialize';
import { stopIdleSweep } from './idleSweep';
import { stopProcessDir } from './processDir';
import { stopReaper } from './reaper';

/**
 * How long teardown waits for the aborted loop to actually exit.
 *
 * Generous next to a loop that is merely mid-request, short next to the
 * ten seconds a container runtime allows between SIGTERM and SIGKILL.
 */
const LOOP_EXIT_WAIT_MS = 2000;

/**
 * How long teardown waits for the writes of sealed entity queues, and for
 * the release of the process directory.
 *
 * The same reasoning as above: a local disk write takes milliseconds, a
 * storage adapter that never settles must not hold the process on its
 * way out. A write that misses the wait is not cancelled; it merely
 * stops holding shutdown.
 */
const PERSIST_WAIT_MS = 2000;

/**
 * Wind down the SDK. Teardown runs through `serializeLifecycle` so a
 * repeated termination signal or a host calling shutdown twice never
 * interleaves two teardown sequences. Idempotent: a shutdown after the
 * runtime is gone is a no-op.
 */
async function shutdown(): Promise<void> {
  return serializeLifecycle(doShutdown);
}

/**
 * Join an in-flight init, abort the loop, await its exit so the
 * dispatcher is no longer racing a live tick, cancel the idle timer,
 * then clear the runtime singleton.
 */
async function doShutdown(): Promise<void> {
  /**
   * Wait for an in-flight init() to install the runtime (or fail);
   * otherwise shutdown returns early while startInit() finishes
   * asynchronously and leaves the loop running.
   */
  const pending = getInitPromise();
  if (pending !== null) {
    try {
      await pending;
    } catch {
      /** Init rejected; nothing was installed so there is nothing to tear down. */
    }
  }
  const runtime = getRuntimeOrNull();
  if (runtime === null) {
    return;
  }
  /**
   * Before the abort, not after: the drain works by waking the live
   * loop, and an aborted loop has no passes left to wait on.
   */
  stopIdleSweep(runtime);
  stopReaper(runtime);
  runtime.entities.sealAll();
  await within(runtime.persistChain, PERSIST_WAIT_MS);
  await shipQueuedBeforeExit(runtime, runtime.shutdownGraceMs);
  runtime.sendLoopAbort.abort();
  if (runtime.sendLoopPromise !== null) {
    /**
     * Bounded, because the abort only takes effect where the loop can
     * see it. Parked inside a storage call - a hung network mount, an
     * adapter that never answers - it observes nothing until that call
     * returns, and an unbounded wait here hands the whole process's
     * exit to it. The abort is already latched, so a loop that wakes
     * later exits on its own without touching the cleared runtime.
     */
    await within(runtime.sendLoopPromise, LOOP_EXIT_WAIT_MS);
  }
  runtime.loopDispatcher.cancelPendingWait();
  /**
   * Reports that arrived while the queue drained and the loop wound down
   * are still in memory; seal them too, so they wait on disk for the next
   * launch instead of vanishing. The runtime is cleared first, so a report
   * that would land during this last write throws instead of being
   * accepted into a queue nobody seals again; the local reference keeps
   * the storage and the persistence chain reachable.
   */
  clearRuntime();
  runtime.entities.sealAll();
  await within(runtime.persistChain, PERSIST_WAIT_MS);
  if (runtime.processDir !== null) {
    await within(stopProcessDir(runtime.processDir), PERSIST_WAIT_MS);
  }
}

export { shutdown };
