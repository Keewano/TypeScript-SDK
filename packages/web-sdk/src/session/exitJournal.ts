/**
 * Exit journal: the last batches of a page, kept in `localStorage`
 * until a later page of the origin moves them into the queue.
 *
 * A page being left gets one synchronous chance to keep what it holds,
 * its `pagehide`. The queue lives in IndexedDB, whose writes finish
 * after the page may already be gone, so the page's tail (its
 * WINDOW_CLOSE, and whatever the hide-time flush was still writing)
 * could die with it. A `localStorage` write has landed when the
 * handler returns.
 *
 * Order is what makes this safe. The server drops a lower-numbered
 * batch of a session that arrives after a higher one, so:
 *
 *   - the tail takes its numbers from the session counter before the
 *     session is released, and the next page of the session continues
 *     only after seeing that release, so it numbers past the tail;
 *   - a page moves the journal into the queue at boot, before it seeds
 *     its counter or persists anything, one entry at a time in batch
 *     order, so no higher-numbered batch of the session can be queued
 *     ahead of a journaled one;
 *   - entries are written in ascending order and the write stops at the
 *     first one that does not fit: losing the end of a tail is
 *     acceptable, a gap below a written entry is not.
 */

import type { EncodedBatch } from '@keewano/core';

import type {
  IngestExitJournalArgs,
  JournalEntry,
  JournalExitTailArgs,
  PurgeExitJournalArgs,
  ReadJournalEntryArgs,
  RejoinExitJournalArgs,
  WriteJournalArgs,
} from './types/exitJournal';
import type { WebStorageAreaLike } from './types/pageSession';

import { MemoryStorageAdapter, consentGate, dropInMemoryBatches, saveBatch } from '@keewano/core';

import { adoptRecordedConsentSync } from '../delivery/consentSync';
import { readItem, removeItem } from './pageSession';

/**
 * KEY_PREFIX - `localStorage` key prefix of the entries.
 * KEY_REST_PATTERN - The rest of an entry key after the prefix:
 *   `<batchNum>_<session suffix>`.
 * MAX_TOTAL_CHARS - Ceiling on all entries together, keys included; the
 *   journal shares the origin's quota with the host page.
 * MAX_ENTRIES - Ceiling on the number of entries.
 */
const EXIT_JOURNAL = {
  KEY_PREFIX: 'keewano.exit.',
  KEY_REST_PATTERN: /^(\d{1,10})_([0-9a-f]{8})$/,
  MAX_TOTAL_CHARS: 256 * 1024,
  MAX_ENTRIES: 32,
} as const;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

function listJournal(area: WebStorageAreaLike): JournalEntry[] {
  const entries: JournalEntry[] = [];
  for (let index = 0; index < area.length; index += 1) {
    const key = area.key(index) ?? '';
    if (!key.startsWith(EXIT_JOURNAL.KEY_PREFIX)) continue;
    const match = EXIT_JOURNAL.KEY_REST_PATTERN.exec(key.slice(EXIT_JOURNAL.KEY_PREFIX.length));
    if (match === null) continue;
    entries.push({
      key,
      batchNum: Number(match[1]),
      suffix: String(match[2]),
      chars: key.length + (area.getItem(key)?.length ?? 0),
    });
  }
  return entries;
}

/**
 * Seal what the page accumulated since its last persist, in place. No
 * swap: the sending slot may still hold the persist whose batches are
 * journaled next to these.
 */
function sealTail({ runtime, allocBatchNum }: JournalExitTailArgs): EncodedBatch[] {
  const inBatch = runtime.dispatcher.currentInBatch;
  if (inBatch.byteSize() === 0) return [];
  const slices = inBatch.builder.seal({ finalBatchEndTime: Math.floor(Date.now() / 1000) });
  const metadata = {
    userId: inBatch.userId,
    dataSessionId: inBatch.dataSessionId,
    batchVersion: inBatch.batchVersion,
    customEventsVersion: inBatch.customEventsVersion,
  };
  const tail = slices.map((slice) => ({
    codecId: runtime.codec.id,
    metadata,
    batchNum: allocBatchNum(),
    batchStartTime: slice.batchStartTime,
    batchEndTime: slice.batchEndTime,
    payload: slice.payload,
  }));
  inBatch.resetForReuse();
  /** The tail reaches the queue later, and an exit send must not overtake it. */
  runtime.exitSendSafe = false;
  return tail;
}

function writeJournal({ area, runtime, groups }: WriteJournalArgs): void {
  const entries = listJournal(area);
  let chars = entries.reduce((sum, entry) => sum + entry.chars, 0);
  let count = entries.length;
  for (const { suffix, batches } of groups) {
    const ascending = [...batches].sort((a, b) => a.batchNum - b.batchNum);
    for (const batch of ascending) {
      const key = `${EXIT_JOURNAL.KEY_PREFIX}${String(batch.batchNum)}_${suffix}`;
      const value = utf8Decoder.decode(runtime.codec.serializeContainer(batch));
      const replaced = entries.find((entry) => entry.key === key);
      const nextChars = chars - (replaced?.chars ?? 0) + key.length + value.length;
      const nextCount = count + (replaced === undefined ? 1 : 0);
      if (nextChars > EXIT_JOURNAL.MAX_TOTAL_CHARS || nextCount > EXIT_JOURNAL.MAX_ENTRIES) return;
      try {
        area.setItem(key, value);
      } catch {
        return;
      }
      chars = nextChars;
      count = nextCount;
    }
  }
}

