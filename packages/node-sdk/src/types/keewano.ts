/**
 * Public Node SDK API contract. The `Keewano` facade exported from the
 * package barrel implements it.
 *
 * The Node SDK runs in relay mode: one server process reports on behalf of
 * many end users. There is no global "current user" and no process
 * self-telemetry, so the surface is intentionally tiny - boot, tear down,
 * and emit one user's batch at a time.
 *
 * Lifecycle (`init`, `shutdown`, `isReady`) - boot the SDK and wind it
 *   down. `init` is fire-and-forget but returns a Promise so callers can
 *   await the post-init state.
 * Relay (`reportUserBatch`) - emit one self-contained batch attributed to
 *   a single end user; the events are produced through the reporter handed
 *   to its build callback.
 */

import type { NodeKeewanoConfig } from './config';
import type { ReportUserBatchArgs } from './relay';
import type {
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
  WithUserId,
} from './report';

interface NodeKeewanoApi {
  init(config: NodeKeewanoConfig): Promise<void>;
  shutdown(): Promise<void>;
  isReady(): boolean;
  reportUserBatch(args: ReportUserBatchArgs): Promise<void>;
  reportOnboardingMilestone(args: ReportOnboardingMilestoneArgs): void;
  reportABTestGroupAssignment(args: WithUserId<ReportABTestGroupAssignmentArgs>): void;
  reportInAppPurchase(args: WithUserId<ReportInAppPurchaseArgs>): void;
  reportInAppPurchaseItemsGranted(args: WithUserId<ReportInAppPurchaseItemsGrantedArgs>): void;
  reportAdOffered(args: WithUserId<ReportAdOfferedArgs>): void;
  reportAdRevenue(args: WithUserId<ReportAdRevenueArgs>): void;
  reportAdItemsGranted(args: WithUserId<ReportAdItemsGrantedArgs>): void;
  reportSubscriptionRevenue(args: WithUserId<ReportSubscriptionRevenueArgs>): void;
  reportSubscriptionItemsGranted(args: WithUserId<ReportSubscriptionItemsGrantedArgs>): void;
  reportItemsExchange(args: WithUserId<ReportItemsExchangeArgs>): void;
  reportItemsReset(args: WithUserId<ReportItemsResetArgs>): void;
  reportInstallCampaign(args: ReportInstallCampaignArgs): void;
  reportGameLanguage(args: ReportGameLanguageArgs): void;
  reportCustomEvent(args: WithUserId<ReportCustomEventArgs>): void;
  logError(args: LogErrorArgs): void;
}

export type { NodeKeewanoApi };
