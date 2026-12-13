/**
 * Contracts for the page session: the per-tab session record in
 * `sessionStorage` and the per-session owner record in `localStorage`.
 */

import type { WebSdkRuntime } from '../../types/runtime';

/**
 * The slice of the Web Storage API the session reads and writes.
 *
 * length - Number of stored keys; drives the owner-record sweep.
 * key - Key at an index of the sweep.
 * getItem - Read one value; `null` when absent.
 * setItem - Write one value; may throw (quota, disabled storage).
 * removeItem - Delete one value.
 */
interface WebStorageAreaLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * The slice of the Web Locks manager the claim needs.
 *
 * request - Run `callback` while holding `name` exclusively; the lock is
 *   released once the callback returns.
 */
interface SessionLockManagerLike {
  request(name: string, options: { mode: 'exclusive' }, callback: () => void): Promise<unknown>;
}

/**
 * Page lifecycle event as the session listeners read it.
 *
 * persisted - `true` on a `pagehide` into, or a `pageshow` out of, the
 *   back/forward cache.
 */
interface PageTransitionEventLike {
  persisted?: boolean;
}

/**
 * Document surface of the heartbeat refresh.
 *
 * visibilityState - `visible` triggers a refresh of a stale claim.
 * addEventListener - `visibilitychange` registration target.
 * removeEventListener - Counterpart used by detach.
 */
