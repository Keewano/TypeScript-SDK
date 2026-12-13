/**
 * Public web SDK API contract, implemented by the `Keewano` facade.
 * Mirrors the mobile facade minus what the web has no analogue for
 * (scene tracking, install-id read, pre-integration registration).
 * Every method is guard-wrapped: SDK errors are logged internally and
 * never propagate into the host page; the async methods resolve even
 * on internal failure. `init` is fire-and-forget but returns a
 * Promise so tests can await the post-init state. The composite
 * monetization / inventory reports emit multiple wire events under a
 * shared frame timestamp; `reportCustomEvent` is usually called
 * through the typed wrappers `@keewano/codegen` generates.
 */

import type {
  ConsentState,
  EncodedBatch,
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
  UserIdentifiers,
} from '@keewano/core';

import type { WebKeewanoConfig } from './config';
import type { WebSdkRuntime } from './runtime';
import type { SessionIdentity } from '../session';

interface WebKeewanoApi {
  init(config: WebKeewanoConfig): Promise<void>;
  shutdown(): Promise<void>;
  isReady(): boolean;
  setUserId(userId: string | bigint): void;
  resetState(): Promise<void>;
  setUserConsent(granted: boolean): Promise<void>;
  markAsTestUser(name: string): void;
  reportButtonClick(name: string): void;
  reportWindowOpen(name: string): void;
  reportWindowClose(name: string): void;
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
 * Args bag for the facade's `warnIfConsentUnmoved` helper. Internal to
 * the facade; not re-exported from the package.
 *
 * granted - What the caller asked for.
 * recorded - What the record holds after the call, which a one-shot
 *   decision leaves unchanged when a second call cannot move it.
 */
interface WarnIfConsentUnmovedArgs {
  granted: boolean;
  recorded: ConsentState;
}

/**
 * Args bag for the facade's `sendBatchesAtExit` helper. Internal to
 * the facade; not re-exported from the package.
 *
 * runtime - Session whose page is sending at exit.
 * batches - The batches just sealed, in ascending batch order.
 * saved - Settles once the persist writing those batches to the queue
 *   has landed or failed.
 */
interface SendBatchesAtExitArgs {
  runtime: WebSdkRuntime;
  batches: readonly EncodedBatch[];
  saved: () => Promise<unknown>;
}

/**
 * Args bag for the facade's `switchIdentity`.
 *
 * runtime - The page's runtime, moved over in place.
 * identifiers - The pair the page continues under.
 * persist - Whether this page writes the pair to the shared record; a
 *   page following another page's reset finds it written already.
 */
interface SwitchIdentityArgs {
  runtime: WebSdkRuntime;
  identifiers: UserIdentifiers;
  persist: boolean;
}

/**
 * Args bag for the facade's `sealUnderOldIdentity`.
 *
 * runtime - The page's runtime, still under the old identity.
 * afterSwap - The synchronous switch, run inside the persist's swap.
 */
interface SealUnderOldIdentityArgs {
  runtime: WebSdkRuntime;
  afterSwap: () => void;
}

/**
 * Args bag for the facade's `moveToIdentity`.
 *
 * runtime - The page's runtime, moved over in place.
 * identifiers - The pair the page continues under.
 * retiring - The install id the page leaves.
 * identity - The new session, already recorded under the new install id.
 */
interface MoveToIdentityArgs {
  runtime: WebSdkRuntime;
  identifiers: UserIdentifiers;
  retiring: Uint8Array;
  identity: SessionIdentity;
}

/**
 * Args bag for the facade's `tieSuffixes`.
 *
 * runtime - The page's runtime, for the record and the origin's lock.
 * installId - The install id the sessions belong to.
 * suffixes - The session suffixes to tie to it; ones already recorded
 *   keep their earlier identity.
 */
interface TieSuffixesArgs {
  runtime: WebSdkRuntime;
  installId: Uint8Array;
  suffixes: readonly string[];
}

/**
 * Args bag for the facade's `followRecord` and `settleRecord`.
 *
 * runtime - The page's runtime.
 * identifiers - The pair another page recorded.
 */
interface FollowRecordArgs {
  runtime: WebSdkRuntime;
  identifiers: UserIdentifiers;
}

export type {
  FollowRecordArgs,
  MoveToIdentityArgs,
  SealUnderOldIdentityArgs,
  SwitchIdentityArgs,
  TieSuffixesArgs,
  SendBatchesAtExitArgs,
  WarnIfConsentUnmovedArgs,
  WebKeewanoApi,
};
