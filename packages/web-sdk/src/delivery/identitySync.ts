/**
 * Cross-tab identity: a `resetState` in one page of the site rewrites
 * the identity record every page shares, and the browser tells the
 * other pages through the `storage` event. Each of them hands the
 * recorded pair to the facade, which moves its own session over to it
 * the way the resetting page did, so no page keeps reporting the next
 * user under the install id of the one who logged out. The record is
 * read again when the page is shown or becomes visible: a page in the
 * back/forward cache gets no `storage` event, and a record that landed
 * on the cookie rung fires none anywhere.
 */

import type { AttachIdentitySyncArgs } from './types/identitySync';
import type { ConsentSyncWindowLike } from './types/consentSync';

import { LADDER_KEYS } from '../identity';
import { EVENT_TARGET_METHODS, probeGlobal } from '../probeGlobal';
import { noopDetach } from '../trackers/noopDetach';

function attachIdentitySync({ runtime, onAdopt, win }: AttachIdentitySyncArgs): () => void {
  const target = win ?? probeGlobal<ConsentSyncWindowLike>({ methods: EVENT_TARGET_METHODS });
  if (target === null) return noopDetach;

  const adoptRecorded = (): void => {
    const recorded = runtime.storage.readRecordedIdentitySync();
    if (recorded !== null) onAdopt(recorded);
  };
  const onStorage = (event: { key?: string | null }): void => {
    const key = event.key ?? null;
    if (key !== null && key !== LADDER_KEYS.IDENTITY) return;
    adoptRecorded();
  };
  const onShown = (): void => {
    adoptRecorded();
  };

  target.addEventListener('storage', onStorage);
  target.addEventListener('pageshow', onShown);
  target.document?.addEventListener('visibilitychange', onShown);
  return () => {
    try {
      target.removeEventListener('storage', onStorage);
      target.removeEventListener('pageshow', onShown);
      target.document?.removeEventListener('visibilitychange', onShown);
    } catch {
      /** A window torn down before detach has nothing left to unhook. */
    }
  };
}

export { attachIdentitySync };
