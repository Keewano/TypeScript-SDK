/**
 * Relay reporting for a server that sends telemetry on behalf of many end
 * users from a single process. `reportUserBatch` collects the events of
 * `build` into the given user's queue and seals that queue at once, so
 * what the host just reported ships now rather than when the queue would
 * have sealed on its own. The batch carries the user's id in its metadata
 * and NO in-stream `USER_ID_ASSIGNED` marker (the user is fixed for the
 * whole queue), so the server attributes it by its batch-level user id.
 *
 * Mechanism: `withUser` installs the user's sink as the runtime's
 * dispatcher for the duration of the synchronous `build`, so the shared
 * `report*` functions land their events in that queue and dedup onboarding
 * milestones over that user's counters. The seal hands the batches to the
 * persistence chain and the call resolves once they are on disk.
 *
 * The reporter handed to `build` is guarded by a per-build token: each
 * `reportUserBatch` call mints a fresh token, builds a reporter bound to
 * it, and installs the token as the active one only while that `build`
 * call is on the stack. Every reporter method re-checks its captured
 * token against the active one, so a reporter used after `build` returns
 * (a captured reference, an `async` build that resumed past an `await`,
 * or a reporter from one build invoked inside ANOTHER user's build)
 * throws instead of silently writing into the wrong queue.
 */

import type { ReportUserBatchArgs, UserReporter } from '../types/relay';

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

import { withUser } from './report';

/**
 * Token of the currently-executing `build` window; `null` between builds.
 * A boolean gate is not enough here: a reporter captured in user A's
 * build and invoked synchronously inside user B's build would pass a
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
 * Build the per-user emission surface for ONE `reportUserBatch` call.
 * Every method checks that the reporter's captured `token` is still the
 * active build token, then delegates to the shared core `report*`
 * function, which reads the active runtime that `withUser` has pointed
 * at the user's queue. A reporter outlives its build only as a dead
 * handle: once the token is retired (or another build's token is
 * active), every method throws instead of emitting into a queue that
 * belongs to nobody - or to somebody else.
 */
function createUserReporter(token: symbol): UserReporter {
  const guarded = <Args extends unknown[]>(
    fn: (...args: Args) => void,
  ): ((...args: Args) => void) => {
    return (...args: Args): void => {
      if (activeBuildToken !== token) {
        throw new Error('reportUserBatch: reporter used outside its build callback');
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
 * Collect the events of `build` for one end user and ship them now.
 * Resolves once the user's queue, including anything the per-user API
 * had already queued for that user, is sealed and durably persisted; it
 * ships on the next send-loop pass, woken immediately. A `build` that
 * adds nothing to an empty queue writes nothing and resolves.
 *
 * @param args - See {@link ReportUserBatchArgs}.
 * @throws TypeError when a string `userId` is not a valid UUID.
 * @throws RangeError when a bigint `userId` is negative or exceeds uint64.
 * @throws Error when `userId` resolves to the all-zero id (nothing may ship
 *   under the empty "no user" id), when `build` throws or is not
 *   synchronous (the events it appended before the throw or its first
 *   `await` stay in the user's queue and ship with its next seal), or when
 *   a batch this call sealed could not be persisted (a storage write
 *   failed, so the caller must not assume delivery). On a queue large
 *   enough to seal into several batches, a failed write drops that batch
 *   while the others land - those WILL ship, so re-reporting the same
 *   events after a rejection can duplicate them on the server.
 */
async function reportUserBatch({ userId, build }: ReportUserBatchArgs): Promise<void> {
  /**
   * Reject a nested call before touching runtime state. A reportUserBatch
   * invoked from inside another's `build` would otherwise retire the outer
   * token in its own finally, corrupting the outer build window.
   */
  if (activeBuildToken !== null) {
    throw new Error('reportUserBatch: nested call inside build');
  }
  const persisted = withUser<Promise<boolean> | null>({
    fnName: 'reportUserBatch',
    userId,
    run: ({ runtime, userIdBytes }) => {
      /**
       * Snapshot before `build`: a queue that crosses the cut threshold
       * inside `build` seals itself right there, and that write belongs
       * to this call as much as the explicit seal below does.
       */
      const alreadyPending = new Set(runtime.pendingPersists);
      const buildToken = Symbol('reportUserBatch build');
      activeBuildToken = buildToken;
      let buildResult: unknown;
      try {
        buildResult = build(createUserReporter(buildToken));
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
          console.error('reportUserBatch: async build rejected after it was refused.', error);
        });
        throw new Error('reportUserBatch: build must be synchronous');
      }
      /**
       * A seal hands its batches to the persistence chain synchronously,
       * so every write this call caused is pending by now, and none of
       * them can have settled inside this synchronous frame.
       */
      runtime.users.sealUser(userIdBytes);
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
    throw new Error('reportUserBatch: batch persistence failed');
  }
}

export { reportUserBatch };