/**
 * Journal the page's tail as it is left: the batches of a persist whose
 * writes have not landed, under the suffix they were sealed with, and
 * everything accumulated since, under numbers taken from the session
 * counter. Synchronous and never throws; it runs inside `pagehide`,
 * ahead of the session's release.
 *
 * Consent is re-read from the record first, as the exit flush does.
 * Denied journals nothing and drops what the page holds.
 */
function journalExitTail(args: JournalExitTailArgs): void {
  const { runtime } = args;
  const { session } = runtime;
  const area = session.env.localStorage;
  /** Numbers allocated without the claim could collide with the page that holds it. */
  if (area === null || (session.tracked && !session.claimed)) return;
  try {
    adoptRecordedConsentSync(runtime);
    if (consentGate(runtime.consentState) === 'delete') {
      dropInMemoryBatches({ dispatcher: runtime.dispatcher });
      runtime.lastSealed = [];
      purgeExitJournal({ area });
      return;
    }
    const unconfirmed = runtime.dispatcher.hasPendingPersist ? runtime.lastSealed : [];
    writeJournal({
      area,
      runtime,
      groups: [
        { suffix: runtime.lastSealedSuffix, batches: unconfirmed },
        { suffix: runtime.batchFilenameSuffix, batches: sealTail(args) },
      ],
    });
  } catch {
    /** A throw here would surface in the host page's own `pagehide`. */
  }
}

/** @returns The journaled batch, or `null` when the entry is corrupt. */
function readJournalEntry({ area, entry, codec }: ReadJournalEntryArgs): EncodedBatch | null {
  const text = readItem({ area, key: entry.key }) ?? '';
  try {
    const batch = codec.deserializeContainer(utf8Encoder.encode(text));
    return batch?.batchNum === entry.batchNum ? batch : null;
  } catch {
    return null;
  }
}

/**
 * Move the journal into the queue: entries in (session, batch number)
 * order, each deleted only after its own write landed. A failed write
 * stops the walk and keeps the rest for a later page. Never throws.
 *
 * @returns The number of entries queued.
 */
async function ingestExitJournal(args: IngestExitJournalArgs): Promise<number> {
  const { area, storage, codec, dir } = args;
  if (area === null) return 0;
  let entries: JournalEntry[];
  try {
    entries = listJournal(area);
  } catch {
    return 0;
  }
  if (consentGate(args.consentState) === 'delete') {
    for (const entry of entries) removeItem({ area, key: entry.key });
    return 0;
  }
  /** Moved into a queue that dies with the page, the entries would be lost a second time. */
  if (storage instanceof MemoryStorageAdapter) return 0;
  entries.sort((a, b) => a.suffix.localeCompare(b.suffix) || a.batchNum - b.batchNum);
  let ingested = 0;
  for (const entry of entries) {
    const batch = readJournalEntry({ area, entry, codec });
    if (batch !== null) {
      try {
        /** The same file name the leaving page's own write uses, so a landed copy is overwritten. */
        await saveBatch({ storage, dir, codec, batch, filenameSuffix: entry.suffix });
      } catch {
        return ingested;
      }
      ingested += 1;
    }
    removeItem({ area, key: entry.key });
  }
  return ingested;
}

/**
 * Ingest on a return from the back/forward cache: the page journaled
 * its own tail on the way out and lives on to ship it. The window is
 * marked as a pending persist so a ship pass meanwhile cannot report
 * the queue drained; a `pagehide` inside it journals `lastSealed` again,
 * a duplicate the server drops.
 */
async function rejoinExitJournal({ runtime, dir }: RejoinExitJournalArgs): Promise<void> {
  runtime.exitSendSafe = false;
  runtime.dispatcher.notePersistStart();
  try {
    await ingestExitJournal({
      area: runtime.session.env.localStorage,
      storage: runtime.queueStorage,
      codec: runtime.codec,
      consentState: runtime.consentState,
      dir,
    });
  } finally {
    runtime.dispatcher.notePersistEnd();
  }
  if (consentGate(runtime.consentState) === 'send') runtime.dispatcher.signalSend();
}

/** Delete every journal entry; for a refusal or a withdrawal. Never throws. */
function purgeExitJournal({ area }: PurgeExitJournalArgs): void {
  if (area === null) return;
  let entries: JournalEntry[];
  try {
    entries = listJournal(area);
  } catch {
    return;
  }
  for (const entry of entries) removeItem({ area, key: entry.key });
}

/** The session suffixes with batches still in the journal, one per entry. */
function journaledSuffixes(area: WebStorageAreaLike): string[] {
  return listJournal(area).map((entry) => entry.suffix);
}

export {
  EXIT_JOURNAL,
  ingestExitJournal,
  journalExitTail,
  journaledSuffixes,
  purgeExitJournal,
  rejoinExitJournal,
};
