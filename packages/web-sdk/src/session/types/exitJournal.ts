/**
 * Contracts for the exit journal: the batches a leaving page keeps in
 * `localStorage` until a later page moves them into the queue.
 */

import type { ConsentState, EncodedBatch, JsonCodec, StorageAdapter } from '@keewano/core';

import type { WebStorageAreaLike } from './pageSession';
import type { WebSdkRuntime } from '../../types/runtime';

/**
 * One journal entry as its key describes it.
 *
 * key - The `localStorage` key.
 * batchNum - Batch number of the journaled batch.
 * suffix - Filename suffix of the session the batch belongs to.
 * chars - Characters the entry occupies, key and value together.
 */
interface JournalEntry {
  key: string;
  batchNum: number;
  suffix: string;
  chars: number;
}

/**
 * Arguments of `journalExitTail`.
 *
 * runtime - The session of the page being left.
 * allocBatchNum - The session's batch-number allocator; the tail takes
 *   its numbers from it.
 */
interface JournalExitTailArgs {
  runtime: WebSdkRuntime;
  allocBatchNum: () => number;
}

/**
 * One group of batches to journal under one filename suffix.
 *
 * suffix - The filename suffix the batches were sealed under.
 * batches - The batches, in any order.
 */
interface JournalGroup {
  suffix: string;
  batches: readonly EncodedBatch[];
}

/**
 * Arguments of `writeJournal`.
 *
 * area - The origin's `localStorage`.
 * runtime - The session whose codec the entries use.
 * groups - The batches to journal, grouped by filename suffix.
 */
interface WriteJournalArgs {
  area: WebStorageAreaLike;
  runtime: WebSdkRuntime;
  groups: readonly JournalGroup[];
}

/**
 * Arguments of `readJournalEntry`.
 *
 * area - The origin's `localStorage`.
 * entry - The entry to read.
 * codec - Codec that parses the stored container; the JSON codec, as an
 *   entry is stored as text.
 */
interface ReadJournalEntryArgs {
  area: WebStorageAreaLike;
  entry: JournalEntry;
  codec: JsonCodec;
}

/**
 * Arguments of `ingestExitJournal`.
 *
 * area - The origin's `localStorage`; `null` when unavailable.
 * storage - The queue the entries move into.
 * codec - Codec of the queue files and the journal entries.
 * consentState - Consent of the ingesting page: Denied deletes the
 *   entries instead of queueing them.
 * dir - Queue directory.
 */
interface IngestExitJournalArgs {
  area: WebStorageAreaLike | null;
  storage: StorageAdapter;
  codec: JsonCodec;
  consentState: ConsentState;
  dir: string;
}

/**
 * Arguments of `rejoinExitJournal`.
 *
 * runtime - The session of a page just restored from the back/forward
 *   cache.
 * dir - Queue directory.
 */
interface RejoinExitJournalArgs {
  runtime: WebSdkRuntime;
  dir: string;
}

/**
 * Arguments of `purgeExitJournal`.
 *
 * area - The origin's `localStorage`; `null` when unavailable.
 */
interface PurgeExitJournalArgs {
  area: WebStorageAreaLike | null;
}

export type {
  IngestExitJournalArgs,
  JournalEntry,
  JournalExitTailArgs,
  JournalGroup,
  PurgeExitJournalArgs,
  ReadJournalEntryArgs,
  RejoinExitJournalArgs,
  WriteJournalArgs,
};
