/**
 * Web runtime access: a thin platform binding over the runtime
 * singleton in `@keewano/core`, with `getRuntime` / `getRuntimeOrNull`
 * narrowed to the web `WebSdkRuntime` superset.
 */

import type { WebSdkRuntime } from './types/runtime';

import {
  getRuntime as getCoreRuntime,
  getRuntimeOrNull as getCoreRuntimeOrNull,
} from '@keewano/core';

import { readSessionNext, requestReclaim, writeSessionNext } from './session';

/** Narrow the active runtime to `WebSdkRuntime`; init always installs one. */
function getRuntime(): WebSdkRuntime {
  return getCoreRuntime<WebSdkRuntime>();
}

/** Non-throwing narrowing variant; `null` before init. */
function getRuntimeOrNull(): WebSdkRuntime | null {
  return getCoreRuntimeOrNull<WebSdkRuntime>();
}

/**
 * Allocate the next monotonic `batchNum` (returns the pre-increment
 * value). The only increment site, shared by the send-loop tick, the
 * persist loop and every flush. The counter is the page session's: it
 * never falls below the tab record's `next`, and each allocation
 * writes the new `next` back synchronously, so a page torn down right
 * after it still hands the next page of the session an exact count. A
 * page that lost its claim without leaving tries to take it back: first
 * where the browser has no Web Locks, otherwise under the claim lock,
 * which this synchronous call cannot wait for.
 */
function allocBatchNum(runtime: WebSdkRuntime): number {
  const { session } = runtime;
  if (session.tracked && !session.claimed && !session.left) requestReclaim(runtime);
  const n = Math.max(runtime.nextBatchNum, readSessionNext(session) ?? 0);
  runtime.nextBatchNum = n + 1;
  writeSessionNext({ session, next: n + 1 });
  return n;
}

export type { WebSdkRuntime } from './types/runtime';
export {
  clearRuntime,
  drainPreInitQueue,
  enqueuePreInit,
  getInitPromise,
  isInitialized,
  isInitializing,
  setInitPromise,
  setRuntime,
} from '@keewano/core';
export { allocBatchNum, getRuntime, getRuntimeOrNull };
