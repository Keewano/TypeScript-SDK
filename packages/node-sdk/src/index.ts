/**
 * `@keewano/node-sdk` - Keewano analytics for Node.js services, built on
 * `@keewano/core`.
 *
 * The SDK runs in relay mode: a single server process reports telemetry on
 * behalf of many entities. `Keewano.init({ apiKey })` boots it; every
 * `Keewano.report*({ entityId, ... })` call queues an event for one entity,
 * and `Keewano.reportEntityBatch({ entityId, build })` ships an entity's
 * queue at once, with events produced through the reporter handed to `build`.
 * The earlier user names (`userId`, `reportUserBatch` and their types) are
 * deprecated aliases of these.
 *
 * The package also exposes its persistence building block
 * (`NodeStorageAdapter`), re-exports the shared transport hook, and
 * re-exports the custom-event and report argument types so hosts can type
 * their reporter calls without reaching into `@keewano/core`.
 */

export type {
  AdTypeValue,
  CustomEventDef,
  CustomEventSet,
  Item,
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
  TransportFetch,
} from '@keewano/core';

export { AdType, configureTransportFetch } from '@keewano/core';

export type { NodeKeewanoApi } from './keewano';

export { Keewano } from './keewano';

export type { NodeKeewanoConfig } from './types/config';

export type {
  ReportEntityBatchArgs,
  EntityReporter,
  ReportUserBatchArgs,
  UserReporter,
} from './types/relay';

export type {
  LogErrorArgs,
  ReportGameLanguageArgs,
  ReportInstallCampaignArgs,
  ReportOnboardingMilestoneArgs,
  EntityId,
  UserId,
  WithEntityId,
  WithUserId,
} from './types/report';

export type { NodeFsLike, NodeStorageAdapterArgs } from './storage';

export { NodeStorageAdapter } from './storage';
