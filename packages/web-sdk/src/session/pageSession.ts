/**
 * Page session: the DataSessionId and batch counter a tab keeps across
 * the pages of one visit to the site. A session ends when the visitor
 * leaves or closes the site; there is no idle timeout.
 *
 * Two records carry it:
 *
 *   - `keewano.session` in `sessionStorage`: the tab's session id, its
 *     next batch number and its last reported connectivity state. The
 *     browser copies it into a duplicated tab and restores it with a
 *     reopened one, so it alone cannot tell who may continue.
 *   - `keewano.owner.<suffix>` in `localStorage`: who holds the session.
 *     A page claims it at boot (`h:<token>:<beatMs>`) and releases it on
 *     `pagehide` (`r:<next>:<leftAtMs>`).
 *
 * A page continues the tab's session only when it was reached from the
 * site itself (a same-origin referrer, a reload, or a back/forward
 * entry), the previous page released the session less than
 * `SESSION_TIMING.HANDOFF_MS` ago, and its own claim wins. A duplicated
 * tab finds the session still held by the page it was copied from, and a
 * tab restored longer than the handoff window after closing finds its
 * release too old: both start a new session, which keeps two live pages
 * out of one batch-number space and a closed visit from being resumed.
 *
 * A claim is never taken over from another holder. A page that died
 * without `pagehide` costs the next page a new session; taking over a
 * live one would make two pages number the same batches. For the same
 * reason a page back from the back/forward cache whose session another
 * tab now holds moves to a new session of its own.
 *
 * Every claim runs under a short exclusive Web Lock held for the claim
 * alone, so two pages claiming at once take turns instead of both
 * winning. Without Web Locks the claim runs unlocked, and two claims in
 * the same instant can both succeed.
 */

import type {
  AttachPageSessionArgs,
  AttachSessionReturnArgs,
  ClaimSessionArgs,
  ForkPageSessionArgs,
  OwnerRecord,
  PageSession,
  PageTransitionEventLike,
  PutSessionRecordArgs,
  ReleaseSessionArgs,
  ResolvePageSessionArgs,
  SessionEnv,
  SessionGlobalsLike,
  SessionIdentity,
  SessionLockManagerLike,
  SessionRecord,
  SessionWindowLike,
  StorageKeyArgs,
  StorageWriteArgs,
  UnderClaimLockArgs,
  UnderRetiredLockArgs,
  WebStorageAreaLike,
  WriteSessionLinkArgs,
  WriteSessionRecordArgs,
} from './types/pageSession';
import type { WebSdkRuntime } from '../types/runtime';

import { isAllZeroUuid, newUuid, uuidToBytes } from '@keewano/core';

import { EVENT_TARGET_METHODS, probeGlobal } from '../probeGlobal';
import { noopDetach } from '../trackers/noopDetach';

/**
 * RECORD - `sessionStorage` key of the tab's session record.
 * OWNER_PREFIX - `localStorage` key prefix of the owner records.
 */
const SESSION_KEYS = {
  RECORD: 'keewano.session',
  OWNER_PREFIX: 'keewano.owner.',
} as const;

/** One name per origin: every page's claims take turns under it. */
const CLAIM_LOCK_NAME = 'keewano.claim';

/** The origin's lock around the retired-ids record, a read-modify-write every page may run. */
const RETIRED_LOCK_NAME = 'keewano.retired';

/**
 * HANDOFF_MS - Longest gap between one page's release and the next
 *   page's boot for the session to continue. Time spent on a page does
 *   not count; this is what ends a session on a browser restart or a
 *   reopened tab.
 * HEARTBEAT_MS - How often a live page re-stamps its claim.
 * OWNER_TTL_MS - Age past which an owner record is swept.
 * RETRY_MS - Pause before a page back from the back/forward cache looks
 *   again at a claim of the page its tab just left, whose release may
 *   not have reached this page yet.
 * RETRIES - How many times it looks again before it gives up on the
 *   session.
 * RETURN_LIMIT_MS - Longest such a page waits for one grant of the claim
 *   lock before it gives up on the session; with RETRIES it bounds how
 *   long its persists wait.
 */
