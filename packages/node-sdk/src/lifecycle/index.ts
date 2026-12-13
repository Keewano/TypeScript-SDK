/**
 * Internal lifecycle barrel: the boot, teardown, and relay entry points
 * the public `Keewano` facade assembles. Not part of the package's public
 * API.
 */

export { init } from './init';
export { reportEntityBatch, reportUserBatch } from './relay';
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
} from './report';
export { shutdown } from './shutdown';
