/**
 * Types for the tracker timestamp stamps.
 *
 * StampDateArgs - dispatcher whose frame timestamp is set, and the
 *   moment the next direct write describes.
 */
import type { KEventDispatcher } from '@keewano/core';

interface StampDateArgs {
  dispatcher: KEventDispatcher;
  date: Date;
}

export type { StampDateArgs };
