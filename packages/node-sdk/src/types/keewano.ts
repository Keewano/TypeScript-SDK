/**
 * Public Node SDK API contract. The `Keewano` facade exported from the
 * package barrel implements it.
 *
 * The Node SDK runs in relay mode: one server process reports on behalf of
 * many entities. There is no global "current entity" and no process
 * self-telemetry, so the surface is intentionally tiny - boot, tear down,
 * and emit one entity's batch at a time.
 *
 * Lifecycle (`init`, `shutdown`, `isReady`) - boot the SDK and wind it
 *   down. `init` is fire-and-forget but returns a Promise so callers can
 *   await the post-init state.
 * Relay (`reportEntityBatch`) - emit one self-contained batch attributed to
 *   a single entity; the events are produced through the reporter handed
 *   to its build callback.
 *
 * The entity was called the user before; the user names (`userId`,
 * `reportUserBatch`, `maxUsers`, `userIdleMs` and the types) still work
 * and are marked deprecated.
 */

import type { NodeKeewanoConfig } from './config';
import type { ReportEntityBatchArgs, ReportUserBatchArgs } from './relay';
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
  WithEntity,
} from './report';

interface NodeKeewanoApi {
  init(config: NodeKeewanoConfig): Promise<void>;
  shutdown(): Promise<void>;
  isReady(): boolean;
  reportEntityBatch(args: ReportEntityBatchArgs): Promise<void>;
  /** @deprecated Renamed to `reportEntityBatch`, with `userId` renamed to `entityId`. */
  reportUserBatch(args: ReportUserBatchArgs): Promise<void>;
  reportOnboardingMilestone(args: ReportOnboardingMilestoneArgs): void;
  reportABTestGroupAssignment(args: WithEntity<ReportABTestGroupAssignmentArgs>): void;
  reportInAppPurchase(args: WithEntity<ReportInAppPurchaseArgs>): void;
  reportInAppPurchaseItemsGranted(args: WithEntity<ReportInAppPurchaseItemsGrantedArgs>): void;
  reportAdOffered(args: WithEntity<ReportAdOfferedArgs>): void;
  reportAdRevenue(args: WithEntity<ReportAdRevenueArgs>): void;
  reportAdItemsGranted(args: WithEntity<ReportAdItemsGrantedArgs>): void;
  reportSubscriptionRevenue(args: WithEntity<ReportSubscriptionRevenueArgs>): void;
  reportSubscriptionItemsGranted(args: WithEntity<ReportSubscriptionItemsGrantedArgs>): void;
  reportItemsExchange(args: WithEntity<ReportItemsExchangeArgs>): void;
  reportItemsReset(args: WithEntity<ReportItemsResetArgs>): void;
  reportInstallCampaign(args: ReportInstallCampaignArgs): void;
  reportGameLanguage(args: ReportGameLanguageArgs): void;
  reportCustomEvent(args: WithEntity<ReportCustomEventArgs>): void;
  logError(args: LogErrorArgs): void;
}

export type { NodeKeewanoApi };
