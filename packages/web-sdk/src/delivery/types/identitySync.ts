import type { UserIdentifiers } from '@keewano/core';

import type { ConsentSyncWindowLike } from './consentSync';
import type { WebSdkRuntime } from '../../types/runtime';

/**
 * Args bag for `attachIdentitySync`.
 *
 * runtime - The page's runtime; its identity adapter reads the record
 *   the other page wrote.
 * onAdopt - Called with the recorded pair whenever another page of the
 *   site rewrote it; the facade decides whether it differs from the
 *   running identity and switches over.
 * win - Window override for tests; defaults to the global one.
 */
interface AttachIdentitySyncArgs {
  runtime: WebSdkRuntime;
  onAdopt: (identifiers: UserIdentifiers) => void;
  win?: ConsentSyncWindowLike;
}

export type { AttachIdentitySyncArgs };
