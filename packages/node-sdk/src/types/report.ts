/**
 * Types of the per-entity reporting API: every report call names the
 * entity it is about, because a server reports on behalf of many entities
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
 * An entity's id: a 36-char hyphenated UUID string, or a numeric id
 * up to 64 bits as a `bigint`, packed into the last 8 bytes of the UUID.
 */
type EntityId = string | bigint;

/**
 * @deprecated Renamed to {@link EntityId}; this alias is kept so code
 * written against the user names still compiles.
 */
// eslint-disable-next-line sonarjs/redundant-type-aliases -- the old public name, kept on purpose
type UserId = EntityId;

/** A core report args bag plus the entity the report is about. */
type WithEntityId<T> = T & { entityId: EntityId; userId?: undefined };

/**
 * @deprecated Renamed to {@link WithEntityId}, with `userId` renamed to
 * `entityId`; still accepted by every report call.
 */
type WithUserId<T> = T & {
  /** @deprecated Renamed to `entityId`. */
  userId: UserId;
  entityId?: undefined;
};

/**
 * What a report call takes: the args plus the entity, under its name
 * `entityId` or the deprecated `userId`. Exactly one of the two, so a
 * call cannot name two entities and have one of them silently win.
 */
type WithEntity<T> = WithEntityId<T> | WithUserId<T>;

/**
 * Args of the reports whose core form takes a single string, each with
 * the entity as `entityId` (or the deprecated `userId`).
 *
 * name - Onboarding milestone name.
 * campaign - Attribution campaign.
 * language - The entity's in-game language.
 * message - Free-form error text.
 */
type ReportOnboardingMilestoneArgs = WithEntity<{ name: string }>;

type ReportInstallCampaignArgs = WithEntity<{ campaign: string }>;

type ReportGameLanguageArgs = WithEntity<{ language: string }>;

type LogErrorArgs = WithEntity<{ message: string }>;

/**
 * The entity as a report call named it, before it is checked.
 *
 * entityId - The entity, under its name.
 * userId - The entity, under its deprecated name.
 */
interface EntityRef {
  entityId: EntityId | undefined;
  userId: EntityId | undefined;
}

/**
 * Args bag for `withEntity`.
 *
 * fnName - The public function on whose behalf the entity id is checked;
 *   names the error when it is refused.
 * ref - The entity as the call named it.
 * run - Runs while the entity's sink is installed as the runtime's
 *   dispatcher; what it returns is returned.
 */
interface WithEntityArgs<T> {
  fnName: string;
  ref: EntityRef;
  run: (active: ActiveEntity) => T;
}

/**
 * What `withEntity` hands its callback.
 *
 * runtime - The installed runtime.
 * entityIdBytes - The entity id as the 16 wire bytes.
 */
interface ActiveEntity {
  runtime: NodeRuntime;
  entityIdBytes: Uint8Array;
}

/**
 * Args bag for `resolveEntityIdBytes`.
 *
 * fnName - Names the error when the id is missing, doubled or all-zero;
 *   a malformed id is refused by the shared parsers under their own names.
 * ref - The entity as the call named it.
 */
interface ResolveEntityIdBytesArgs {
  fnName: string;
  ref: EntityRef;
}

export type {
  ActiveEntity,
  EntityRef,
  LogErrorArgs,
  ReportGameLanguageArgs,
  ReportInstallCampaignArgs,
  ReportOnboardingMilestoneArgs,
  ResolveEntityIdBytesArgs,
  EntityId,
  UserId,
  WithEntity,
  WithEntityArgs,
  WithEntityId,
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
