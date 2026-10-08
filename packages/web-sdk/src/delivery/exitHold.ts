/**
 * Exit-send hold: a batch the exit path sent is not sent again, by any
 * page of the origin, until its hold has passed or the server has
 * confirmed it.
 *
 * The exit send is a keep-alive request. A page that lives on hears a
 * 2xx answer, and then deletes the queued copy and lets go of the hold
 * (see {@link confirmExitSend}). A page that is gone hears nothing, so
 * its copy stays queued and is resent later for the server to
 * deduplicate. The server deduplicates copies that arrive one after the
 * other, but two copies arriving together can both be counted, and the
 * resend would otherwise follow at once: from the next page of the
 * session, or from this page's own send loop while it is hidden. The
 * holds live in `localStorage` because the tab that ships the queue may
 * be another one. While one lasts nothing is shipped at all: a later
 * batch shipped past the held one would make the server drop the held
 * one when it follows.
 */

import type { ConfirmExitSendArgs, DropHoldArgs, NoteExitSendArgs } from './types/exitHold';
import type { WebSdkRuntime } from '../types/runtime';

import { ConsentState, batchFilePath, consentGate, deleteBatch } from '@keewano/core';

import { removeItem } from '../session/pageSession';
import { BATCHES_DIR } from './batchQueue';

/**
 * KEY_PREFIX - `localStorage` key prefix of the holds, one per exit-sent
 *   batch (`<batchNum>_<session suffix>`), each holding when that batch
 *   left, in epoch milliseconds.
 * WINDOW_MS - How long after an exit send its copy is held: ample for
 *   the keep-alive copy to be counted first, short enough that the
 *   resend covering a lost one is not long in coming.
 */
const EXIT_HOLD = {
  KEY_PREFIX: 'keewano.sent.',
  WINDOW_MS: 15_000,
} as const;

function holdKey({ batch, suffix }: NoteExitSendArgs): string {
  return `${EXIT_HOLD.KEY_PREFIX}${String(batch.batchNum)}_${suffix}`;
}

/** Forget a hold on this page and for the origin. Never throws. */
function dropHold({ runtime, key }: DropHoldArgs): void {
  runtime.exitHolds.delete(key);
  const area = runtime.session.env.localStorage;
  if (area !== null) removeItem({ area, key });
}

/**
 * `true` while an exit send of this page, or one another page recorded,
 * is younger than the window. A hold past its window, or stamped in the
 * future (the clock was set back), holds nothing and is dropped, so a
 * hold can never outlast its window.
 *
 * While it holds, the send loop is woken when it ends: parked on its
 * idle wait, the loop would otherwise ship the held copy only at its
 * next idle wake, up to that whole interval later. One timer per page,
 * re-armed for the latest end; a page that has shut down arms none.
 */
function holdForExitSend(runtime: WebSdkRuntime): boolean {
  const { env } = runtime.session;
  const holds = new Map(runtime.exitHolds);
  try {
    const area = env.localStorage;
    for (let index = 0; area !== null && index < area.length; index += 1) {
      const key = area.key(index) ?? '';
      if (key.startsWith(EXIT_HOLD.KEY_PREFIX)) holds.set(key, Number(area.getItem(key)));
    }
  } catch {
    /** Unreadable: only this page's own exit sends can hold the queue. */
  }
  const now = env.now();
  let endsAtMs = Number.NEGATIVE_INFINITY;
  for (const [key, atMs] of holds) {
    if (now - atMs >= 0 && now - atMs < EXIT_HOLD.WINDOW_MS) {
      endsAtMs = Math.max(endsAtMs, atMs + EXIT_HOLD.WINDOW_MS);
    } else {
      dropHold({ runtime, key });
    }
  }
  if (endsAtMs === Number.NEGATIVE_INFINITY) return false;
  if (!runtime.sendLoopAbort.signal.aborted) {
    clearTimeout(runtime.exitHoldWake);
    runtime.exitHoldWake = setTimeout(() => runtime.dispatcher.signalSend(), endsAtMs - now);
  }
  return true;
}

/** Record an exit send made now. Synchronous and never throws: it runs in teardown. */
function noteExitSend(args: NoteExitSendArgs): void {
  const { runtime } = args;
  const { env } = runtime.session;
  const key = holdKey(args);
  const atMs = env.now();
  runtime.exitHolds.set(key, atMs);
  try {
    env.localStorage?.setItem(key, String(atMs));
  } catch {
    /** This page still holds its own copy back; only the other pages lose the hold. */
  }
  holdForExitSend(runtime);
}

/**
 * The server confirmed an exit-sent batch: delete its queued copy, let
 * go of its hold and wake the loop for whatever waited behind it. The
 * page's own write of the copy may still be running when the answer
 * arrives, so the delete waits for it; deleting first would leave the
 * copy to be resent. A failed delete keeps the hold, and the copy goes
 * out once the hold has passed. Never throws.
 */
async function confirmExitSend({
  runtime,
  batch,
  suffix,
  saved,
}: ConfirmExitSendArgs): Promise<void> {
  try {
    await saved();
    await deleteBatch({
      storage: runtime.queueStorage,
      path: batchFilePath({
        dir: BATCHES_DIR,
        batchEndTime: batch.batchEndTime,
        batchNum: batch.batchNum,
        filenameSuffix: suffix,
      }),
    });
  } catch {
    return;
  }
  dropHold({ runtime, key: holdKey({ runtime, batch, suffix }) });
  runtime.dispatcher.signalSend();
}

/**
 * The consent the send loop acts on. The loop reads it before every pass
 * and again right before every send, so reporting Pending while an exit
 * send is held keeps the whole queue where it is, in order, and lets it
 * go once the window has passed. Denied still deletes.
 */
function sendLoopConsent(runtime: WebSdkRuntime): ConsentState {
  const state = runtime.consentState;
  return consentGate(state) === 'send' && holdForExitSend(runtime) ? ConsentState.Pending : state;
}

export { EXIT_HOLD, confirmExitSend, noteExitSend, sendLoopConsent };
