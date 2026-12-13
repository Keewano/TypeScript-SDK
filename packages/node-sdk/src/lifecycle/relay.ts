/**
 * Relay reporting for a server that sends telemetry on behalf of many
 * entities from a single process. `reportEntityBatch` collects the events of
 * `build` into the given entity's queue and seals that queue at once, so
 * what the host just reported ships now rather than when the queue would
 * have sealed on its own. The batch carries the entity's id in its metadata
 * and NO in-stream `USER_ID_ASSIGNED` marker (the entity is fixed for the
 * whole queue), so the server attributes it by its batch-level entity id.
 *
 * Mechanism: `withEntity` installs the entity's sink as the runtime's
 * dispatcher for the duration of the synchronous `build`, so the shared
 * `report*` functions land their events in that queue and dedup onboarding
 * milestones over that entity's counters. The seal hands the batches to the
 * persistence chain and the call resolves once they are on disk.
 *
 * The reporter handed to `build` is guarded by a per-build token: each
 * `reportEntityBatch` call mints a fresh token, builds a reporter bound to
 * it, and installs the token as the active one only while that `build`
 * call is on the stack. Every reporter method re-checks its captured
 * token against the active one, so a reporter used after `build` returns
 * (a captured reference, an `async` build that resumed past an `await`,
 * or a reporter from one build invoked inside ANOTHER entity's build)
 * throws instead of silently writing into the wrong queue.
 */

import type {
  EntityReporter,
  ReportBatchArgs,
  ReportEntityBatchArgs,
  ReportUserBatchArgs,
} from '../types/relay';
import type { EntityRef } from '../types/report';

import {
  logError,
  reportABTestGroupAssignment,
  reportAdItemsGranted,
  reportAdOffered,
  reportAdRevenue,
  reportCustomEvent,
  reportGameLanguage,
  reportInAppPurchase,
  reportInAppPurchaseItemsGranted,
  reportInstallCampaign,
  reportItemsExchange,
  reportItemsReset,
  reportOnboardingMilestone,
  reportSubscriptionItemsGranted,
  reportSubscriptionRevenue,
} from '@keewano/core';

import { withEntity } from './report';

/**
 * Token of the currently-executing `build` window; `null` between builds.
 * A boolean gate is not enough here: a reporter captured in entity A's
 * build and invoked synchronously inside entity B's build would pass a
 * boolean check and write A's events into B's queue. Comparing the
 * reporter's own token against the active one rejects exactly that.
 */
let activeBuildToken: symbol | null = null;