const SESSION_TIMING = {
  HANDOFF_MS: 2 * 60 * 1000,
  HEARTBEAT_MS: 60 * 60 * 1000,
  OWNER_TTL_MS: 24 * 60 * 60 * 1000,
  RETRY_MS: 100,
  RETRIES: 10,
  RETURN_LIMIT_MS: 5000,
} as const;

/**
 * UUID - Session id as stored: lowercase UUID "D" form.
 * HELD - Owner record of a live page.
 * RELEASED - Owner record left by the last page of the session.
 */
const RECORD_PATTERNS = {
  UUID: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  HELD: /^h:([0-9a-f]{8}):(\d{1,15})$/,
  RELEASED: /^r:(\d{1,15}):(\d{1,15})$/,
} as const;

function readItem({ area, key }: StorageKeyArgs): string | null {
  try {
    return area.getItem(key);
  } catch {
    return null;
  }
}

function writeItem({ area, key, value }: StorageWriteArgs): boolean {
  try {
    area.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function removeItem({ area, key }: StorageKeyArgs): void {
  try {
    area.removeItem(key);
  } catch {
    /** A record left behind is swept or outvoted later. */
  }
}

function safeRead<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

function probeStorage(name: 'sessionStorage' | 'localStorage'): WebStorageAreaLike | null {
  return probeGlobal<WebStorageAreaLike>({
    path: [name],
    methods: ['getItem', 'setItem', 'removeItem', 'key'],
    /** A store the page may not touch can throw on first use rather than on lookup. */
    accept: (area) => {
      area.getItem(SESSION_KEYS.RECORD);
      return true;
    },
  });
}

/** Probe the page surfaces the session reads; never throws. */
function createSessionEnv(): SessionEnv {
  const page = globalThis as unknown as SessionGlobalsLike;
  const origin = safeRead(() => page.location?.origin);
  const referrer = safeRead(() => page.document?.referrer);
  const navigationType = safeRead(
    () => page.performance?.getEntriesByType?.('navigation')[0]?.type,
  );
  return {
    sessionStorage: probeStorage('sessionStorage'),
    localStorage: probeStorage('localStorage'),
    origin: typeof origin === 'string' && origin !== 'null' ? origin : null,
    referrer: typeof referrer === 'string' ? referrer : '',
    navigationType: typeof navigationType === 'string' ? navigationType : null,
    topLevel: safeRead(() => page.self === page.top) === true,
    win: probeGlobal<SessionWindowLike>({ methods: EVENT_TARGET_METHODS }),
    locks: probeGlobal<SessionLockManagerLike>({
      path: ['navigator', 'locks'],
      methods: ['request'],
    }),
    now: () => Date.now(),
  };
}

function isBatchCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function parseSessionRecord(raw: string | null): SessionRecord | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (value === null || typeof value !== 'object') return null;
  const { id, next, link, holder } = value as {
    id?: unknown;
    next?: unknown;
    link?: unknown;
    holder?: unknown;
  };
  if (typeof id !== 'string' || !RECORD_PATTERNS.UUID.test(id)) return null;
  if (isAllZeroUuid(uuidToBytes(id))) return null;
  if (next !== undefined && !isBatchCount(next)) return null;
  const record: SessionRecord = { id };
  if (next !== undefined) record.next = next;
  if (link === 'online' || link === 'offline') record.link = link;
  /** A holder no page has only makes a returning page stop waiting sooner. */
  if (typeof holder === 'string') record.holder = holder;
  return record;
}

/**
 * Run `run` under the origin's lock on the retired-ids record, or at
 * once where the browser has no Web Locks: two pages that read, change
 * and write the record back would otherwise drop each other's entries.
 */
async function underRetiredLock<T>({ env, run }: UnderRetiredLockArgs<T>): Promise<T> {
  const locks = env.locks;
  if (locks === null) return run();
  const outcome: { ran?: boolean; value?: T } = {};
  try {
    await locks.request(RETIRED_LOCK_NAME, { mode: 'exclusive' }, async () => {
      outcome.ran = true;
      outcome.value = await run();
    });
  } catch (err: unknown) {
    if (outcome.ran === true) throw err;
  }
  return outcome.ran === true ? (outcome.value as T) : run();
}

function parseOwnerRecord(raw: string | null): OwnerRecord | null {
  if (raw === null) return null;
  const held = RECORD_PATTERNS.HELD.exec(raw);
  if (held !== null) return { held: true, token: String(held[1]), beatMs: Number(held[2]) };
  const released = RECORD_PATTERNS.RELEASED.exec(raw);
  if (released !== null) {
    return { held: false, next: Number(released[1]), leftAtMs: Number(released[2]) };
  }
  return null;
}

function ownerStampMs(owner: OwnerRecord): number {
  return owner.held ? owner.beatMs : owner.leftAtMs;
}

function ownerKey(suffix: string): string {
  return `${SESSION_KEYS.OWNER_PREFIX}${suffix}`;
}

/**
 * Drop owner records that no live page can still need: unparseable, or
 * stamped longer ago than `SESSION_TIMING.OWNER_TTL_MS`. A live page
 * re-stamps its claim every `SESSION_TIMING.HEARTBEAT_MS`, far inside
 * that age.
 */
function sweepOwnerRecords(env: SessionEnv): void {
  const area = env.localStorage;
  if (area === null) return;
  const stale: string[] = [];
  try {
    for (let index = 0; index < area.length; index += 1) {
      const key = area.key(index);
      if (key === null || !key.startsWith(SESSION_KEYS.OWNER_PREFIX)) continue;
      const owner = parseOwnerRecord(area.getItem(key));
      if (owner === null || env.now() - ownerStampMs(owner) > SESSION_TIMING.OWNER_TTL_MS) {
        stale.push(key);
      }
    }
  } catch {
    return;
  }
  /** Removed after the walk: removing during it shifts the indices still to be read. */
  for (const key of stale) removeItem({ area, key });
}

/**
 * The suffixes of the sessions a page of the site still holds. A page
 * that left has released its record and whatever it sealed is in the
 * queue or the exit journal, so only held records count.
 */
function ownerSuffixes(env: SessionEnv): string[] {
  const area = env.localStorage;
  if (area === null) return [];
  const held: string[] = [];
  try {
    for (let index = 0; index < area.length; index += 1) {
      const key = area.key(index);
      if (key === null || !key.startsWith(SESSION_KEYS.OWNER_PREFIX)) continue;
      const owner = parseOwnerRecord(area.getItem(key));
      if (owner?.held === true) held.push(key.slice(SESSION_KEYS.OWNER_PREFIX.length));
    }
  } catch {
    return held;
  }
  return held;
}

/**
 * Run `claim` under the origin's claim lock, or at once where the
 * browser has no Web Locks. A request the browser refuses falls back to
 * the unlocked claim rather than leaving the page unclaimed.
 */
async function underClaimLock<T>({ env, claim }: UnderClaimLockArgs<T>): Promise<T> {
  const locks = env.locks;
  if (locks === null) return claim();
  const outcome: { ran?: boolean; value?: T } = {};
  try {
    await locks.request(CLAIM_LOCK_NAME, { mode: 'exclusive' }, () => {
      outcome.ran = true;
      outcome.value = claim();
    });
  } catch (err: unknown) {
    if (outcome.ran === true) throw err;
  }
  return outcome.ran === true ? (outcome.value as T) : claim();
}

/**
 * Take the owner record of a session for this page.
 *
 * @returns The `next` the released record carried (0 when there was
 *   none), or `null` when another page holds the session or the claim
 *   could not be written.
 */
function claimSession({ env, suffix, token }: ClaimSessionArgs): number | null {
  const area = env.localStorage;
  if (area === null) return null;
  const key = ownerKey(suffix);
  const prior = parseOwnerRecord(readItem({ area, key }));
  if (prior?.held === true && prior.token !== token) return null;
  if (!writeItem({ area, key, value: `h:${token}:${String(env.now())}` })) return null;
  /** Two pages claiming at once both pass the check above; the later write wins. */
  const stored = parseOwnerRecord(readItem({ area, key }));
  if (stored?.held !== true || stored.token !== token) return null;
  return prior?.held === false ? prior.next : 0;
}

function readSessionRecord(session: PageSession): SessionRecord | null {
  const area = session.env.sessionStorage;
  if (area === null) return null;
  return parseSessionRecord(readItem({ area, key: SESSION_KEYS.RECORD }));
}

function putSessionRecord({ session, record }: PutSessionRecordArgs): void {
  const area = session.env.sessionStorage;
  if (area === null) return;
  writeItem({ area, key: SESSION_KEYS.RECORD, value: JSON.stringify(record) });
}

/** The tab record's `next` when the record is this session's; `null` otherwise. */
function readSessionNext(session: PageSession): number | null {
  const record = readSessionRecord(session);
  return record?.id === session.idString ? (record.next ?? null) : null;
}

/** Make the tab record describe this session, whatever it held before. */
function writeSessionRecord({ session, next }: WriteSessionRecordArgs): void {
  if (!session.tracked) return;
  const record: SessionRecord = { id: session.idString, next, holder: session.token };
  if (session.link !== null) record.link = session.link;
  putSessionRecord({ session, record });
}

/**
 * Write the counter through to the tab record, but only while the record
 * is this session's: a page restored from the back/forward cache must
 * not overwrite a newer session's record by merely allocating.
 */
function writeSessionNext({ session, next }: WriteSessionRecordArgs): void {
  const record = readSessionRecord(session);
  if (record?.id !== session.idString) return;
  putSessionRecord({ session, record: { ...record, next } });
}

/** Record the connectivity state just reported, under the same rule as the counter. */
function writeSessionLink({ session, link }: WriteSessionLinkArgs): void {
  session.link = link;
  const record = readSessionRecord(session);
  if (record?.id !== session.idString) return;
  putSessionRecord({ session, record: { ...record, link } });
}

/** Leave the session for the next page: a released record carrying the counter. */
function releaseSession({ session, next }: ReleaseSessionArgs): void {
  session.claimed = false;
  session.left = true;
  const area = session.env.localStorage;
  if (area === null) return;
  const key = ownerKey(session.suffix);
  const owner = parseOwnerRecord(readItem({ area, key }));
  if (owner?.held !== true || owner.token !== session.token) return;
  writeItem({ area, key, value: `r:${String(next)}:${String(session.env.now())}` });
}

/** Give the session up without a successor: no page may continue it. */
function abandonSession(session: PageSession): void {
  session.claimed = false;
  session.left = true;
  const area = session.env.localStorage;
  if (area === null) return;
  const key = ownerKey(session.suffix);
  const owner = parseOwnerRecord(readItem({ area, key }));
  if (owner?.held !== true || owner.token !== session.token) return;
  removeItem({ area, key });
}

/** Lowest number the session may still allocate, before a runtime holds the counter. */
function sessionFloor(session: PageSession): number {
  return Math.max(session.claimNext, readSessionNext(session) ?? 0);
}

/**
 * Release the claim if the page goes away while init is still awaiting.
 * A new session is abandoned rather than released: its start burst has
 * not run yet, and a page continuing it would report a session that
 * never started.
 */
function armEarlyRelease(session: PageSession): void {
  const win = session.env.win;
  if (win === null) return;
  const onPageHide = (): void => {
    if (session.continuing) {
      releaseSession({ session, next: sessionFloor(session) });
    } else {
      abandonSession(session);
    }
  };
  const onPageShow = (): void => {
    session.left = false;
  };
  win.addEventListener('pagehide', onPageHide);
  win.addEventListener('pageshow', onPageShow);
  session.earlyReleaseDetach = () => {
    try {
      win.removeEventListener('pagehide', onPageHide);
      win.removeEventListener('pageshow', onPageShow);
    } catch {
      /** Best-effort cleanup. */
    }
  };
}

/** A new session, this page's token for it, and nothing carried over. */
function newSessionIdentity(): SessionIdentity {
  const idString = newUuid();
  return {
    id: uuidToBytes(idString),
    idString,
    suffix: idString.slice(0, 8),
    token: newUuid().slice(0, 8),
    continuing: false,
    claimNext: 0,
    link: null,
  };
}

/**
 * Decide the session this page reports under, and claim it. Runs once
 * per init, synchronously, after the boot's storage reads.
 */
function resolvePageSession({ env }: ResolvePageSessionArgs): PageSession {
  const session: PageSession = {
    env,
    ...newSessionIdentity(),
    tracked: false,
    claimed: false,
    reclaiming: null,
    returning: null,
    left: false,
    earlyReleaseDetach: noopDetach,
  };
  /**
   * A frame shares the tab's `sessionStorage` with its parent page, and
   * without both stores nothing can be carried or claimed: every load is
   * then its own session, and nothing is written.
   */
  if (env.sessionStorage === null || env.localStorage === null || !env.topLevel) {
    return session;
  }
  session.tracked = true;
  sweepOwnerRecords(env);
  const stored = parseSessionRecord(
    readItem({ area: env.sessionStorage, key: SESSION_KEYS.RECORD }),
  );
  if (stored !== null && reachedFromSite(env)) {
    const suffix = stored.id.slice(0, 8);
    const owner = parseOwnerRecord(readItem({ area: env.localStorage, key: ownerKey(suffix) }));
    const handedOff =
      owner?.held === false && env.now() - owner.leftAtMs <= SESSION_TIMING.HANDOFF_MS;
    const markerNext = handedOff ? claimSession({ env, suffix, token: session.token }) : null;
    if (markerNext !== null) {
      session.id = uuidToBytes(stored.id);
      session.idString = stored.id;
      session.suffix = suffix;
      session.continuing = true;
      session.claimed = true;
      session.claimNext = Math.max(stored.next ?? 0, markerNext);
      session.link = stored.link ?? null;
    }
  }
  if (!session.continuing) {
    session.claimed = claimSession({ env, suffix: session.suffix, token: session.token }) !== null;
  }
  if (session.claimed) {
    writeSessionRecord({ session, next: session.claimNext });
    armEarlyRelease(session);
  }
  return session;
}

/**
 * `resolvePageSession` under the claim lock. Reports made meanwhile wait
 * in the pre-init queue. A page that left while the lock was awaited
 * gives the session up at once: the release armed at the claim would
 * never see that `pagehide`.
 */
async function claimPageSession({ env }: ResolvePageSessionArgs): Promise<PageSession> {
  const state = { left: false };
  const onPageHide = (): void => {
    state.left = true;
  };
  const onPageShow = (): void => {
    state.left = false;
  };
  env.win?.addEventListener('pagehide', onPageHide);
  env.win?.addEventListener('pageshow', onPageShow);
  const session = await underClaimLock({ env, claim: () => resolvePageSession({ env }) });
  try {
    env.win?.removeEventListener('pagehide', onPageHide);
    env.win?.removeEventListener('pageshow', onPageShow);
  } catch {
    /** Best-effort cleanup. */
  }
  if (state.left) abortPageSession(session);
  return session;
}

/**
 * `true` when the navigation that loaded this page came from the site
 * itself. A reload or a back/forward entry revisits a page of the tab's
 * history, whose referrer still names wherever that page was first
 * entered from, so only the handoff window can judge those.
 */
function reachedFromSite(env: SessionEnv): boolean {
  if (env.navigationType === 'reload' || env.navigationType === 'back_forward') return true;
  if (env.origin === null || env.referrer === '') return false;
  return safeRead(() => new URL(env.referrer).origin) === env.origin;
}

/**
 * Claim the session again after this page lost it (a back/forward cache
 * restore, or a claim that failed), and continue the counter from
 * everything the session's other pages allocated meanwhile.
 *
 * @returns `true` when this page holds the session again.
 */
function reclaimSession(runtime: WebSdkRuntime): boolean {
  const { session } = runtime;
  if (!session.tracked) return false;
  const markerNext = claimSession({
    env: session.env,
    suffix: session.suffix,
    token: session.token,
  });
  if (markerNext === null) return false;
  session.claimed = true;
  runtime.nextBatchNum = Math.max(runtime.nextBatchNum, markerNext, readSessionNext(session) ?? 0);
  writeSessionRecord({ session, next: runtime.nextBatchNum });
  return true;
}

/**
 * `reclaimSession` under the claim lock, one request at a time. Where
 * the browser has Web Locks the claim lands after this returns, so it
 * is skipped if the page left or claimed meanwhile.
 *
 * @returns `true` when this page holds the session again.
 */
function requestReclaim(runtime: WebSdkRuntime): Promise<boolean> {
  const { session } = runtime;
  if (session.reclaiming !== null) return session.reclaiming;
  let ran = false;
  const request = underClaimLock({
    env: session.env,
    claim: () => {
      ran = true;
      session.reclaiming = null;
      return !session.left && !session.claimed && reclaimSession(runtime);
    },
  });
  /** Without Web Locks the claim has already run. */
  if (!ran) session.reclaiming = request;
  return request;
}

/** Re-stamp this page's claim; another holder or a release is left alone. */
function restampClaim(session: PageSession): boolean {
  const area = session.env.localStorage;
  if (area === null) return false;
  const key = ownerKey(session.suffix);
  const owner = parseOwnerRecord(readItem({ area, key }));
  if (owner !== null && (!owner.held || owner.token !== session.token)) return false;
  return writeItem({ area, key, value: `h:${session.token}:${String(session.env.now())}` });
}

/** Undo a claim made by an init that then failed. */
function abortPageSession(session: PageSession): void {
  session.earlyReleaseDetach();
  if (!session.claimed) return;
  if (session.continuing) {
    releaseSession({ session, next: sessionFloor(session) });
  } else {
    abandonSession(session);
  }
}

/**
 * Keep the booted session's claim for the life of the page: release it
 * on `pagehide` and re-stamp it so another tab's sweep never frees it;
 * `attachSessionReturn` claims it again when the page comes back from
 * the back/forward cache. The re-stamp runs hourly and on a return to the page once
 * the last one is that old, so a tab costs other tabs about one
 * `storage` event an hour. Replaces the release armed at the claim.
 *
 * `onLeave` runs on every `pagehide` just before the release, so what it
 * allocates is covered by the released counter; `onReturn` runs on a
 * return from the back/forward cache once the re-claim is requested,
 * without waiting for the claim lock. Both also run for a page that
 * keeps no session across pages.
 *
 * @returns Detach; it releases nothing, shutdown does that after its
 *   final flush.
 */
function attachPageSession({ runtime, onLeave, onReturn }: AttachPageSessionArgs): () => void {
  const { session } = runtime;
  session.earlyReleaseDetach();
  session.earlyReleaseDetach = noopDetach;
  const win = session.env.win;
  if (win === null) return noopDetach;
  let lastBeatMs = session.env.now();
  const beat = (): void => {
    if (!session.claimed) return;
    const now = session.env.now();
    if (now - lastBeatMs < SESSION_TIMING.HEARTBEAT_MS) return;
    if (restampClaim(session)) lastBeatMs = now;
  };
  const onPageHide = (): void => {
    onLeave?.();
    releaseSession({ session, next: runtime.nextBatchNum });
  };
  const onPageShow = (event: PageTransitionEventLike): void => {
    session.left = false;
    beat();
    if (event.persisted === true) onReturn?.();
  };
  const onVisibilityChange = (): void => {
    if (win.document?.visibilityState === 'visible') beat();
  };
  const timer = session.tracked ? setInterval(beat, SESSION_TIMING.HEARTBEAT_MS) : undefined;
  win.addEventListener('pagehide', onPageHide);
  win.addEventListener('pageshow', onPageShow);
  win.document?.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    clearInterval(timer);
    try {
      win.removeEventListener('pagehide', onPageHide);
      win.removeEventListener('pageshow', onPageShow);
      win.document?.removeEventListener('visibilitychange', onVisibilityChange);
    } catch {
      /** Best-effort cleanup. */
    }
  };
}

