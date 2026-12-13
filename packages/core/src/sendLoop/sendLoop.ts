/**
 * Async send loop. Each iteration follows the persistence-first
 * invariant - data lands on disk before any HTTP attempt:
 *
 *   1. Read consent. If `'send'`: ship existing `.kwub` files (POST /in
 *      + delete on 2xx). If `'delete'` (Denied): delete every batch
 *      silently. If `'keep'` (Pending): skip ship pass.
 *   2. Apply 50 MB disk cap via `reduceStorageSize`.
 *   3. Wait for dispatcher signal or idle timeout, raced against abort.
 *   4. After wake (and not aborted): `swapBatches` the dispatcher; if
 *      the resulting `sendingBatch` has bytes, persist it as one or
 *      more `.kwub` files (split at cut points) BEFORE the next
 *      iteration ships them.
 *
 * The K-Tester HTTP header is read live from `dispatcher.pendingTestUserName`
 * per ship so a `markAsTestUser` call between ships takes effect on
 * the next batch.
 *
 * A `throttled` send (429 / 503) holds every upload until
 * `throttledUntil`: the server's `Retry-After`, or `idleMs` without a
 * usable one. Dispatcher signals still persist new events meanwhile,
 * but never start an upload early.
 */

import type {
  DropInMemoryBatchesArgs,
  LoopContext,
  PurgeRevokedDataArgs,
  PersistAccumulatedBatchArgs,
  RunSendLoopArgs,
  SaveSlicesArgs,
  WaitForSignalOrTimeoutArgs,
} from './types/sendLoop';
import type { Codec, EncodedBatch } from '../codec/types/codec';
import type { KEventDispatcher } from '../dispatcher';
import type { TransportResult } from '../network';

import { BinaryCodec } from '../codec/binaryCodec';
import { consentGate } from '../consent';
import { BinaryCustomEventsRegistrar, BinaryTransport } from '../network';
import {
  deleteBatch,
  isValidFilenameSuffix,
  listBatches,
  loadBatch,
  reduceStorageSize,
  saveBatch,
} from '../persistence';
import { hasControlChar, isByteString } from '../validation';

/**
 * Shared default codec/transport/registrar trio: the binary wire
 * format. All are stateless, so one instance serves every loop and
 * every `persistAccumulatedBatch` caller that does not inject its
 * own.
 */
const DEFAULT_CODEC: Codec = new BinaryCodec();
const DEFAULT_TRANSPORT = new BinaryTransport();
const DEFAULT_REGISTRAR = new BinaryCustomEventsRegistrar();

/** Idle window between iterations when no dispatcher signal arrives. */
const DEFAULT_IDLE_MS = 30_000;

/**
 * Maximum number of batches shipped per send pass. Bounds RAM and
 * concurrent HTTP load: a backlog of thousands of small batches is
 * processed across many iterations rather than in one burst.
 */
const DEFAULT_BATCHES_PER_CYCLE = 30;

/**
 * On-disk batch directory cap. Batches exceeding this on next
 * iteration are tombstoned via `reduceStorageSize`.
 */
const DEFAULT_CAP_BYTES = 50 * 1024 * 1024;

/**
 * Run the send loop until `signal` aborts. Returns when the loop has
 * exited cleanly; never rejects under normal operation because every
 * iteration's helpers wrap their own throws.
 */
async function runSendLoop(args: RunSendLoopArgs): Promise<void> {
  const ctx: LoopContext = {
    storage: args.storage,
    dispatcher: args.dispatcher,
    endpoint: args.endpoint,
    apiKey: args.apiKey,
    installIdForBatch: args.installIdForBatch ?? ((): Uint8Array => args.installId),
    getConsent: args.getConsent,
    getNextBatchNum: args.getNextBatchNum,
    signal: args.signal,
    batchesDir: args.batchesDir,
    batchesPerCycle: args.batchesPerCycle ?? DEFAULT_BATCHES_PER_CYCLE,
    capBytes: args.capBytes ?? DEFAULT_CAP_BYTES,
    idleMs: args.idleMs ?? DEFAULT_IDLE_MS,
    customEventSet: args.customEventSet,
    customEventsRegistered: false,
    configErrorLogged: false,
    registrarErrorLogged: false,
    lastRetryableReason: null,
    throttledUntil: 0,
    passSkippedForThrottle: false,
    filenameSuffix: args.filenameSuffix,
    getExtraHeaders: args.getExtraHeaders,
    extraHeaders: {},
    codec: args.codec ?? DEFAULT_CODEC,
    transport: args.transport ?? DEFAULT_TRANSPORT,
    registrar: args.customEventsRegistrar ?? DEFAULT_REGISTRAR,
    onShipPass: args.onShipPass,
    onPassEnd: args.onPassEnd,
    onBatchesSealed: args.onBatchesSealed,
    persist: args.persist,
  };
  /**
   * A codec/transport pair that disagree on the wire format would
   * persist batches one protocol and ship them as another - the
   * server ingests garbage or rejects forever. Fail loudly at
   * startup instead; a config bug must not masquerade as a delivery
   * problem.
   */
  if (ctx.codec.id !== ctx.transport.codecId) {
    throw new Error(
      `runSendLoop: codec "${ctx.codec.id}" does not match transport "${ctx.transport.codecId}"`,
    );
  }
  /**
   * The registrar defaults to the binary protocol, so a REST
   * transport wired without an explicit one would probe the binary
   * endpoint every tick and never allow a ship pass.
   */
  if (ctx.registrar.codecId !== ctx.transport.codecId) {
    throw new Error(
      `runSendLoop: registrar "${ctx.registrar.codecId}" does not match transport "${ctx.transport.codecId}"`,
    );
  }
  /**
   * A malformed suffix throws inside every save, where the throw
   * collapses into a dropped batch - the whole session's persistence
   * fails without a trace. Reject it before the first write.
   */
  if (ctx.filenameSuffix !== undefined && !isValidFilenameSuffix(ctx.filenameSuffix)) {
    throw new Error(`runSendLoop: invalid filenameSuffix "${ctx.filenameSuffix}"`);
  }

  while (!ctx.signal.aborted) {
    /**
     * Read consent through a guard so a buggy consent provider that
     * throws cannot escape runSendLoop and stop both shipping AND
     * cleanup. Fail closed to 'keep' (accumulate, no network) -
     * the next iteration's read may recover. The pre-persist
     * re-check below routes a throw to dropInMemoryBatches so a
     * still-broken provider does not let the in-batch survive
     * into the next iteration with stale events.
     */
    await runConsentDecision(ctx);
    /**
     * Bail before the expensive disk-cap sweep when shutdown has
     * already been requested. The ship / delete pass above may
     * have taken long enough for the host to call shutdown(); the
     * 50 MB sweep is best-effort housekeeping and not worth
     * making teardown wait on.
     */
    if (ctx.signal.aborted) return;
    /**
     * Apply the 50 MB cap regardless of decision so a long-running
     * consent=Pending session does not accumulate beyond the limit.
     * The cap pass is best-effort: a storage hiccup must not break
     * the next iteration's send or consent pass.
     */
    try {
      await reduceStorageSize({
        storage: ctx.storage,
        dir: ctx.batchesDir,
        capBytes: ctx.capBytes,
        codec: ctx.codec,
      });
    } catch {
      /** Swallowed; the cap pass retries next iteration. */
    }

    if (ctx.signal.aborted) return;
    await waitForSignalOrTimeout({
      dispatcher: ctx.dispatcher,
      idleMs: nextWaitMs(ctx),
      signal: ctx.signal,
    });
    if (ctx.signal.aborted) return;

    /**
     * Re-check consent right before persisting. The user may have
     * flipped to Denied while the loop was parked on
     * waitForSignalOrTimeout, in which case any events accumulated
     * during the wait MUST NOT touch disk - persisting them would
     * leave denied-consent data on disk until a later cleanup pass
     * (privacy gap). A throw from the consent provider routes to
     * dropInMemoryBatches so the in-batch never reaches the disk
     * under uncertainty.
     */
    if (shouldDropBeforePersist(ctx)) {
      dropInMemoryBatches(ctx);
      continue;
    }

    await safePersistDispatcherSwap(ctx);
  }
}

