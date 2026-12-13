/**
 * The per-entity reporting API. Every call names its entity; that
 * entity's queue in `runtime.entities` is installed as the runtime's
 * dispatcher for the duration of the synchronous call, so the shared
 * core `report*` functions (validation, encoding, the onboarding dedup
 * over the swapped-in counters) land the event in that queue and
 * nowhere else. Nothing is persisted here: a queue seals itself on
 * size, the idle sweep seals it on silence, and `reportEntityBatch` or
 * shutdown seal it on demand.
 */

import type {
  ActiveEntity,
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
  ResolveEntityIdBytesArgs,
  WithEntityArgs,
  WithEntity,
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
 * The 16 wire bytes of the entity a call named, as `entityId` or the
 * deprecated `userId`. The errors name the key the caller used.
 *
 * @throws Error when both keys are set: two ids for one call, and letting
 *   either win would attribute the events to an entity nobody can tell
 *   was meant.
 * @throws Error when neither is set.
 * @throws TypeError when a string id is not a valid UUID.
 * @throws RangeError when a bigint id is negative or exceeds uint64.
 * @throws Error when the id resolves to the all-zero "no entity" id.
 */
function resolveEntityIdBytes({ fnName, ref }: ResolveEntityIdBytesArgs): Uint8Array {
  const { entityId, userId } = ref;
  const hasEntityId = entityId !== undefined && entityId !== null;
  const hasUserId = userId !== undefined && userId !== null;
  if (hasEntityId && hasUserId) {
    throw new Error(`${fnName}: pass entityId or the deprecated userId, not both`);
  }
  const id = hasEntityId ? entityId : userId;
  if (id === undefined || id === null) {
    throw new Error(`${fnName}: entityId (or the deprecated userId) is required`);
  }
  const bytes = typeof id === 'bigint' ? bigintToUuidBytes(id) : uuidToBytes(id);
  if (bytes.every((byte) => byte === 0)) {
    throw new Error(`${fnName}: ${hasEntityId ? 'entityId' : 'userId'} is the empty UUID`);
  }
  return bytes;
}

/**
 * Run `run` with the entity's sink installed as the runtime dispatcher
 * and the entity's onboarding counters as the runtime counters, restoring
 * both afterwards whatever happens. Synchronous on purpose: an await
 * inside would let another caller's events land in this entity's queue.
 */
function withEntity<T>({ fnName, ref, run }: WithEntityArgs<T>): T {
  const runtime = getRuntime();
  const entityIdBytes = resolveEntityIdBytes({ fnName, ref });
  const sink = runtime.entities.forUser(entityIdBytes);
  const previousDispatcher = runtime.dispatcher;
  const previousCounters = runtime.onboardingCounters;
  runtime.dispatcher = sink;
  runtime.onboardingCounters = sink.onboardingCounters;
  try {
    const active: ActiveEntity = { runtime, entityIdBytes };
    return run(active);
  } finally {
    runtime.dispatcher = previousDispatcher;
    runtime.onboardingCounters = previousCounters;
  }
}

function reportOnboardingMilestone({
  entityId,
  userId,
  name,
}: ReportOnboardingMilestoneArgs): void {
  withEntity({
    fnName: 'reportOnboardingMilestone',
    ref: { entityId, userId },
    run: () => {
      coreReportOnboardingMilestone(name);
    },
  });
}

function reportABTestGroupAssignment({
  entityId,
  userId,
  ...args
}: WithEntity<ReportABTestGroupAssignmentArgs>): void {
  withEntity({
    fnName: 'reportABTestGroupAssignment',
    ref: { entityId, userId },
    run: () => {
      coreReportABTestGroupAssignment(args);
    },
  });
}

function reportInAppPurchase({
  entityId,
  userId,
  ...args
}: WithEntity<ReportInAppPurchaseArgs>): void {
  withEntity({
    fnName: 'reportInAppPurchase',
    ref: { entityId, userId },
    run: () => {
      coreReportInAppPurchase(args);
    },
  });
}

function reportInAppPurchaseItemsGranted({
  entityId,
  userId,
  ...args
}: WithEntity<ReportInAppPurchaseItemsGrantedArgs>): void {
  withEntity({
    fnName: 'reportInAppPurchaseItemsGranted',
    ref: { entityId, userId },
    run: () => {
      coreReportInAppPurchaseItemsGranted(args);
    },
  });
}

function reportAdOffered({ entityId, userId, ...args }: WithEntity<ReportAdOfferedArgs>): void {
  withEntity({
    fnName: 'reportAdOffered',
    ref: { entityId, userId },
    run: () => {
      coreReportAdOffered(args);
    },
  });
}

function reportAdRevenue({ entityId, userId, ...args }: WithEntity<ReportAdRevenueArgs>): void {
  withEntity({
    fnName: 'reportAdRevenue',
    ref: { entityId, userId },
    run: () => {
      coreReportAdRevenue(args);
    },
  });
}

function reportAdItemsGranted({
  entityId,
  userId,
  ...args
}: WithEntity<ReportAdItemsGrantedArgs>): void {
  withEntity({
    fnName: 'reportAdItemsGranted',
    ref: { entityId, userId },
    run: () => {
      coreReportAdItemsGranted(args);
    },
  });
}

function reportSubscriptionRevenue({
  entityId,
  userId,
  ...args
}: WithEntity<ReportSubscriptionRevenueArgs>): void {
  withEntity({
    fnName: 'reportSubscriptionRevenue',
    ref: { entityId, userId },
    run: () => {
      coreReportSubscriptionRevenue(args);
    },
  });
}

function reportSubscriptionItemsGranted({
  entityId,
  userId,
  ...args
}: WithEntity<ReportSubscriptionItemsGrantedArgs>): void {
  withEntity({
    fnName: 'reportSubscriptionItemsGranted',
    ref: { entityId, userId },
    run: () => {
      coreReportSubscriptionItemsGranted(args);
    },
  });
}

function reportItemsExchange({
  entityId,
  userId,
  ...args
}: WithEntity<ReportItemsExchangeArgs>): void {
  withEntity({
    fnName: 'reportItemsExchange',
    ref: { entityId, userId },
    run: () => {
      coreReportItemsExchange(args);
    },
  });
}

function reportItemsReset({ entityId, userId, ...args }: WithEntity<ReportItemsResetArgs>): void {
  withEntity({
    fnName: 'reportItemsReset',
    ref: { entityId, userId },
    run: () => {
      coreReportItemsReset(args);
    },
  });
}

function reportInstallCampaign({ entityId, userId, campaign }: ReportInstallCampaignArgs): void {
  withEntity({
    fnName: 'reportInstallCampaign',
    ref: { entityId, userId },
    run: () => {
      coreReportInstallCampaign(campaign);
    },
  });
}

function reportGameLanguage({ entityId, userId, language }: ReportGameLanguageArgs): void {
  withEntity({
    fnName: 'reportGameLanguage',
    ref: { entityId, userId },
    run: () => {
      coreReportGameLanguage(language);
    },
  });
}

function reportCustomEvent({ entityId, userId, ...args }: WithEntity<ReportCustomEventArgs>): void {
  withEntity({
    fnName: 'reportCustomEvent',
    ref: { entityId, userId },
    run: () => {
      coreReportCustomEvent(args);
    },
  });
}

function logError({ entityId, userId, message }: LogErrorArgs): void {
  withEntity({
    fnName: 'logError',
    ref: { entityId, userId },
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
  withEntity,
};
