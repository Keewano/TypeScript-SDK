/**
 * Types of the per-user reporting API: every report call names the end
 * user it is about, because a server reports on behalf of many users
 * and no call has an implicit one.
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

import type { NodeRuntime } from './runtime';

/**
 * An end user's id: a 36-char hyphenated UUID string, or a numeric id
 * up to 64 bits as a `bigint`, packed into the last 8 bytes of the UUID.
 */
type UserId = string | bigint;

/** A core report args bag plus the end user the report is about. */
type WithUserId<T> = T & { userId: UserId };

/**
 * Args of the reports whose core form takes a single string.
 *
 * userId - The end user.
 * name - Onboarding milestone name.
 * campaign - Attribution campaign.
 * language - The user's in-game language.
 * message - Free-form error text.
 */
interface ReportOnboardingMilestoneArgs {
  userId: UserId;
  name: string;
}

interface ReportInstallCampaignArgs {
  userId: UserId;
  campaign: string;
}

interface ReportGameLanguageArgs {
  userId: UserId;
  language: string;
}

interface LogErrorArgs {
  userId: UserId;
  message: string;
}

/**
 * Args bag for `withUser`.
 *
 * fnName - The public function on whose behalf the user id is checked;
 *   names the error when it is refused.
 * userId - The end user.
 * run - Runs while the user's sink is installed as the runtime's
 *   dispatcher; what it returns is returned.
 */
interface WithUserArgs<T> {
  fnName: string;
  userId: UserId;
  run: (active: ActiveUser) => T;
}

/**
 * What `withUser` hands its callback.
 *
 * runtime - The installed runtime.
 * userIdBytes - The user id as the 16 wire bytes.
 */
interface ActiveUser {
  runtime: NodeRuntime;
  userIdBytes: Uint8Array;
}

/**
 * Args bag for `resolveUserIdBytes`.
 *
 * fnName - Names the error when the id is the all-zero one; a malformed
 *   id is refused by the shared parsers under their own names.
 * userId - The end user.
 */
interface ResolveUserIdBytesArgs {
  fnName: string;
  userId: UserId;
}

export type {
  ActiveUser,
  LogErrorArgs,
  ReportGameLanguageArgs,
  ReportInstallCampaignArgs,
  ReportOnboardingMilestoneArgs,
  ResolveUserIdBytesArgs,
  UserId,
  WithUserArgs,
  WithUserId,
};
export type {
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
};
