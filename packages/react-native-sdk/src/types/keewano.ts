/**
 * Public SDK API contract. The single facade object exported as
 * `Keewano` from the package barrel implements this interface;
 * end users program against it.
 *
 * Lifecycle (`init`, `shutdown`, `isReady`) - boot the SDK and wind
 *   it down. `init` is fire-and-forget but returns a Promise so
 *   tests can await the post-init state.
 * Identity (`getInstallId`, `setUserId`, `resetState`, `setUserConsent`,
 *   `markAsTestUser`, `reportUserRegisteredBeforeSDKIntegration`) -
 *   identity + consent + QA-tester surface. `resetState` forgets the
 *   install id and the user id for a logout and continues as a new
 *   install: what was reported before it still ships under the old ids,
 *   the new session opens with the launch events, and a `setUserId` or
 *   pre-SDK registration made while it is in progress applies to the
 *   new identity once it completes.
 * UI tracking (`reportButtonClick`, `reportWindowOpen`,
 *   `reportWindowClose`, `reportOnboardingMilestone`,
 *   `reportABTestGroupAssignment`) - manual hooks for screens and
 *   buttons that auto-tracking does not cover.
 * Monetization + inventory (`reportInAppPurchase`, `reportAdOffered`,
 *   `reportAdRevenue`, `reportSubscriptionRevenue`, the
 *   `report*ItemsGranted` family, `reportItemsExchange`,
 *   `reportItemsReset`) - composite-report APIs that emit multiple
 *   wire events under a shared frame timestamp.
 * Custom events (`reportCustomEvent`) - emit a host-declared event from
 *   the `customEventSet` passed to init. Usually called through the
 *   typed wrappers `@keewano/codegen` generates rather than by hand.
 * Miscellaneous (`reportInstallCampaign`, `reportGameLanguage`,
 *   `logError`) - one-off single-event reports.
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
  RetiredInstallIds,
  StorageAdapter,
  UserIdentifiers,
} from '@keewano/core';

import type { KeewanoConfig } from './config';
import type { SdkRuntime } from './runtime';

interface KeewanoApi {
  init(config: KeewanoConfig): Promise<void>;
  shutdown(): Promise<void>;
  isReady(): boolean;
  getInstallId(): Promise<string>;
  setUserId(userId: string | bigint): void;
  resetState(): Promise<void>;
  setUserConsent(granted: boolean): Promise<void>;
  markAsTestUser(name: string): void;
  reportUserRegisteredBeforeSDKIntegration(date: Date): Promise<void>;
  reportButtonClick(name: string): void;
  reportWindowOpen(name: string): void;
  reportWindowClose(name: string): void;
  reportSceneLoaded(name: string): void;
  reportSceneUnloaded(name: string): void;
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
 * Args bag for the facade's `applyConsent`.
 *
 * runtime - The runtime the decision applies to.
 * granted - User decision: `true` -> grant, `false` -> refusal.
 */
interface ApplyConsentArgs {
  runtime: SdkRuntime;
  granted: boolean;
}

/**
 * Args bag for the facade's `sweepRetiredIdsAgainstDisk`.
 *
 * storage - Adapter holding the batch directory and the identity files.
 * retired - The retired-ids record as loaded; entries without files go.
 */
interface SweepRetiredIdsAgainstDiskArgs {
  storage: StorageAdapter;
  retired: RetiredInstallIds;
}

/**
 * Args bag for the facade's `sealAndSwitch` and `switchIdentity`.
 *
 * runtime - The runtime, moved over in place.
 * identifiers - The pair it continues under.
 */
interface SwitchIdentityArgs {
  runtime: SdkRuntime;
  identifiers: UserIdentifiers;
}

export type { ApplyConsentArgs, KeewanoApi, SweepRetiredIdsAgainstDiskArgs, SwitchIdentityArgs };
