/**
 * Stamp the dispatcher's frame timestamp with the current wall clock
 * before a tracker writes directly through `dispatcher.addEvent*`.
 * The `Keewano.report*` surface gets this for free because
 * `runWhenReady` snapshots the call time; the tracker path bypasses
 * `runWhenReady`, so without this stamp a direct emit would reuse
 * whatever timestamp the previous event left behind.
 */
import type { KEventDispatcher } from '@keewano/core';

import type { StampDateArgs } from './types/stampNow';

const MS_PER_SECOND = 1000;

function stampNowOnDispatcher(dispatcher: KEventDispatcher): void {
  dispatcher.setFrameTimestamp(Math.floor(Date.now() / MS_PER_SECOND));
}

/** Stamp with `date` instead: for an event reported after the moment it describes. */
function stampDateOnDispatcher({ dispatcher, date }: StampDateArgs): void {
  dispatcher.setFrameTimestamp(Math.floor(date.getTime() / MS_PER_SECOND));
}

export { stampDateOnDispatcher, stampNowOnDispatcher };
