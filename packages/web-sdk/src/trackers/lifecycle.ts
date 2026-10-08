/**
 * Visibility tracker: a page hidden without being left is the web's
 * pause, and its return to visible the resume.
 *
 *   hidden  -> APP_PAUSE, one task later, stamped with the time of the
 *              hide. Leaving the page (a navigation, a close, entering
 *              the back/forward cache) hides it too, and its `pagehide`
 *              cancels the pending pause whichever of the two events
 *              comes first: moving between the pages of a site, or
 *              closing it, is not a pause. A page frozen, or shown
 *              again, before the task runs was hidden without being
 *              left, so the pause is emitted right then.
 *   visible -> APP_RESUME, only after an emitted APP_PAUSE.
 *
 * The emitted pause is handed to `onPause` (the guarded exit flush),
 * never to the send loop directly. Waking the send loop from here is
 * what this tracker used to do, and it defeats the exit flush that owns
 * the hide: the wake resolves the loop's parked promise, the loop swaps
 * the accumulated batch away in the microtask between listener
 * callbacks, and the exit flush - a later listener on the same event -
 * then finds an empty buffer and sends nothing. The exit flush still
 * wakes the loop for the on-disk queue, but only after it has taken
 * what it came for.
 *
 * Repeated transitions into the same logical phase are coalesced so
 * browser quirks (double `hidden` on some mobile navigations) emit
 * one event per real transition, mirroring the device SDKs.
 */
import type { AddEventDateTimeArgs } from '@keewano/core';

import type { KeewanoTracker } from '../types/config';
import type {
  VisibilityDocumentLike,
  VisibilityTrackerArgs,
  VisibilityWindowLike,
} from './types/lifecycle';

import { KEvents } from '@keewano/core';

import { EVENT_TARGET_METHODS, probeGlobal } from '../probeGlobal';
import { noopDetach } from './noopDetach';
import { stampDateOnDispatcher } from './stampNow';

/**
 * Delay between a hide and its APP_PAUSE. Zero still defers the pause
 * to a later task, which is what lets the `pagehide` of the same unload
 * cancel it when the hide comes first.
 */
const PAUSE_DEFER_MS = 0;

class VisibilityTracker implements KeewanoTracker {
  readonly name = 'VisibilityTracker';

  private readonly args: VisibilityTrackerArgs;

  constructor(args: VisibilityTrackerArgs) {
    this.args = args;
  }

  attach(): () => void {
    const doc =
      this.args.doc ??
      probeGlobal<VisibilityDocumentLike>({ path: ['document'], methods: ['addEventListener'] });
    if (doc === null) return noopDetach;
    const win =
      this.args.win ?? probeGlobal<VisibilityWindowLike>({ methods: EVENT_TARGET_METHODS });
    const now = this.args.now ?? ((): Date => new Date());
    const { dispatcher } = this.args;

    /** Start from the ACTUAL current state so the first change is a real transition. */
    let paused = doc.visibilityState === 'hidden';
    let leaving = false;
    let pending: { timer: ReturnType<typeof setTimeout>; at: Date } | null = null;

    /** @returns `true` when the event was written to the dispatcher. */
    const write = (event: AddEventDateTimeArgs & { date: Date }): boolean => {
      try {
        stampDateOnDispatcher({ dispatcher, date: event.date });
        dispatcher.addEventDateTime(event);
        return true;
      } catch {
        /** A throw from the dispatcher must not crash the visibility callback. */
        return false;
      }
    };
    const emitPause = (at: Date): void => {
      if (!write({ eventId: KEvents.APP_PAUSE, date: at })) return;
      paused = true;
      try {
        this.args.onPause?.();
      } catch {
        /** A throw from the flush hook must not undo the pause. */
      }
    };
    /** @returns The hide time of the pause that was pending, or `null` when none was. */
    const cancelPending = (): Date | null => {
      if (pending === null) return null;
      clearTimeout(pending.timer);
      const { at } = pending;
      pending = null;
      return at;
    };
    const emitPendingPause = (): void => {
      const at = cancelPending();
      if (at !== null) emitPause(at);
    };

    const onVisibilityChange = (): void => {
      if (doc.visibilityState === 'hidden') {
        if (leaving || paused || pending !== null) return;
        const at = now();
        pending = { at, timer: setTimeout(emitPendingPause, PAUSE_DEFER_MS) };
        return;
      }
      emitPendingPause();
      if (paused && write({ eventId: KEvents.APP_RESUME, date: now() })) paused = false;
    };
    const onPageHide = (): void => {
      leaving = true;
      cancelPending();
    };
    const onPageShow = (): void => {
      leaving = false;
    };

    doc.addEventListener('visibilitychange', onVisibilityChange);
    doc.addEventListener('freeze', emitPendingPause);
    win?.addEventListener('pagehide', onPageHide);
    win?.addEventListener('pageshow', onPageShow);
    return () => {
      cancelPending();
      try {
        doc.removeEventListener('visibilitychange', onVisibilityChange);
        doc.removeEventListener('freeze', emitPendingPause);
        win?.removeEventListener('pagehide', onPageHide);
        win?.removeEventListener('pageshow', onPageShow);
      } catch {
        /** Best-effort tracker cleanup. */
      }
    };
  }
}

export type { VisibilityTrackerArgs } from './types/lifecycle';
export { VisibilityTracker };