/** Token of another page that holds this page's session; `null` when none does. */
function otherHolder(session: PageSession): string | null {
  const area = session.env.localStorage;
  if (area === null) return null;
  const owner = parseOwnerRecord(readItem({ area, key: ownerKey(session.suffix) }));
  return owner?.held === true && owner.token !== session.token ? owner.token : null;
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Move the page to a new session of its own, claimed and written to the
 * tab record as boot does for one, and switch the runtime and the
 * dispatcher over to it. Batches already sealed keep their session.
 * The counter restarts until the caller seeds it. No lock: no other
 * page knows the new id. A caller that had to record the new session
 * before it exists passes the identity it prepared.
 */
function forkPageSession({ runtime, identity = newSessionIdentity() }: ForkPageSessionArgs): void {
  const { session, dispatcher } = runtime;
  Object.assign(session, identity);
  session.claimed =
    claimSession({ env: session.env, suffix: session.suffix, token: session.token }) !== null;
  runtime.dataSessionId = session.id;
  runtime.batchFilenameSuffix = session.suffix;
  runtime.nextBatchNum = 0;
  dispatcher.setDataSessionId(session.id);
  if (session.claimed) writeSessionRecord({ session, next: 0 });
}

/**
 * Decide which session a page back from the back/forward cache without
 * its claim reports under. It claims its session again unless another
 * page holds it. The page this tab just left can still show as the
 * holder for a moment after its release, so that holder is looked at
 * again a bounded number of times; any other holder is a copy of this
 * tab that continues the session. Giving up forks the page to a new
 * session, at once, inside the `pageshow` task, when another tab holds
 * it. A re-claim that fails while nobody holds the session keeps it.
 */
async function settleReturn({ runtime, onFork }: AttachSessionReturnArgs): Promise<void> {
  const { session } = runtime;
  const decided = (): boolean => session.left || session.claimed;
  const predecessor = readSessionRecord(session)?.holder;
  for (let attempt = 0; attempt <= SESSION_TIMING.RETRIES; attempt += 1) {
    if (decided()) return;
    const holder = otherHolder(session);
    if (holder !== null && holder !== predecessor) break;
    if (holder !== null) {
      await pause(SESSION_TIMING.RETRY_MS);
      continue;
    }
    const reclaimed = await Promise.race([
      requestReclaim(runtime),
      pause(SESSION_TIMING.RETURN_LIMIT_MS),
    ]);
    /** The claim lock never came. */
    if (reclaimed === undefined) break;
    if (reclaimed || otherHolder(session) === null) return;
  }
  if (decided()) return;
  forkPageSession({ runtime });
  await onFork(runtime);
}

/**
 * Settle the session of a page back from the back/forward cache without
 * its claim; see `settleReturn`. Attached before the trackers, so a new
 * session's start events precede the restored page's WINDOW_OPEN. A
 * page already back without its claim when this is attached is settled
 * at once; a page that keeps no session across pages never is.
 */
function attachSessionReturn(args: AttachSessionReturnArgs): () => void {
  const { session } = args.runtime;
  const win = session.env.win;
  if (win === null) return noopDetach;
  const onPageShow = (event: PageTransitionEventLike): void => {
    if (event.persisted !== true || !session.tracked) return;
    if (session.claimed || session.returning !== null) return;
    session.left = false;
    const settled = (): void => {
      session.returning = null;
    };
    session.returning = settleReturn(args).then(settled, settled);
  };
  win.addEventListener('pageshow', onPageShow);
  /** A page restored while init awaited was back before this listener existed. */
  onPageShow({ persisted: !session.left });
  return () => {
    try {
      win.removeEventListener('pageshow', onPageShow);
    } catch {
      /** Best-effort cleanup. */
    }
  };
}

export {
  CLAIM_LOCK_NAME,
  RETIRED_LOCK_NAME,
  SESSION_KEYS,
  SESSION_TIMING,
  abortPageSession,
  attachPageSession,
  attachSessionReturn,
  claimPageSession,
  claimSession,
  createSessionEnv,
  forkPageSession,
  newSessionIdentity,
  ownerSuffixes,
  readItem,
  readSessionNext,
  releaseSession,
  requestReclaim,
  removeItem,
  resolvePageSession,
  underRetiredLock,
  writeSessionLink,
  writeSessionNext,
  writeSessionRecord,
};
