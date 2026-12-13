/**
 * Types for `reportEntityBatch`, the ship-now entry point of the relay
 * SDK, and the reporter it hands its `build` callback.
 */

import type {
  ReportABTestGroupAssignmentArgs,
  ReportAdItemsGrantedArgs,
  ReportAdOfferedArgs,
  ReportAdRevenueArgs,
  ReportCustomEventArgs,
  ReportInAppPurchaseArgs,
  ReportInAppPurchaseItemsGrantedArgs,
  ReportItemsExchangeArgs,
  ReportItemsResetArgs,
  ReportSubscriptionItemsGrantedArgs,
  ReportSubscriptionRevenueArgs,
} from '@keewano/core';

import type { EntityId, UserId } from './report';

/**
 * The per-entity emission surface handed to a `reportEntityBatch` build
 * callback. Every method appends to the one batch being assembled for the
 * current entity; there is no global "current entity", so events can only
 * be produced through a reporter scoped to a specific entity.
 *
 * Mirrors the React Native report surface minus the UI-tracking methods
 * (button / window / scene), which are not meaningful on a headless
 * server, and minus identity / consent / lifecycle calls, which do not
 * belong inside a single entity's batch.
 *
 * reportOnboardingMilestone - onboarding step with a per-entity-session
 *   dedup suffix (repeats become `name (#2)`, `name (#3)`, ...).
 * reportABTestGroupAssignment - experiment exposure (test name + single
 *   ASCII group letter).
 * reportInAppPurchase / reportInAppPurchaseItemsGranted - purchase signal
 *   and the items it granted.
 * reportAdOffered / reportAdRevenue / reportAdItemsGranted - ad funnel
 *   signals and the items an ad granted.
 * reportSubscriptionRevenue / reportSubscriptionItemsGranted -
 *   subscription revenue and the items it granted.
 * reportItemsExchange / reportItemsReset - inventory mutations.
 * reportInstallCampaign - attribution campaign for this entity.
 * reportGameLanguage - the entity's in-game language.
 * reportCustomEvent - a host-declared event from the init `customEventSet`.
 * logError - a free-form error string for this entity.
 */
interface EntityReporter {
  reportOnboardingMilestone(name: string): void;
  reportABTestGroupAssignment(args: ReportABTestGroupAssignmentArgs): void;
  reportInAppPurchase(args: ReportInAppPurchaseArgs): void;
  reportInAppPurchaseItemsGranted(args: ReportInAppPurchaseItemsGrantedArgs): void;
  reportAdOffered(args: ReportAdOfferedArgs): void;
  reportAdRevenue(args: ReportAdRevenueArgs): void;
  reportAdItemsGranted(args: ReportAdItemsGrantedArgs): void;
  reportSubscriptionRevenue(args: ReportSubscriptionRevenueArgs): void;
  reportSubscriptionItemsGranted(args: ReportSubscriptionItemsGrantedArgs): void;
  reportItemsExchange(args: ReportItemsExchangeArgs): void;
  reportItemsReset(args: ReportItemsResetArgs): void;
  reportInstallCampaign(campaign: string): void;
  reportGameLanguage(language: string): void;
  reportCustomEvent(args: ReportCustomEventArgs): void;
  logError(message: string): void;
}

/**
 * Args for `reportEntityBatch`.
 *
 * entityId - entity this batch is attributed to: a 36-char hyphenated
 *   UUID string, or a numeric (up to 64-bit) id as a `bigint` (packed
 *   into the last 8 bytes of the UUID as a uint64). Sets the batch-level
 *   `K-Uid` / `.kwub` UserId (the wire field keeps its name); required so
 *   nothing ships under the all-zero id.
 * build - synchronous callback that emits the entity's events through the
 *   supplied {@link EntityReporter}. It runs against the entity's own queue,
 *   which is sealed as soon as it returns, so every event lands in that
 *   entity's batch. It MUST stay synchronous: the queue is installed only
 *   for the duration of the call, and a reporter used after it returns
 *   throws.
 */
interface ReportEntityBatchArgs {
  entityId: EntityId;
  build: (reporter: EntityReporter) => void;
}

/**
 * @deprecated Renamed to {@link EntityReporter}; this alias is kept so
 * code written against the user names still compiles.
 */
type UserReporter = EntityReporter;

/**
 * @deprecated Renamed to {@link ReportEntityBatchArgs}, with `userId`
 * renamed to `entityId`; the args of the deprecated `reportUserBatch`.
 */
interface ReportUserBatchArgs {
  /** @deprecated Renamed to `entityId`, on `reportEntityBatch`. */
  userId: UserId;
  build: (reporter: UserReporter) => void;
}

/**
 * Args bag for `reportBatch`, the body both batch calls share.
 *
 * fnName - The public call, which names every error.
 * args - That call's args bag, as the caller passed it.
 */
interface ReportBatchArgs {
  fnName: string;
  args: ReportEntityBatchArgs | ReportUserBatchArgs;
}

export type {
  ReportBatchArgs,
  ReportEntityBatchArgs,
  EntityReporter,
  ReportUserBatchArgs,
  UserReporter,
};