/**
 * Branch on the consent-gate decision and drive the corresponding
 * iteration action. Extracted from the loop body to keep
 * `runSendLoop`'s cognitive load bounded.
 *
 * `'delete'` (Denied): silently delete every queued `.kwub`, no
 * network attempt. `'send'` (Granted / NotRequired): ensure the
 * custom-events schema is registered, then run a ship pass. A
 * registration failure aborts this iteration's ship pass but leaves
 * the on-disk queue intact so the next tick retries from scratch.
 * `'keep'` (Pending): no-op; events accumulate locally. While a
 * throttle holds, `'send'` is a no-op too.
 *
 * Whatever it decided, `onPassEnd` fires afterwards, so a host waiting
 * for the loop to reach a boundary is told about the passes that
 * shipped nothing as well as the ones that did.
 */
async function runConsentDecision(ctx: LoopContext): Promise<void> {
  ctx.passSkippedForThrottle = false;
  try {
    const decision = readConsentSafely(ctx);
    if (decision === 'delete') {
      await deleteAllBatches(ctx);
      return;
    }
    if (decision !== 'send') return;
    /** Every wake-up re-enters here, so the wait alone would not hold uploads off. */
    ctx.passSkippedForThrottle = performance.now() < ctx.throttledUntil;
    if (ctx.passSkippedForThrottle) return;
    const ready = await ensureCustomEventsRegistered(ctx);
    if (ready) await runShipPass(ctx);
  } finally {
    /**
     * Every branch above is a boundary to a host waiting for one, the
     * ones that shipped nothing included: the exit drain otherwise
     * waits its whole grace for a pass that a refused registration or
     * an unreadable queue will never announce.
     */
    try {
      ctx.onPassEnd?.({ throttledForMs: throttleRemainingMs(ctx) });
    } catch {
      /** A host observer must never kill the loop. */
    }
  }
}

/**
 * Persist whatever the dispatcher accumulated since the previous swap.
 * Wrapped because `persistAccumulatedBatch` documents itself as
 * best-effort but an unexpected throw from outside its own try /
 * catch surface (a storage adapter regression, a future dispatcher
 * swap-shape change) would otherwise escape `runSendLoop` and the
 * outer `startInit` `.catch` would silently kill the background
 * sender for the rest of the session. Catch locally so a single bad
 * iteration cannot take down delivery; the next iteration retries
 * against a fresh swap.
 */
async function safePersistDispatcherSwap(ctx: LoopContext): Promise<void> {
  try {
    await persistDispatcherSwap(ctx);
  } catch {
    /** Best-effort persist; the next iteration retries on a fresh swap. */
  }
}

/**
 * Resolve and sanitize the host's extra-header provider. Invoked only
 * when a request is actually about to go out - once before the
 * one-shot registration exchange, and once per ship pass that found
 * queued files - so a provider that mints a short-lived token over
 * the network is never charged for an idle tick, while a token
 * refreshed between passes still takes effect on the next one.
 * The send loop is contracted never to die, so untrusted
 * provider output is hardened here rather than allowed to reach the
 * swallow-everything send path: a throw, a non-object return, or an
 * individual header that is not header-safe degrades to dropping that
 * input (with a name-only log) instead of letting a `TypeError` from
 * `Object.keys(null)` or the core validator escape and stall delivery
 * silently and forever. Core `mergeExtraHeaders` re-validates as the
 * strict boundary for direct (non-loop) transport callers.
 */
