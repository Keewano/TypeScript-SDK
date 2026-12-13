/**
 * Args bag for `batchInstallId`.
 *
 * batch - The persisted batch about to ship; its metadata carries the
 *   entity id the batch was attributed to (all-zero for a batch the
 *   process emits for itself).
 * processInstallId - The install id of the process, sent for a batch
 *   that belongs to no entity.
 */

import type { EncodedBatch } from '@keewano/core';

interface BatchInstallIdArgs {
  batch: EncodedBatch;
  processInstallId: Uint8Array;
}

export type { BatchInstallIdArgs };
