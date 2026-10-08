/**
 * Contracts for the exit-send hold.
 */

import type { EncodedBatch } from '@keewano/core';

import type { WebSdkRuntime } from '../../types/runtime';

/**
 * Arguments of `noteExitSend`.
 *
 * runtime - Session whose page made the exit send.
 * batch - The batch that left.
 * suffix - Session suffix the batch's queue file was named with, read
 *   when the batches were sealed: the page may have moved to a new
 *   session since.
 */
interface NoteExitSendArgs {
  runtime: WebSdkRuntime;
  batch: EncodedBatch;
  suffix: string;
}

/**
 * Arguments of `confirmExitSend`.
 *
 * runtime - Session whose page made the exit send.
 * batch - The batch the server confirmed.
 * suffix - Session suffix the batch's queue file was named with, read
 *   when the batches were sealed: the page may have moved to a new
 *   session before the answer arrives.
 * saved - Settles once the page's own write of that batch to the queue
 *   has landed or failed.
 */
interface ConfirmExitSendArgs {
  runtime: WebSdkRuntime;
  batch: EncodedBatch;
  suffix: string;
  saved: () => Promise<unknown>;
}

/**
 * Arguments of `dropHold`.
 *
 * runtime - Session whose page tracks the hold.
 * key - The hold's `localStorage` key.
 */
interface DropHoldArgs {
  runtime: WebSdkRuntime;
  key: string;
}

export type { ConfirmExitSendArgs, DropHoldArgs, NoteExitSendArgs };