async function resolveExtraHeaders(ctx: LoopContext): Promise<Record<string, string>> {
  if (ctx.getExtraHeaders === undefined) return {};
  let resolved: unknown;
  try {
    resolved = await ctx.getExtraHeaders();
  } catch (err: unknown) {
    console.error('Keewano: getExtraHeaders threw; sending without extra headers.', err);
    return {};
  }
  if (resolved === null || typeof resolved !== 'object') {
    console.error(
      'Keewano: getExtraHeaders did not return an object; sending without extra headers.',
    );
    return {};
  }
  return sanitizeExtraHeaders(resolved as Record<string, unknown>);
}

/**
 * Keep only the header-safe `string`-valued entries of an untrusted
 * record. A dropped header is logged by name only (never by value, so
 * a token never reaches the log). Mirrors the core validator's
 * control-char / ByteString rule so the loop drops exactly what core
 * would reject.
 */
function sanitizeExtraHeaders(raw: Record<string, unknown>): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const name of Object.keys(raw)) {
    const value = raw[name];
    const unsafe =
      typeof value !== 'string' ||
      name.length === 0 ||
      hasControlChar(name) ||
      !isByteString(name) ||
      hasControlChar(value) ||
      !isByteString(value);
    if (unsafe) {
      console.error(`Keewano: dropping unsafe extra header "${name}".`);
      continue;
    }
    safe[name] = value;
  }
  return safe;
}

/**
 * Read consent through `consentGate`, returning the gate decision or
 * `'keep'` if the provider throws. Privacy-safe default: `'keep'`
 * means accumulate locally, do not ship. The next iteration's read
 * may recover.
 */
function readConsentSafely(ctx: LoopContext): ReturnType<typeof consentGate> {
  try {
    return consentGate(ctx.getConsent());
  } catch {
    return 'keep';
  }
}

/**
 * `true` when the pre-persist consent re-check says the in-batch must
 * NOT touch disk. Either the gate is `'delete'` (user revoked
 * mid-wait) or the provider threw (privacy-safe default under
 * uncertainty: do not persist).
 */
function shouldDropBeforePersist(ctx: LoopContext): boolean {
  try {
    return consentGate(ctx.getConsent()) === 'delete';
  } catch {
    return true;
  }
}

/**
 * Reset both in-batch buffers when consent flipped to Denied
 * mid-wait. Both resets are best-effort: a throw from either would
 * otherwise escape the calling loop and kill background delivery on
 * the very path that protects user privacy. Each reset is wrapped
 * independently so one bad buffer cannot block the other.
 */
function dropInMemoryBatches({ dispatcher }: DropInMemoryBatchesArgs): void {
  try {
    dispatcher.currentInBatch.resetForReuse();
  } catch {
    /** Best-effort cleanup; keep the loop alive. */
  }
  try {
    dispatcher.currentSendingBatch.resetForReuse();
  } catch {
    /** Best-effort cleanup; keep the loop alive. */
  }
}

/**
 * Purge everything a consent revocation covers: both in-memory
 * buffers, then the queued files, in an order no throw can bend.
 * The two resets are isolated so a throw from the first cannot skip
 * the second, the queued delete runs regardless, and the FIRST reset
 * error is rethrown only after the storage cleanup - the platform
 * shutdown paths on web and React Native both encode exactly this
 * invariant, and a second copy of it would be free to drift.
 */
async function purgeRevokedData(args: PurgeRevokedDataArgs): Promise<void> {
  const { dispatcher, deleteQueued } = args;
  let resetError: unknown = null;
  try {
    dispatcher.currentInBatch.resetForReuse();
  } catch (err: unknown) {
    resetError = err;
  }
  try {
    dispatcher.currentSendingBatch.resetForReuse();
  } catch (err: unknown) {
    if (resetError === null) resetError = err;
  }
  await deleteQueued();
  if (resetError !== null) throw resetError;
}

/**
 * Per-dispatcher tail of the persist chain driving the serialization
 * documented on {@link persistAccumulatedBatch}. Weak so an abandoned
 * dispatcher releases its slot with the dispatcher itself.
 */
const persistChains = new WeakMap<KEventDispatcher, Promise<void>>();

/**
 * Persist whatever the dispatcher has accumulated since the last
 * successful save:
 *
 *   1. Swap in-batch into the sending slot.
 *   2. Stamp `batchEndTime = nowUnixSec()`.
 *   3. Split the payload at the sending slot's `cutPositions` into
 *      one `.kwub` file per slice. Each slice carries its own
 *      `batchNum`, the slice-window's start/end timestamps, and the
 *      data bytes for that window. The trailing slice (or the whole
 *      payload if no cuts were recorded) goes to a final file.
 *   4. Reset the sending slot regardless of save outcome.
 *
 * Save failures are best-effort: the failing sub-batch (and any later
 * slices in the same swap) is dropped and subsequent loop ticks pick
 * up fresh data. No dirty-retry, because retrying with the same
 * `batchNum` would either duplicate (if the failed file actually
 * landed) or cascade (if persisting the same payload keeps failing).
 * A small data gap on the server beats an infinite stuck loop.
 *
 * Called from both the send loop (per-iteration tick after wake)
 * and `Keewano.shutdown` (final flush after the loop has aborted).
 *
 * Calls against one dispatcher are serialized, never dropped: the
 * loop tick and a host's direct flush (exit, shutdown) share the
 * dispatcher's single sending slot, and the swap-throw recovery in
 * `persistSwappedBatch` cannot tell a peer parked on a slow save
 * apart from genuinely-stale state - concurrently it would reset the
 * peer's mid-save batch, and the peer's cleanup would then reset what
 * the re-swap made the LIVE in-batch, wiping events reported between.
 *
 * @returns `true` when every sealed slice landed on disk OR there was
 *   nothing to persist; `false` when any slice save failed or the
 *   swap-recovery path dropped a prior payload. The send loop ignores
 *   the result (persistence stays best-effort there); a caller that
 *   promised durability to its host (the Node relay's
 *   `reportEntityBatch`) surfaces `false` as a failure.
 */
