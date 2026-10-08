import type { StorageAdapter } from '../../storage';

import type { ConsentState } from '../consentState';

/**
 * Args bag for `loadOrInitConsentState`.
 *
 * storage - Storage adapter backing the consent file.
 * requireUserConsent - Project setting. When `true`, a fresh
 *   install starts in `Pending` (the send loop keeps batches on
 *   disk until the user explicitly grants or denies). When `false`,
 *   it starts in `NotRequired` (no consent prompt needed, intended
 *   for jurisdictions where consent is not legally required).
 *   Re-applied on every launch while the user has not decided; a
 *   recorded `Granted` or `Denied` is never changed.
 * readRecordedSync - Optional synchronous read of the recorded state
 *   (`null` when there is none), for a storage that can answer
 *   without awaiting. Used for the re-read just before a derived
 *   state is written, so that re-read and the start of the write run
 *   in one synchronous step. Without it the re-read awaits `storage`.
 */
interface LoadOrInitConsentStateArgs {
  storage: StorageAdapter;
  requireUserConsent: boolean;
  readRecordedSync?: () => ConsentState | null;
}

/**
 * Args bag for `setConsent`.
 *
 * storage - Storage adapter backing the consent file.
 * current - The current in-memory consent state. Pass the latest
 *   value the orchestration layer holds; the decision applies to it
 *   only when no record exists on disk.
 * granted - User decision: `true` -> `Granted` (a `NotRequired` is
 *   kept), `false` -> `Denied`.
 */
interface SetConsentArgs {
  storage: StorageAdapter;
  current: ConsentState;
  granted: boolean;
}

export type { LoadOrInitConsentStateArgs, SetConsentArgs };
