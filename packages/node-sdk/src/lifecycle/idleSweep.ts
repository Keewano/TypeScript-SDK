/**
 * The clock behind "a silent entity is sealed and forgotten" and "a busy
 * entity's events do not wait past the flush interval". The dispatcher
 * only records when each entity was last active and when its oldest
 * queued event arrived; this interval asks it to act on both. One timer
 * for every entity, not one per entity: ten thousand entities would otherwise
 * mean ten thousand timers re-armed on every event.
 *
 * The period is a quarter of the shorter window, never under 250 ms, so
 * a seal lands at most 1.25 windows after it became due (the window
 * plus 250 ms when the window is under a second). Unref'd: a host that
 * is otherwise done must not be kept alive by analytics.
 */

import type { NodeRuntime } from '../types/runtime';

const MIN_SWEEP_PERIOD_MS = 250;
const SWEEPS_PER_WINDOW = 4;

function startIdleSweep(runtime: NodeRuntime): void {
  const window = Math.min(runtime.entityIdleMs, runtime.flushIntervalMs);
  const period = Math.max(MIN_SWEEP_PERIOD_MS, Math.floor(window / SWEEPS_PER_WINDOW));
  const timer = setInterval(() => {
    runtime.entities.sealIdle(runtime.entityIdleMs);
    runtime.entities.sealAged(runtime.flushIntervalMs);
  }, period);
  timer.unref();
  runtime.idleSweep = timer;
}

function stopIdleSweep(runtime: NodeRuntime): void {
  if (runtime.idleSweep !== null) {
    clearInterval(runtime.idleSweep);
    runtime.idleSweep = null;
  }
}

export { startIdleSweep, stopIdleSweep };
