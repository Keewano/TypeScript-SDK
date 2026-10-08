/**
 * Args bag for `EventAppender`.
 *
 * initialTimestamp - Frame timestamp (UTC Unix seconds) written into
 *   event headers until `setFrameTimestamp` replaces it.
 * target - Returns the builder the next event is appended to. A thunk,
 *   not a builder: the owner may swap builders underneath (a dispatcher
 *   swaps its in-batch on every persist).
 * afterAppend - Called once after every appended event, with the bytes
 *   already in the builder; the owner does its threshold bookkeeping
 *   there.
 */

import type { BatchBuilder } from '../../codec/types/codec';

interface EventAppenderArgs {
  initialTimestamp: number;
  target: () => BatchBuilder;
  afterAppend: () => void;
}

export type { EventAppenderArgs };