function persistAccumulatedBatch(args: PersistAccumulatedBatchArgs): Promise<boolean> {
  const previous = persistChains.get(args.dispatcher);
  /**
   * Only a call that finds a persist in flight defers. Otherwise the
   * swap runs in the caller's own tick, which the exit path depends
   * on: a page being torn down may never reach a later microtask.
   */
  const current =
    previous === undefined
      ? persistSwappedBatch(args)
      : previous.then(() => persistSwappedBatch(args));
  /**
   * The stored tail must never reject, or one failed persist would
   * poison every later call on the dispatcher; the caller still sees
   * `current`'s own rejection. Clearing the settled tail is what
   * keeps the next idle call on the synchronous path.
   */
  const release = (): void => {
    if (persistChains.get(args.dispatcher) === tail) {
      persistChains.delete(args.dispatcher);
    }
  };
  const tail: Promise<void> = current.then(release, release);
  persistChains.set(args.dispatcher, tail);
  return current;
}

/** Unserialized body of {@link persistAccumulatedBatch}; reach it only through the chain. */
async function persistSwappedBatch(args: PersistAccumulatedBatchArgs): Promise<boolean> {
  const { storage, dispatcher, dir, allocBatchNum } = args;
  const codec = args.codec ?? DEFAULT_CODEC;
  let persisted = true;
  try {
    dispatcher.swapBatches();
  } catch {
    /**
     * The sending slot was non-empty (a prior save threw before
     * `resetForReuse` could run). Reset it ourselves so the loop
     * keeps moving; the previous payload is lost, so the result
     * reports failure even when the retried swap then persists
     * cleanly. The reset is wrapped because a throw here would
     * re-reject the helper inside the very path meant to recover
     * from a failed swap - same best-effort contract as the
     * post-save reset below.
     */
    persisted = false;
    try {
      dispatcher.currentSendingBatch.resetForReuse();
    } catch {
      return false;
    }
    try {
      dispatcher.swapBatches();
    } catch {
      return false;
    }
  }
  const hookError = runAfterSwap(args.afterSwap);
  const sending = dispatcher.currentSendingBatch;
  if (sending.byteSize() === 0) {
    rethrowHookError(hookError);
    return persisted;
  }
  const finalBatchEndTime = Math.floor(Date.now() / 1000);
  /**
   * From here until the `finally`, the queue directory lags this
   * persist: sealed batches exist that a concurrent ship pass's
   * listing may not show. Bracket the window on the dispatcher - the
   * only object every queue writer shares - so such a pass can void
   * its stale observation instead of reporting the queue drained.
   */
  dispatcher.notePersistStart();
  try {
    const slices = sending.builder.seal({ finalBatchEndTime });
    /**
     * A non-empty batch must seal into at least one non-empty slice;
     * the built-in binary builder guarantees this structurally, but
     * `codec` is an injectable seam. A buggy builder returning no (or
     * hollow) slices would otherwise be reported as success while the
     * finally-reset drops the accumulated payload - invisible to the
     * Node relay's durability contract.
     */
    if (slices.length === 0 || slices.some((slice) => slice.payload.length === 0)) {
      return false;
    }
    const saved = await saveSlices({
      storage,
      dir,
      codec,
      sending,
      slices,
      allocBatchNum,
      ...(args.filenameSuffix === undefined ? {} : { filenameSuffix: args.filenameSuffix }),
      ...(args.onBatchesSealed === undefined ? {} : { onBatchesSealed: args.onBatchesSealed }),
    });
    persisted = persisted && saved;
  } finally {
    dispatcher.notePersistEnd();
    /**
     * Always reset so the next swap is clean. Sub-batches that
     * failed to save are accepted as lost; the next swap picks up
     * fresh accumulator state. The reset is wrapped because a throw
     * from `resetForReuse` would escape the finally, reject
     * `persistAccumulatedBatch`, and kill the background loop for
     * the rest of the session - this helper is explicitly
     * best-effort, so one bad buffer cleanup must not propagate.
     */
    try {
      sending.resetForReuse();
    } catch {
      /** Best-effort cleanup; reset failure must not reject the loop. */
    }
  }
  rethrowHookError(hookError);
  return persisted;
}

/** Run the host's after-swap hook; a throw is held so the sealed batch is still saved. */
function runAfterSwap(hook: (() => void) | undefined): Error | null {
  if (hook === undefined) return null;
  try {
    hook();
    return null;
  } catch (err: unknown) {
    return err instanceof Error ? err : new Error(String(err));
  }
}

function rethrowHookError(error: Error | null): void {
  if (error !== null) throw error;
}

/**
 * Loop-tick wrapper around {@link persistAccumulatedBatch}, or around
 * the host's `ctx.persist` when one is set. Without it the loop
 * supplies its own batch-num allocator via `ctx.getNextBatchNum`. It
 * deliberately ignores the persist result: the loop's contract is
 * best-effort, so a failed save is accepted as lost and the next tick
 * retries against a fresh swap.
 */
async function persistDispatcherSwap(ctx: LoopContext): Promise<void> {
  if (ctx.persist !== undefined) {
    await ctx.persist();
    return;
  }
  await persistAccumulatedBatch({
    storage: ctx.storage,
    dispatcher: ctx.dispatcher,
    dir: ctx.batchesDir,
    allocBatchNum: ctx.getNextBatchNum,
    codec: ctx.codec,
    ...(ctx.filenameSuffix === undefined ? {} : { filenameSuffix: ctx.filenameSuffix }),
    ...(ctx.onBatchesSealed === undefined ? {} : { onBatchesSealed: ctx.onBatchesSealed }),
  });
}

