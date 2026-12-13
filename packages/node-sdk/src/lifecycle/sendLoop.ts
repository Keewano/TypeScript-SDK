/**
 * Background send-loop start. Wires the runtime's storage / dispatcher /
 * batch-number state into the core `runSendLoop` and stashes the resulting
 * promise on the runtime so shutdown can await it.
 *
 * Relay specifics: `K-InstallId` is resolved per batch (the entity's id
 * for an entity batch, the process install id otherwise, see
 * `batchInstallId`), and consent is pinned to `NotRequired` so the gate
 * always permits the send (the server does not gate on end-user consent).
 */

import type { NodeRuntime } from '../types/runtime';

import { ConsentState, runSendLoop } from '@keewano/core';

import { allocBatchNum } from '../runtime';
import { batchInstallId } from './helpers/installId';
import { notifyPass } from './helpers/passTicker';

/**
 * Build and start the send loop against `runtime`. The loop's helpers
 * wrap every storage / HTTP call, so the `.catch` is a defensive net
 * rather than an expected path.
 */
function startSendLoop(runtime: NodeRuntime): void {
  runtime.sendLoopPromise = runSendLoop({
    storage: runtime.storage,
    dispatcher: runtime.loopDispatcher,
    endpoint: runtime.endpoint,
    apiKey: runtime.config.apiKey,
    installId: runtime.installId,
    installIdForBatch: (batch) => batchInstallId({ batch, processInstallId: runtime.installId }),
    getConsent: () => ConsentState.NotRequired,
    getNextBatchNum: () => allocBatchNum(runtime),
    signal: runtime.sendLoopAbort.signal,
    batchesDir: runtime.batchesDir,
    /**
     * Every boundary, not only a completed ship pass: the drain gives up
     * on a queue that could not ship rather than waiting out its grace.
     * The depth comes from disk. See passTicker.
     */
    onPassEnd: ({ throttledForMs }) => {
      notifyPass(runtime, throttledForMs);
    },
    ...(runtime.customEventSet === undefined ? {} : { customEventSet: runtime.customEventSet }),
    ...(runtime.config.getExtraHeaders === undefined
      ? {}
      : { getExtraHeaders: runtime.config.getExtraHeaders }),
  }).catch(() => {
    /** Defensive; loop body already catches every expected throw. */
  });
}

export { startSendLoop };
