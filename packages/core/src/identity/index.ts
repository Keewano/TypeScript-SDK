/**
 * On-disk identity primitives:
 *
 * - `loadOrInitIdentifiers` / `persistIdentifiers` - the persistent
 *   `installId` + `userId` record, generated on first launch and
 *   kept across app restarts.
 * - `isAllZeroUuid` - shared all-zero UUID predicate (the `userId`
 *   "not set" sentinel / `installId` corruption signal).
 * - `isPreSdkRegistered` / `markPreSdkRegistered` / `clearPreSdkMarker` -
 *   one-shot marker indicating that the pre-SDK registration date event
 *   has already been reported for this user.
 * - `loadRetiredInstallIds` / `retireInstallId` / `sweepRetiredInstallIds`
 *   / `installIdForFile` - the install ids a reset retired, so the batch
 *   files sealed under them still ship under them.
 *
 * Public-API surface (`Keewano.setUserId`, `Keewano.getInstallId`,
 * `Keewano.reportUserRegisteredBeforeSDKIntegration`) lives in the
 * platform packages (`@keewano/react-native-sdk` and
 * `@keewano/react-native-expo-sdk`); this core module only handles
 * disk-level identity state.
 */

export type {
  LoadOrInitIdentifiersArgs,
  PersistIdentifiersArgs,
  UserIdentifiers,
} from './types/identifiers';
export type { PreSdkMarkerArgs } from './types/preSdkMarker';
export type {
  InstallIdForFileArgs,
  LoadRetiredInstallIdsArgs,
  RetireInstallIdArgs,
  RetiredInstallIds,
  SweepRetiredInstallIdsArgs,
} from './types/retiredInstallIds';
export type { PersistTestUserNameArgs, TestUserStorageArgs } from './types/testUser';

export {
  IDS_FILE_SIZE,
  IDS_FILENAME,
  PRE_SDK_REG_FILENAME,
  RETIRED_IDS_FILENAME,
  TEST_USER_FILENAME,
  TEST_USER_MAX_LENGTH,
} from './helpers/constants';
export {
  createFreshIdentifiers,
  isAllZeroUuid,
  loadOrInitIdentifiers,
  persistIdentifiers,
} from './identifiers';
export { clearPreSdkMarker, isPreSdkRegistered, markPreSdkRegistered } from './preSdkMarker';
export {
  decodeRetiredInstallIds,
  fileSuffix,
  installIdForFile,
  loadRetiredInstallIds,
  retireInstallId,
  sweepRetiredInstallIds,
} from './retiredInstallIds';
export { clearTestUserName, loadTestUserName, persistTestUserName } from './testUser';