/**
 * Save one `.kwub` file per sealed slice. The builder's `seal` places
 * the slice boundaries at whole-event cut points and clamps every
 * slice interval against backward wall-clock moves, so each slice
 * arrives here ready to persist as-is; this helper only pairs it
 * with the sending batch's identity metadata and a fresh `batchNum`.
 *
 * Stops on the first save failure - later slices for that swap are
 * dropped along with the failing one. Best-effort persistence is
 * intentional: the alternative (retry with the same batchNum) would
 * either duplicate or cascade.
 *
 * @returns `true` when every slice landed on disk; `false` when a save
 *   failed (that slice and every later one in the swap are dropped).
 */
async function saveSlices(args: SaveSlicesArgs): Promise<boolean> {
  const { storage, dir, codec, sending, slices, allocBatchNum, filenameSuffix } = args;
  /**
   * Identify every slice before the first write so the optional
   * observer sees the whole swap synchronously - on the browser exit
   * path nothing after the first `await` is guaranteed to run.
   */
  let batches: EncodedBatch[];
  try {
    batches = slices.map((slice) => ({
      codecId: codec.id,
      metadata: {
        userId: sending.userId,
        dataSessionId: sending.dataSessionId,
        batchVersion: sending.batchVersion,
        customEventsVersion: sending.customEventsVersion,
      },
      batchNum: allocBatchNum(),
      batchStartTime: slice.batchStartTime,
      batchEndTime: slice.batchEndTime,
      payload: slice.payload,
    }));
  } catch {
    /**
     * The allocator is host-supplied. A throw reports a failed
     * persist, the same way a failed write does, rather than
     * rejecting a helper whose callers treat `false` as the failure
     * signal.
     */
    return false;
  }
  try {
    args.onBatchesSealed?.(batches);
  } catch {
    /** Observing must never cost the caller its persistence. */
  }
  for (const batch of batches) {
    try {
      await saveBatch({
        storage,
        dir,
        codec,
        batch,
        ...(filenameSuffix === undefined ? {} : { filenameSuffix }),
      });
    } catch (error: unknown) {
      console.error('Keewano: batch save failed; dropping.', error);
      return false;
    }
  }
  return true;
}

/**
 * Delete every `.kwub` file under `ctx.batchesDir`. Used when consent
 * is `Denied` so the on-disk queue drops silently without contacting
 * the server.
 *
 * Best-effort: any storage error (listing or per-file delete) is
 * swallowed so the loop keeps moving. A permanent rejection here
 * would otherwise propagate out of `runSendLoop`, the fire-and-forget
 * catch in `startInit` would swallow it, and the background loop
 * would die for the rest of the session.
 */
async function deleteAllBatches(ctx: LoopContext): Promise<void> {
  let files;
  try {
    files = await listBatches({ storage: ctx.storage, dir: ctx.batchesDir });
  } catch {
    /** Listing failed (permissions / I/O); retry next iteration. */
    return;
  }
  let wiped = true;
  for (const file of files) {
    try {
      await deleteBatch({ storage: ctx.storage, path: file.path });
    } catch {
      /** Per-file delete failed; skip and let the next iteration retry. */
      wiped = false;
    }
  }
  if (wiped) noteQueueDrained(ctx);
}

/**
 * One-shot per-session check that the server already knows the
 * host's custom-events schema. Returns `true` when the ship pass is
 * allowed to proceed (no schema declared, a declared schema that is
 * empty, or the server is up to date), `false` when the registration
 * step is still pending and the caller should retry next iteration.
 * caller should retry next iteration.
 *
 * Sequence on first call when a schema IS declared (driven through
 * the wired `CustomEventsRegistrar`, so the same orchestration
 * serves every registration protocol):
 *
 *   1. Probe `registrar.getStatus` with `customEventSet.version`.
 *   2. `'known'` -> mark registered, allow ship.
 *   3. `'needs-registration'` -> upload the map via
 *      `registrar.register`; on success mark registered, otherwise
 *      retry next iteration.
 *   4. `'error'` -> warn once per loop session, retry next iteration.
 *
 * A 429 / 503 on either call is a throttle, not an outage or a
 * refusal: it holds every upload for the server's `Retry-After`
 * through `throttleUploads`, exactly as a throttled batch does, and
 * logs neither warning.
 *
 * `AbortError` / `TimeoutError` from the registrar calls are caught
 * here: shutdown's abort signal
 * fires every in-flight `fetch` and we don't want the loop to die.
 * The next iteration short-circuits on `ctx.signal.aborted` before
 * reaching this helper. A `TypeError` / `RangeError` is a
 * configuration bug surfaced by the network validation layer; it is
 * also caught (files stay on disk) but logged once per loop session
 * via `logConfigError` so the misconfiguration is visible.
 */