interface SessionDocumentLike {
  visibilityState?: string;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/**
 * Window surface of the session listeners.
 *
 * document - Heartbeat refresh target; see SessionDocumentLike.
 * addEventListener - `pagehide` / `pageshow` registration target.
 * removeEventListener - Counterpart used by detach.
 */
interface SessionWindowLike {
  document?: SessionDocumentLike;
  addEventListener(type: string, listener: (event: PageTransitionEventLike) => void): void;
  removeEventListener(type: string, listener: (event: PageTransitionEventLike) => void): void;
}

/**
 * The page globals the session probes; each may be missing or throw.
 *
 * location - Supplies the page origin.
 * document - Supplies the referrer.
 * performance - Supplies the navigation entry and its type.
 * self - The page's own window.
 * top - The tab's top-level window; differs from `self` in a frame.
 */
interface SessionGlobalsLike {
  location?: { origin?: string };
  document?: { referrer?: string };
  performance?: {
    getEntriesByType?: (type: string) => ReadonlyArray<{ type?: unknown }>;
  };
  self?: unknown;
  top?: unknown;
}

/**
 * Everything the session decision reads from the page, probed once.
 * Each field degrades to its "unknown" value instead of throwing.
 *
 * sessionStorage - The tab's session store; `null` when unavailable.
 * localStorage - The origin's shared store; `null` when unavailable.
 * origin - `location.origin`; `null` for an opaque origin.
 * referrer - `document.referrer`; empty when there is none.
 * navigationType - Type of the navigation that loaded this page
 *   (`navigate`, `reload`, `back_forward`, `prerender`); `null` when the
 *   browser does not report it.
 * topLevel - `false` inside a frame, which shares the tab's
 *   `sessionStorage` with its parent page.
 * win - Listener target for the page lifecycle; `null` outside a page.
 * locks - Web Locks manager every claim runs under; `null` when the
 *   browser has none.
 * now - Wall clock in milliseconds.
 */
interface SessionEnv {
  sessionStorage: WebStorageAreaLike | null;
  localStorage: WebStorageAreaLike | null;
  origin: string | null;
  referrer: string;
  navigationType: string | null;
  topLevel: boolean;
  win: SessionWindowLike | null;
  locks: SessionLockManagerLike | null;
  now: () => number;
}

/** Last connectivity state reported in a session. */
type SessionLinkState = 'online' | 'offline';

/**
 * The tab's session record (`sessionStorage`).
 *
 * id - DataSessionId in lowercase UUID form.
 * next - First batch number not yet allocated in the session.
 * link - Last connectivity state reported in the session.
 * holder - Token of the last page of this tab to claim the session.
 */
interface SessionRecord {
  id: string;
  next?: number;
  link?: SessionLinkState;
  holder?: string;
}

/**
 * The session's owner record (`localStorage`), in one of two forms.
 *
 * held - `true` while a live page owns the session.
 * token - Token of the owning page (held form).
 * beatMs - Time of the owner's last claim or heartbeat (held form).
 * next - First batch number not yet allocated when the last page left
 *   (released form).
 * leftAtMs - Time the last page left (released form).
 */
type OwnerRecord =
  | { held: true; token: string; beatMs: number }
  | { held: false; next: number; leftAtMs: number };

/**
 * The session this page reports under.
 *
 * env - The probed page surfaces the session reads and writes.
 * id - DataSessionId bytes.
 * idString - DataSessionId in lowercase UUID form.
 * suffix - First 8 hex characters of the id: the batch filename suffix
 *   and the owner record's key.
 * token - This page's claim token.
 * tracked - `false` when the page cannot keep a session across pages
 *   (a frame, or no web storage): every load is then a new session and
 *   nothing is stored.
 * continuing - `true` when this page continues the session of an
 *   earlier page of the tab.
 * claimed - `true` while this page holds the owner record.
 * reclaiming - The re-claim waiting for the claim lock; `null` when none
 *   is.
 * returning - Settles once a page back from the back/forward cache
 *   without its claim knows which session it reports under; persists
 *   wait on it. `null` otherwise.
 * left - `true` from this page's `pagehide` until a `pageshow` brings it
 *   back; a page that left must not claim the session again by
 *   allocating, or the next page would find it held.
 * claimNext - Lowest batch number the session may still allocate, as
 *   the tab record and the released owner record said at the claim.
 * link - Last connectivity state reported in the session; `null` when
 *   none was.
 * earlyReleaseDetach - Removes the release-only `pagehide` listener
 *   registered at the claim.
 */
interface PageSession {
  env: SessionEnv;
  id: Uint8Array;
  idString: string;
  suffix: string;
  token: string;
  tracked: boolean;
  continuing: boolean;
  claimed: boolean;
  reclaiming: Promise<boolean> | null;
  returning: Promise<void> | null;
  left: boolean;
  claimNext: number;
  link: SessionLinkState | null;
  earlyReleaseDetach: () => void;
}

/** The fields of a `PageSession` that name the session and this page's claim on it. */
type SessionIdentity = Pick<
  PageSession,
  'id' | 'idString' | 'suffix' | 'token' | 'continuing' | 'claimNext' | 'link'
>;

/**
 * Key of one Web Storage value.
 *
 * area - The store.
 * key - The key.
 */
interface StorageKeyArgs {
  area: WebStorageAreaLike;
  key: string;
}

/**
 * One Web Storage write.
 *
 * area - The store.
 * key - The key.
 * value - The value.
 */
interface StorageWriteArgs {
  area: WebStorageAreaLike;
  key: string;
  value: string;
}

/**
 * Arguments of `resolvePageSession`.
 *
 * env - The probed page surfaces; see SessionEnv.
 */
interface ResolvePageSessionArgs {
  env: SessionEnv;
}

/**
 * Arguments of `underClaimLock`.
 *
 * env - The probed page surfaces; supplies the lock manager.
 * claim - The claim to run while the lock is held.
 */
interface UnderClaimLockArgs<T> {
  env: SessionEnv;
  claim: () => T;
}

/**
 * Args bag for `underRetiredLock`.
 *
 * env - The page's session environment, for the origin's lock manager.
 * run - The read-modify-write of the retired-ids record; it reads the
 *   record itself once the lock is held.
 */
interface UnderRetiredLockArgs<T> {
  env: SessionEnv;
  run: () => Promise<T>;
}

/**
 * Arguments of `forkPageSession`.
 *
 * runtime - The page's runtime, moved to the new session in place.
 * identity - The new session; a fresh one when omitted.
 */
interface ForkPageSessionArgs {
  runtime: WebSdkRuntime;
  identity?: SessionIdentity;
}

/**
 * Arguments of `claimSession`.
 *
 * env - The probed page surfaces.
 * suffix - Suffix of the session to claim.
 * token - Claiming page's token.
 */
interface ClaimSessionArgs {
  env: SessionEnv;
  suffix: string;
  token: string;
}

/**
 * Arguments of `releaseSession`.
 *
 * session - The session this page leaves.
 * next - First batch number the page did not allocate.
 */
interface ReleaseSessionArgs {
  session: PageSession;
  next: number;
}

/**
 * Arguments of `writeSessionRecord` and `writeSessionNext`.
 *
 * session - The session the tab record describes.
 * next - First batch number not yet allocated in the session.
 */
interface WriteSessionRecordArgs {
  session: PageSession;
  next: number;
}

/**
 * Arguments of `putSessionRecord`.
 *
 * session - The session whose tab store is written.
 * record - The record to store.
 */
interface PutSessionRecordArgs {
  session: PageSession;
  record: SessionRecord;
}

/**
 * Arguments of `writeSessionLink`.
 *
 * session - The session the tab record describes.
 * link - Connectivity state just reported.
 */
interface WriteSessionLinkArgs {
  session: PageSession;
  link: SessionLinkState;
}

/**
 * Arguments of `attachPageSession`.
 *
 * runtime - The booted session's runtime; its `session` is the one
 *   kept alive and released.
 * onLeave - Runs on every `pagehide`, before the release.
 * onReturn - Runs on a `pageshow` out of the back/forward cache, once
 *   the re-claim is requested.
 */
interface AttachPageSessionArgs {
  runtime: WebSdkRuntime;
  onLeave?: () => void;
  onReturn?: () => void;
}

/**
 * Arguments of `attachSessionReturn`.
 *
 * runtime - The booted session's runtime.
 * onFork - Runs right after the page moved to a new session of its own,
 *   in the same task; reports the session start. Nothing is numbered
 *   until it settles.
 */
interface AttachSessionReturnArgs {
  runtime: WebSdkRuntime;
  onFork: (runtime: WebSdkRuntime) => Promise<void>;
}

export type {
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
  SessionDocumentLike,
  SessionEnv,
  SessionGlobalsLike,
  SessionIdentity,
  SessionLinkState,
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
};
