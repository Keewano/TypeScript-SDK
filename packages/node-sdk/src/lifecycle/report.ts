/**
 * The per-user reporting API. Every call names its end user; that
 * user's queue in `runtime.users` is installed as the runtime's
 * dispatcher for the duration of the synchronous call, so the shared
 * core `report*` functions (validation, encoding, the onboarding dedup
 * over the swapped-in counters) land the event in that queue and
 * nowhere else. Nothing is persisted here: a queue seals itself on
 * size, the idle sweep seals it on silence, and `reportUserBatch` or
 * shutdown seal it on demand.
 */

import type {
  ActiveUser,
  LogErrorArgs,
  ReportABTestGroupAssignmentArgs,
  ReportAdItemsGrantedArgs,
  ReportAdOfferedArgs,
  ReportAdRevenueArgs,
  ReportCustomEventArgs,
  ReportGameLanguageArgs,
  ReportInAppPurchaseArgs,
  ReportInAppPurchaseItemsGrantedArgs,
  ReportInstallCampaignArgs,
  ReportItemsExchangeArgs,
  ReportItemsResetArgs,
  ReportOnboardingMilestoneArgs,
  ReportSubscriptionItemsGrantedArgs,
  ReportSubscriptionRevenueArgs,
  ResolveUserIdBytesArgs,
  WithUserArgs,
  WithUserId,
} from '../types/report';

import {
  bigintToUuidBytes,
  uuidToBytes,
  logError as coreLogError,
  reportABTestGroupAssignment as coreReportABTestGroupAssignment,
  reportAdItemsGranted as coreReportAdItemsGranted,
  reportAdOffered as coreReportAdOffered,
  reportAdRevenue as coreReportAdRevenue,
  reportCustomEvent as coreReportCustomEvent,
  reportGameLanguage as coreReportGameLanguage,
  reportInAppPurchase as coreReportInAppPurchase,
  reportInAppPurchaseItemsGranted as coreReportInAppPurchaseItemsGranted,
  reportInstallCampaign as coreReportInstallCampaign,
  reportItemsExchange as coreReportItemsExchange,
  reportItemsReset as coreReportItemsReset,
  reportOnboardingMilestone as coreReportOnboardingMilestone,
  reportSubscriptionItemsGranted as coreReportSubscriptionItemsGranted,
  reportSubscriptionRevenue as coreReportSubscriptionRevenue,
} from '@keewano/core';

import { getRuntime } from '../runtime';

/**
 * The 16 wire bytes of a user id.
 *
 * @throws TypeError when a string id is not a valid UUID.
 * @throws RangeError when a bigint id is negative or exceeds uint64.
 * @throws Error when the id resolves to the all-zero "no user" id.
 */
function resolveUserIdBytes({ fnName, userId }: ResolveUserIdBytesArgs): Uint8Array {
  const bytes = typeof userId === 'bigint' ? bigintToUuidBytes(userId) : uuidToBytes(userId);
  if (bytes.every((byte) => byte === 0)) {
    throw new Error(`${fnName}: userId is the empty UUID`);
  }
  return bytes;
}

/**
 * Run `run` with the user's sink installed as the runtime dispatcher
 * and the user's onboarding counters as the runtime counters, restoring
 * both afterwards whatever happens. Synchronous on purpose: an await
 * inside would let another caller's events land in this user's queue.
 */
function withUser<T>({ fnName, userId, run }: WithUserArgs<T>): T {
  const runtime = getRuntime();
  const userIdBytes = resolveUserIdBytes({ fnName, userId });
  const sink = runtime.users.forUser(userIdBytes);
  const previousDispatcher = runtime.dispatcher;
  const previousCounters = runtime.onboardingCounters;
  runtime.dispatcher = sink;
  runtime.onboardingCounters = sink.onboardingCounters;
  try {
    const active: ActiveUser = { runtime, userIdBytes };
    return run(active);
  } finally {
    runtime.dispatcher = previousDispatcher;
    runtime.onboardingCounters = previousCounters;
  }
}