async function ensureCustomEventsRegistered(ctx: LoopContext): Promise<boolean> {
  /**
   * Version `0` is the wire protocol's "no schema registered", and a
   * set carrying it describes nothing to register - a host that ran
   * codegen before declaring its first event has one. Every batch is
   * held until registration succeeds, so treating that as a schema
   * would put the whole upload path behind a call with nothing to
   * answer it. The other SDKs gate on the version directly; this
   * gated only on the object, so an empty set slipped past.
   */
  if (ctx.customEventSet === undefined || ctx.customEventSet.version === 0) return true;
  if (ctx.customEventsRegistered) return true;
  ctx.extraHeaders = await resolveExtraHeaders(ctx);
  /** A holder, not a `let`: TS would keep a `let` narrowed to its initializer past the callback. */
  const throttle: { throttleWaitMs?: number | null } = {};
  const onThrottled = (throttleWaitMs: number | null): void => {
    throttle.throttleWaitMs = throttleWaitMs;
  };
  let status;
  try {
    status = await ctx.registrar.getStatus({
      baseUrl: ctx.endpoint,
      apiKey: ctx.apiKey,
      version: ctx.customEventSet.version,
      signal: ctx.signal,
      extraHeaders: ctx.extraHeaders,
      onThrottled,
    });
  } catch (error: unknown) {
    logConfigError(ctx, error);
    return false;
  }
  if (status === 'known') {
    ctx.customEventsRegistered = true;
    return true;
  }
  if (throttle.throttleWaitMs !== undefined) {
    await throttleRegistration(ctx, throttle.throttleWaitMs, 'custom-events probe');
    return false;
  }
  if (status !== 'needs-registration') {
    logRegistrarUnavailable(ctx);
    return false;
  }
  let posted = false;
  try {
    posted = await ctx.registrar.register({
      baseUrl: ctx.endpoint,
      apiKey: ctx.apiKey,
      ceSet: ctx.customEventSet,
      signal: ctx.signal,
      extraHeaders: ctx.extraHeaders,
      onThrottled,
    });
  } catch (error: unknown) {
    logConfigError(ctx, error);
    return false;
  }
  if (!posted && throttle.throttleWaitMs !== undefined) {
    await throttleRegistration(ctx, throttle.throttleWaitMs, 'custom-events registration');
    return false;
  }
  if (!posted) {
    logRegistrarRejected(ctx);
    return false;
  }
  ctx.customEventsRegistered = true;
  return true;
}

/**
 * One ship pass: list existing `.kwub` files, POST each (up to
 * `batchesPerCycle`), delete on 2xx. Returns early when the abort
 * signal fires mid-pass so shutdown does not wait for the remaining
 * batches.
 *
 * Break-on-first-failure: if a ship attempt returns `false`, the
 * pass stops immediately and the remaining backlog stays on disk
 * for the next iteration. The win is twofold - we don't waste HTTP
 * attempts against a server that's already proven to be down, and
 * we don't burn the 30 s wait budget reissuing the same failures.
 */
async function runShipPass(ctx: LoopContext): Promise<void> {
  /**
   * Sampled before the listing: the pass's view of the queue is only
   * trustworthy when no persist was mid-write as the pass began and
   * none sealed while it ran.
   */
  const persistEpochAtStart = ctx.dispatcher.persistEpoch;
  const persistPendingAtStart = ctx.dispatcher.hasPendingPersist;
  let listed;
  try {
    listed = await listBatches({ storage: ctx.storage, dir: ctx.batchesDir });
  } catch {
    /**
     * Listing failed (permissions / I/O). Swallow so an unhandled
     * rejection does not propagate out of runSendLoop and kill the
     * background loop for the rest of the session.
     */
    return;
  }
  const files = listed.slice(0, ctx.batchesPerCycle);
  if (files.length > 0) {
    ctx.extraHeaders = await resolveExtraHeaders(ctx);
  }
  let removed = 0;
  for (const file of files) {
    /** An aborted pass reports nothing: teardown is not a queue observation. */
    if (ctx.signal.aborted) return;
    const ok = await shipOneBatch(ctx, file.path, listed.length - removed);
    if (!ok) break;
    removed += 1;
  }
  /**
   * A pass that overlapped a concurrent persist (a host's exit flush
   * sealing a batch whose write is still landing) reports nothing:
   * its listing is stale, and a false "queue drained" would let the
   * host send at exit past a batch that is already committed to the
   * queue. The next pass re-observes and reports.
   */
  if (persistPendingAtStart || ctx.dispatcher.persistEpoch !== persistEpochAtStart) {
    return;
  }
  /**
   * Report against the FULL listing, not the per-cycle slice: files
   * beyond the cycle cap are still queued, and an observer acting on
   * "the queue is empty" must not be told so while they exist.
   */
  const remaining = listed.length - removed;
  if (remaining === 0) noteQueueDrained(ctx);
  try {
    ctx.onShipPass?.({ remaining });
  } catch {
    /** A host observer must never kill the loop. */
  }
}

/**
 * Re-arm the retryable-failure log now that the on-disk queue is
 * empty. The suppression state belongs to the outage that stalled a
 * given queue; once nothing is left to deliver - the last batches
 * shipped, were permanently rejected, or were wiped on a consent
 * revoke - that outage is over, so the next one must be logged even
 * when it reports the very same reason.
 */
function noteQueueDrained(ctx: LoopContext): void {
  ctx.lastRetryableReason = null;
}

/**
 * Load a single `.kwub`, POST it to `/in`, and act on the transport's
 * typed result: `'ok'` deletes the file, `'retryable'` leaves it on
 * disk for the next pass, `'throttled'` leaves it and holds every
 * upload (see {@link throttleUploads}), `'fatal'` (the server permanently rejected
 * the batch; a retry can never succeed) logs the reason, deletes the
 * file, and lets the pass continue. A corrupted file (loadBatch
 * returns null) is treated as already-shipped: it is deleted so the
 * loop does not retry it forever. Network errors and AbortError /
 * TimeoutError leave the file on disk for the next pass; a
 * TypeError / RangeError thrown by the transport's validation layer
 * is a configuration bug and is logged once per loop session (the
 * file also stays on disk).
 *
 * Every storage operation is wrapped in `try / catch` so a transient
 * read / write failure cannot escape this function and reject the
 * outer `runSendLoop` (which would kill the background sender for
 * the rest of the session).
 *
 * The K-Tester header value is read live from the dispatcher's
 * `pendingTestUserName` so a `markAsTestUser` call between ships
 * takes effect on the next batch.
 *
 * `pending` is the queue depth including this batch, for the throttle log.
 *
 * @returns `true` when the batch has been delivered or pruned (the
 *   pass can keep going); `false` when the POST failed and the file
 *   stays on disk for retry (the caller should stop the pass to
 *   avoid burning HTTP budget against a server that is down).
 */