/** `true` when `value` is a thenable (used to reject an async `build`). */
function isThenable(value: unknown): boolean {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/**
 * Build the per-entity emission surface for ONE `reportEntityBatch` call.
 * Every method checks that the reporter's captured `token` is still the
 * active build token, then delegates to the shared core `report*`
 * function, which reads the active runtime that `withEntity` has pointed
 * at the entity's queue. A reporter outlives its build only as a dead
 * handle: once the token is retired (or another build's token is
 * active), every method throws instead of emitting into a queue that
 * belongs to nobody - or to somebody else. `fnName` is the public batch
 * call the reporter came from, which names that error.
 */
function createEntityReporter(token: symbol, fnName: string): EntityReporter {
  const guarded = <Args extends unknown[]>(
    fn: (...args: Args) => void,
  ): ((...args: Args) => void) => {
    return (...args: Args): void => {
      if (activeBuildToken !== token) {
        throw new Error(`${fnName}: reporter used outside its build callback`);
      }
      fn(...args);
    };
  };
  return {
    reportOnboardingMilestone: guarded(reportOnboardingMilestone),
    reportABTestGroupAssignment: guarded(reportABTestGroupAssignment),
    reportInAppPurchase: guarded(reportInAppPurchase),
    reportInAppPurchaseItemsGranted: guarded(reportInAppPurchaseItemsGranted),
    reportAdOffered: guarded(reportAdOffered),
    reportAdRevenue: guarded(reportAdRevenue),
    reportAdItemsGranted: guarded(reportAdItemsGranted),
    reportSubscriptionRevenue: guarded(reportSubscriptionRevenue),
    reportSubscriptionItemsGranted: guarded(reportSubscriptionItemsGranted),
    reportItemsExchange: guarded(reportItemsExchange),
    reportItemsReset: guarded(reportItemsReset),
    reportInstallCampaign: guarded(reportInstallCampaign),
    reportGameLanguage: guarded(reportGameLanguage),
    reportCustomEvent: guarded(reportCustomEvent),
    logError: guarded(logError),
  };
}

/**
 * Collect the events of `build` for one entity and ship them now.
 * Resolves once the entity's queue, including anything the per-entity API
 * had already queued for that entity, is sealed and durably persisted; it
 * ships on the next send-loop pass, woken immediately. A `build` that
 * adds nothing to an empty queue writes nothing and resolves.
 *
 * @param args - See {@link ReportBatchArgs}.
 * @throws Error when no `entityId` is given, or when both `entityId` and
 *   the deprecated `userId` are given.
 * @throws TypeError when a string `entityId` is not a valid UUID.
 * @throws RangeError when a bigint `entityId` is negative or exceeds uint64.
 * @throws Error when `entityId` resolves to the all-zero id (nothing may ship
 *   under the empty "no entity" id), when `build` throws or is not
 *   synchronous (the events it appended before the throw or its first
 *   `await` stay in the entity's queue and ship with its next seal), or when
 *   a batch this call sealed could not be persisted (a storage write
 *   failed, so the caller must not assume delivery). On a queue large
 *   enough to seal into several batches, a failed write drops that batch
 *   while the others land - those WILL ship, so re-reporting the same
 *   events after a rejection can duplicate them on the server.
 */
async function reportBatch({ fnName, args }: ReportBatchArgs): Promise<void> {
  /**
   * Read inside this async body, so a missing args bag rejects like every
   * other refusal instead of throwing. Both keys are read whichever call
   * this is: an untyped caller passing both must hit the same refusal a
   * per-call report gives, not have one of them silently dropped.
   */
  const { build } = args;
  const { entityId, userId } = args as Partial<EntityRef>;
  const ref: EntityRef = { entityId, userId };
  /**
   * Reject a nested call before touching runtime state. A batch call
   * invoked from inside another's `build` would otherwise retire the outer
   * token in its own finally, corrupting the outer build window.
   */
  if (activeBuildToken !== null) {
    throw new Error(`${fnName}: nested call inside build`);
  }
  const persisted = withEntity<Promise<boolean> | null>({
    fnName,
    ref,
    run: ({ runtime, entityIdBytes }) => {
      /**
       * Snapshot before `build`: a queue that crosses the cut threshold
       * inside `build` seals itself right there, and that write belongs
       * to this call as much as the explicit seal below does.
       */
      const alreadyPending = new Set(runtime.pendingPersists);
      const buildToken = Symbol(`${fnName} build`);
      activeBuildToken = buildToken;
      let buildResult: unknown;
      try {
        buildResult = build(createEntityReporter(buildToken, fnName));
      } finally {
        activeBuildToken = null;
      }
      if (isThenable(buildResult)) {
        /**
         * The refused promise is still the host's. Left unobserved, a
         * rejection inside it surfaces as an unhandled rejection, which on
         * Node's default settings ends the process over an analytics call;
         * observe it, and say what was lost.
         */
        Promise.resolve(buildResult).catch((error: unknown) => {
          console.error(`${fnName}: async build rejected after it was refused.`, error);
        });
        throw new Error(`${fnName}: build must be synchronous`);
      }
      /**
       * A seal hands its batches to the persistence chain synchronously,
       * so every write this call caused is pending by now, and none of
       * them can have settled inside this synchronous frame.
       */
      runtime.entities.sealUser(entityIdBytes);
      const mine = [...runtime.pendingPersists].filter((step) => !alreadyPending.has(step));
      return mine.length === 0 ? null : Promise.all(mine).then((saved) => saved.every(Boolean));
    },
  });
  /**
   * Durability is this API's contract: "resolved" means "on disk". A
   * swallowed storage failure would resolve the promise while the batch
   * evaporated, so surface it as a rejection.
   */
  if (persisted !== null && !(await persisted)) {
    throw new Error(`${fnName}: batch persistence failed`);
  }
}

/** Collect the events of `build` for one entity and ship them now; see {@link reportBatch}. */
function reportEntityBatch(args: ReportEntityBatchArgs): Promise<void> {
  return reportBatch({ fnName: 'reportEntityBatch', args });
}

/**
 * @deprecated Renamed to {@link reportEntityBatch}, with `userId` renamed
 * to `entityId`. Same behaviour; its errors name `reportUserBatch`.
 */
function reportUserBatch(args: ReportUserBatchArgs): Promise<void> {
  return reportBatch({ fnName: 'reportUserBatch', args });
}

export { reportEntityBatch, reportUserBatch };
