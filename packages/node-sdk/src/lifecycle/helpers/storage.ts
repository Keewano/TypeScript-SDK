/**
 * Where batches wait for the send loop. A host whose disk outlives the
 * process names a directory or brings an adapter; one whose disk does
 * not (`persistent: false`) gets the in-memory adapter and nothing
 * else, because a directory it cannot keep would only cost writes.
 */

import type { StorageAdapter } from '@keewano/core';

import type { NodeKeewanoConfig } from '../../types/config';

import { MemoryStorageAdapter } from '@keewano/core';

import { NodeStorageAdapter } from '../../storage';

function resolveStorage(config: NodeKeewanoConfig): StorageAdapter {
  if (config.persistent === false) {
    if (config.dataDir !== undefined || config.storage !== undefined) {
      throw new Error('Keewano.init: persistent: false takes no dataDir or storage');
    }
    return new MemoryStorageAdapter();
  }
  /**
   * The type union already rules this out; the check is for a
   * JavaScript host, which would otherwise reach the adapter's own
   * throw with nothing naming the config field that is missing.
   */
  if (config.storage === undefined && config.dataDir === undefined) {
    throw new Error('Keewano.init: pass dataDir or storage');
  }
  return config.storage ?? new NodeStorageAdapter({ dataDir: config.dataDir as string });
}

export { resolveStorage };