async function shipOneBatch(ctx: LoopContext, path: string, pending: number): Promise<boolean> {
  let record;
  try {
    record = await loadBatch({ storage: ctx.storage, path, codec: ctx.codec });
  } catch {
    /** Read failure is transient; leave the file on disk for next iteration. */
    return false;
  }
  if (record === null) {
    try {
      await deleteBatch({ storage: ctx.storage, path });
    } catch {
      /**
       * Corrupted file we could not delete - the next iteration will
       * see it again and either succeed (transient I/O) or eventually
       * `reduceStorageSize` tombstones the directory. Returning true
       * lets the rest of the pass continue.
       */
    }
    return true;
  }
  /**
   * Privacy race regression: `runShipPass` decides whether to ship
   * once per iteration based on consent read at the top of the loop
   * body. The pass then iterates the file list and calls this helper
   * for each batch. A user revoke between the top-of-iteration read
   * and the next sendBatch used to be invisible - already-listed
   * batches still POSTed. Re-check consent right before each send so
   * a revoke mid-pass stops delivery immediately. We also re-check
   * the abort signal in case shutdown raced the same window.
   */
  if (ctx.signal.aborted || readConsentSafely(ctx) !== 'send') {
    return false;
  }
  let delivered = false;
  let fatalReason: string | null = null;
  try {
    const result = await ctx.transport.send({
      batch: record,
      ctx: {
        endpoint: ctx.endpoint,
        apiKey: ctx.apiKey,
        installId: ctx.installIdForBatch(record, path),
        testUser: ctx.dispatcher.pendingTestUserName,
        signal: ctx.signal,
        extraHeaders: ctx.extraHeaders,
      },
    });
    if (result.kind === 'ok') {
      delivered = true;
      ctx.lastRetryableReason = null;
    }
    if (result.kind === 'fatal') fatalReason = result.reason;
    if (result.kind === 'retryable') logRetryableReason(ctx, result.reason);
    if (result.kind === 'throttled') throttleUploads(ctx, result, pending);
  } catch (error: unknown) {
    /**
     * AbortError / TimeoutError re-raised by the transport land here.
     * The batch stays on disk so the next loop iteration retries it
     * once the abort / timeout window has cleared. A TypeError /
     * RangeError is different: the transport's validation layer
     * throws those deliberately for configuration bugs (malformed
     * apiKey, bad endpoint, corrupt batch field) that a retry can
     * never fix. The file still stays on disk, but the bug is logged
     * once per loop session instead of masquerading as a silent
     * delivery stall.
     */
    logConfigError(ctx, error);
  }
  if (fatalReason !== null) {
    console.error('Keewano: batch permanently rejected; dropping.', fatalReason);
    return removeDeliveredBatch(ctx, path);
  }
  if (delivered) {
    return removeDeliveredBatch(ctx, path);
  }
  return false;
}

/**
 * Delete a batch file the server has settled (accepted with 2xx or
 * permanently rejected as `fatal`). If the delete fails, leaving the
 * file intact would re-deliver it on the next ship pass (loadBatch
 * succeeds -> sendBatch fires -> server-side duplicate, or a fatal
 * batch re-POSTs forever). Quarantine the file by overwriting it
 * with zero bytes: next iteration's loadBatch sees an empty payload,
 * decodeBatch returns null, shipOneBatch routes through the
 * "corrupted / unreadable" branch (deletes the file, no POST).
 * reduceStorageSize will eventually clean it up if the next delete
 * also fails.
 *
 * @returns `true` when the file was deleted or quarantined (the pass
 *   can keep going); `false` when the quarantine write ALSO failed -
 *   the storage is catastrophically broken, so the caller stops the
 *   pass and lets the loop's idle backoff kick in instead of
 *   hammering the broken adapter against the rest of the batch list.
 */