function reportOnboardingMilestone({ userId, name }: ReportOnboardingMilestoneArgs): void {
  withUser({
    fnName: 'reportOnboardingMilestone',
    userId,
    run: () => {
      coreReportOnboardingMilestone(name);
    },
  });
}

function reportABTestGroupAssignment({
  userId,
  ...args
}: WithUserId<ReportABTestGroupAssignmentArgs>): void {
  withUser({
    fnName: 'reportABTestGroupAssignment',
    userId,
    run: () => {
      coreReportABTestGroupAssignment(args);
    },
  });
}

function reportInAppPurchase({ userId, ...args }: WithUserId<ReportInAppPurchaseArgs>): void {
  withUser({
    fnName: 'reportInAppPurchase',
    userId,
    run: () => {
      coreReportInAppPurchase(args);
    },
  });
}

function reportInAppPurchaseItemsGranted({
  userId,
  ...args
}: WithUserId<ReportInAppPurchaseItemsGrantedArgs>): void {
  withUser({
    fnName: 'reportInAppPurchaseItemsGranted',
    userId,
    run: () => {
      coreReportInAppPurchaseItemsGranted(args);
    },
  });
}

function reportAdOffered({ userId, ...args }: WithUserId<ReportAdOfferedArgs>): void {
  withUser({
    fnName: 'reportAdOffered',
    userId,
    run: () => {
      coreReportAdOffered(args);
    },
  });
}

function reportAdRevenue({ userId, ...args }: WithUserId<ReportAdRevenueArgs>): void {
  withUser({
    fnName: 'reportAdRevenue',
    userId,
    run: () => {
      coreReportAdRevenue(args);
    },
  });
}

function reportAdItemsGranted({ userId, ...args }: WithUserId<ReportAdItemsGrantedArgs>): void {
  withUser({
    fnName: 'reportAdItemsGranted',
    userId,
    run: () => {
      coreReportAdItemsGranted(args);
    },
  });
}

function reportSubscriptionRevenue({
  userId,
  ...args
}: WithUserId<ReportSubscriptionRevenueArgs>): void {
  withUser({
    fnName: 'reportSubscriptionRevenue',
    userId,
    run: () => {
      coreReportSubscriptionRevenue(args);
    },
  });
}

function reportSubscriptionItemsGranted({
  userId,
  ...args
}: WithUserId<ReportSubscriptionItemsGrantedArgs>): void {
  withUser({
    fnName: 'reportSubscriptionItemsGranted',
    userId,
    run: () => {
      coreReportSubscriptionItemsGranted(args);
    },
  });
}

function reportItemsExchange({ userId, ...args }: WithUserId<ReportItemsExchangeArgs>): void {
  withUser({
    fnName: 'reportItemsExchange',
    userId,
    run: () => {
      coreReportItemsExchange(args);
    },
  });
}

function reportItemsReset({ userId, ...args }: WithUserId<ReportItemsResetArgs>): void {
  withUser({
    fnName: 'reportItemsReset',
    userId,
    run: () => {
      coreReportItemsReset(args);
    },
  });
}

function reportInstallCampaign({ userId, campaign }: ReportInstallCampaignArgs): void {
  withUser({
    fnName: 'reportInstallCampaign',
    userId,
    run: () => {
      coreReportInstallCampaign(campaign);
    },
  });
}

function reportGameLanguage({ userId, language }: ReportGameLanguageArgs): void {
  withUser({
    fnName: 'reportGameLanguage',
    userId,
    run: () => {
      coreReportGameLanguage(language);
    },
  });
}

function reportCustomEvent({ userId, ...args }: WithUserId<ReportCustomEventArgs>): void {
  withUser({
    fnName: 'reportCustomEvent',
    userId,
    run: () => {
      coreReportCustomEvent(args);
    },
  });
}

function logError({ userId, message }: LogErrorArgs): void {
  withUser({
    fnName: 'logError',
    userId,
    run: () => {
      coreLogError(message);
    },
  });
}

export {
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
  withUser,
};
