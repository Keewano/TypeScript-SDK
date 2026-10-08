/**
 * Types for the connectivity tracker.
 *
 * LinkState - the two reachability states the tracker reports.
 *
 * ConnectivityWindowLike - the window seam: the `online` / `offline`
 *   listener target plus the optional `navigator.onLine` baseline
 *   read.
 *
 * ConnectivityTrackerArgs - dispatcher the events land in, optional
 *   window seam and send-loop wake hook, plus `lastReported` (the state
 *   the session last reported on an earlier page, which replaces the
 *   canonical offline start) and `onReport` (called with every state
 *   the tracker reports).
 */
import type { KEventDispatcher } from '@keewano/core';

type LinkState = 'online' | 'offline';

interface ConnectivityWindowLike {
  navigator?: { onLine?: boolean };
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

interface ConnectivityTrackerArgs {
  dispatcher: KEventDispatcher;
  win?: ConnectivityWindowLike;
  signalSend?: () => void;
  lastReported?: LinkState;
  onReport?: (state: LinkState) => void;
}

export type { ConnectivityTrackerArgs, ConnectivityWindowLike, LinkState };