async function removeDeliveredBatch(ctx: LoopContext, path: string): Promise<boolean> {
  try {
    await deleteBatch({ storage: ctx.storage, path });
  } catch {
    try {
      await ctx.storage.writeFile({ path, bytes: new Uint8Array(0) });
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Log a configuration bug once per loop session. The network layer
 * deliberately surfaces `TypeError` / `RangeError` for misconfigured
 * input (e.g. an apiKey with surrounding whitespace failing the
 * header-value check) instead of collapsing them into a retryable
 * failure; swallowing them silently here would hide the bug forever
 * while batches pile up on disk. Any other error shape (AbortError,
 * TimeoutError, transient network throws) stays silent - those are
 * operational, not configuration. The `configErrorLogged` flag keeps
 * the log one-shot so a permanent misconfiguration does not spam the
 * console on every iteration.
 */
function logConfigError(ctx: LoopContext, error: unknown): void {
  if (!(error instanceof TypeError || error instanceof RangeError)) return;
  if (ctx.configErrorLogged) return;
  ctx.configErrorLogged = true;
  console.error('Keewano: delivery disabled by a configuration error; fix the SDK config.', error);
}

/**
 * Warn once per loop session when the registrar probe reports
 * `'error'`. The status is transient by contract, but a persistent
 * one blocks every ship pass while batches pile up on disk, and only
 * thrown TypeError / RangeError reach `logConfigError` - without this
 * the stall is invisible.
 */
function logRegistrarUnavailable(ctx: LoopContext): void {
  if (ctx.registrarErrorLogged) return;
  ctx.registrarErrorLogged = true;
  console.warn('Keewano: custom-events registration unavailable; will retry.');
}

/**
 * Report a registration the server refused. Distinct from the
 * unavailable case above, which is transient: a refusal means the
 * schema itself is unacceptable, and since delivery is gated on
 * registration, NOTHING ships until it is fixed - a session that
 * looks alive and sends nothing forever, with no other symptom. Same
 * one-shot flag, because the loop retries every cycle.
 */
function logRegistrarRejected(ctx: LoopContext): void {
  if (ctx.registrarErrorLogged) return;
  ctx.registrarErrorLogged = true;
  console.error(
    'Keewano: the server refused the custom-events schema; no events can be sent until it is accepted. Check the generated event definitions against the ones the project expects.',
  );
}

/**
 * Log a retryable delivery failure when its reason changes. Retries
 * recur every cycle, so an unconditional log would spam the console
 * for the whole outage; consecutive-duplicate suppression surfaces
 * the start of a stall (and any morph, e.g. an HTTP 500 turning into
 * a timeout) exactly once. A successful delivery re-arms the log, as
 * does {@link noteQueueDrained} for the other ways the queue empties,
 * so the next outage is visible again.
 */
function logRetryableReason(ctx: LoopContext, reason: string): void {
  if (ctx.lastRetryableReason === reason) return;
  ctx.lastRetryableReason = reason;
  console.warn('Keewano: batch delivery failed; will retry.', reason);
}

/**
 * Hold every upload for the wait a throttled send asked for, or
 * `idleMs` when it carried no usable `Retry-After`. Never counted as a
 * failure: the batch stays queued and nothing is dropped.
 */
function throttleUploads(
  ctx: LoopContext,
  result: Extract<TransportResult, { kind: 'throttled' }>,
  pending: number,
): void {
  const waitMs = result.throttleWaitMs ?? ctx.idleMs;
  ctx.throttledUntil = performance.now() + waitMs;
  console.debug(
    `Keewano: uploads paused for ${waitMs} ms by ingress throttling (${result.reason}); ${pending} batches pending.`,
  );
}

/**
 * Hold every upload for the wait a throttled custom-events probe or
 * registration asked for. Registration gates every batch, so its
 * throttle holds the whole queue, the same as a throttled batch.
 */
async function throttleRegistration(
  ctx: LoopContext,
  throttleWaitMs: number | null,
  reason: string,
): Promise<void> {
  let pending = 0;
  try {
    pending = (await listBatches({ storage: ctx.storage, dir: ctx.batchesDir })).length;
  } catch {
    /** Only the debug line's count is lost; the throttle holds regardless. */
  }
  throttleUploads(ctx, { kind: 'throttled', reason, throttleWaitMs }, pending);
}

/**
 * Whole ms left of the throttle, `0` when none holds. Rounded up: the
 * monotonic clock is fractional, the dispatcher's wait takes whole ms,
 * and waking a fraction early would find the throttle still on.
 */
function throttleRemainingMs(ctx: LoopContext): number {
  return Math.max(0, Math.ceil(ctx.throttledUntil - performance.now()));
}

/**
 * The next wait: what is left of a throttle, capped at `idleMs` so
 * events reported mid-throttle still reach disk on the usual cadence.
 * A pass skipped for a throttle that has ended since runs again at
 * once rather than after `idleMs`.
 */
function nextWaitMs(ctx: LoopContext): number {
  const remainingMs = throttleRemainingMs(ctx);
  if (remainingMs > 0) return Math.min(remainingMs, ctx.idleMs);
  return ctx.passSkippedForThrottle ? 0 : ctx.idleMs;
}

/**
 * Race the dispatcher's idle timer against the abort signal. Returns
 * as soon as either resolves: a dispatcher signal (new events arrived
 * or threshold crossed), an abort (shutdown), or the idle timeout.
 *
 * Always detaches the abort listener at the end of the race (not just
 * via `{ once: true }`); otherwise a dispatcher-wins iteration would
 * leak the listener until shutdown.
 */
async function waitForSignalOrTimeout({
  dispatcher,
  idleMs,
  signal,
}: WaitForSignalOrTimeoutArgs): Promise<void> {
  /**
   * Swallow a rejection from `waitForSignal`. A throw there would
   * otherwise lose the abort race in `Promise.race`, escape
   * `waitForSignalOrTimeout`, reject `runSendLoop`, and stop the
   * background sender permanently. On the failure path we still
   * sleep `idleMs` so a persistently-failing dispatcher does not
   * collapse the iteration cadence into a tight CPU/battery spin -
   * the loop degrades into retry-after-delay instead of hot retry.
   *
   * The backoff Promise settles on EITHER the timer firing OR the
   * abort signal; without the abort-resolves path the inner
   * Promise would hold the async function frame open even after
   * the outer race exits via `abortWait`, leaking the frame until
   * GC. Both branches dispose of the other (`clearTimeout` +
   * `removeEventListener`) so neither survives the resolve.
   */
  let backoffTimer: ReturnType<typeof setTimeout> | null = null;
  const dispatcherWait = (async (): Promise<void> => {
    try {
      await dispatcher.waitForSignal({ timeoutMs: idleMs });
    } catch {
      await new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        const onBackoffAbort = (): void => {
          if (backoffTimer !== null) {
            clearTimeout(backoffTimer);
            backoffTimer = null;
          }
          resolve();
        };
        backoffTimer = setTimeout(() => {
          signal.removeEventListener('abort', onBackoffAbort);
          backoffTimer = null;
          resolve();
        }, idleMs);
        signal.addEventListener('abort', onBackoffAbort, { once: true });
      });
    }
  })();
  let onAbort: (() => void) | null = null;
  const abortWait = new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    onAbort = (): void => {
      resolve();
    };
    signal.addEventListener('abort', onAbort);
  });
  try {
    await Promise.race([dispatcherWait, abortWait]);
  } finally {
    if (backoffTimer !== null) {
      clearTimeout(backoffTimer);
    }
    if (onAbort !== null) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

export {
  DEFAULT_IDLE_MS,
  dropInMemoryBatches,
  persistAccumulatedBatch,
  purgeRevokedData,
  runSendLoop,
  waitForSignalOrTimeout,
};
