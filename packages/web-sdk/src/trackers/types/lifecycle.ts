/**
 * Types for the visibility (lifecycle) tracker.
 *
 * VisibilityDocumentLike - the document seam: the `visibilitychange`
 *   and `freeze` listener target and the `visibilityState` read.
 *
 * VisibilityWindowLike - the window seam: the `pagehide` / `pageshow`
 *   listener target that tells a page being left from one being hidden.
 *
 * VisibilityTrackerArgs - dispatcher the events land in, plus the
 *   optional document, window and clock seams (defaults wire the live
 *   ones) and `onPause`, called after each emitted APP_PAUSE so the
 *   pause is persisted while the page is hidden.
 */
import type { KEventDispatcher } from '@keewano/core';

interface VisibilityDocumentLike {
  visibilityState?: string;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

interface VisibilityWindowLike {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

interface VisibilityTrackerArgs {
  dispatcher: KEventDispatcher;
  doc?: VisibilityDocumentLike;
  win?: VisibilityWindowLike;
  now?: () => Date;
  onPause?: () => void;
}

export type { VisibilityDocumentLike, VisibilityTrackerArgs, VisibilityWindowLike };
