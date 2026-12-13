/**
 * A signal that the send loop reached a pass boundary.
 *
 * The exit drain needs to know when to look at the queue again, and the
 * loop announces every boundary through `onPassEnd`: after a pass that
 * shipped, and after one that could not - consent pending, custom-event
 * registration refused, the queue unreadable. `onShipPass` would not do.
 * It fires only when a pass completed, so a registration endpoint down
 * at exit left the drain waiting its whole grace for a tick that never
 * came, over a queue that could not have shipped. What it carries
 * alongside - how many files the pass left - could not be used either:
 * the guard behind that number watches the loop's own dispatcher, while
 * the relay seals every entity batch with a fresh one, so the count can
 * read zero over a non-empty directory. Hence a tick, and the depth read
 * from disk. The tick does carry how long a throttle still holds uploads:
 * a pass that shipped nothing under a throttle is a loop waiting on the
 * server, which the drain may outwait, not one that cannot ship.
 *
 * Per runtime rather than global: two runtimes never coexist today, and
 * a module-level waiter would silently pair the wrong loop with the
 * wrong drain the day one does.
 */

import type { NodeRuntime } from '../../types/runtime';

/** Resolvers waiting for the next pass boundary, by runtime. */
const waiters = new WeakMap<NodeRuntime, Set<(throttledForMs: number) => void>>();

/**
 * Wake everyone waiting on `runtime` with how long a throttle still
 * holds uploads (`0` when none); called from the loop's pass hook.
 */
function notifyPass(runtime: NodeRuntime, throttledForMs: number): void {
  const pending = waiters.get(runtime);
  if (pending === undefined) return;
  waiters.delete(runtime);
  for (const resolve of pending) resolve(throttledForMs);
}

/**
 * Resolve at the next pass boundary, with how long a throttle still
 * holds uploads after it.
 *
 * @returns A promise and the `cancel` that unregisters it. The caller
 *   races this against a deadline and must cancel the loser, or a
 *   resolver outlives the drain that created it.
 */
function waitForPass(runtime: NodeRuntime): { passed: Promise<number>; cancel: () => void } {
  let resolve = (_throttledForMs: number): void => {};
  const passed = new Promise<number>((settle) => {
    resolve = settle;
  });
  const pending = waiters.get(runtime) ?? new Set<(throttledForMs: number) => void>();
  pending.add(resolve);
  waiters.set(runtime, pending);
  return {
    passed,
    cancel: () => {
      const current = waiters.get(runtime);
      if (current === undefined) return;
      current.delete(resolve);
      if (current.size === 0) waiters.delete(runtime);
    },
  };
}

export { notifyPass, waitForPass };
