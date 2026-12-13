/**
 * Public SDK entrypoint. The `Keewano` object below is the only
 * surface end users interact with; everything else in this
 * package is an implementation detail.
 *
 * Lifecycle:
 *   `Keewano.init(config)` is fire-and-forget but returns a
 *   Promise so test setups can await the post-init state. Re-init
 *   warns and no-ops (Fast Refresh tolerance). `Keewano.shutdown()`
 *   performs a final swap + save + abort + cleanup before resolving.
 */

import type {
  ApplyConsentArgs,
  KeewanoApi,
  SweepRetiredIdsAgainstDiskArgs,
  SwitchIdentityArgs,
} from './types/keewano';
import type { KeewanoConfig } from './types/config';
import type { SdkRuntime } from './types/runtime';

import {
  KEEWANO_DEFAULT_BASE_URL,
  KEventDispatcher,
  clearPreSdkMarker,
  configureSdkPlatform,
  consentGate,
  createFreshIdentifiers,
  deleteBatch,
  getInstallId,
  hasControlChar,
  installIdForFile,
  isByteString,
  uuidBytesToString,
  uuidToBytes,
  listBatches,
  loadRetiredInstallIds,
  seedNextBatchNum,
  loadOrInitConsentState,
  loadOrInitIdentifiers,
  loadTestUserName,
  logError,
  markAsTestUser,
  newUuid,
  persistAccumulatedBatch,
  persistIdentifiers,
  purgeRevokedData,
  resolveRequireUserConsent,
  retireInstallId,
  reportABTestGroupAssignment,
  reportAdItemsGranted,
  reportAdOffered,
  reportAdRevenue,
  reportCustomEvent,
  reportGameLanguage,
  reportInAppPurchase,
  reportInAppPurchaseItemsGranted,
  reportInstallCampaign,
  reportItemsExchange,
  reportItemsReset,
  reportOnboardingMilestone,
  reportSubscriptionItemsGranted,
  reportSubscriptionRevenue,
  reportUserRegisteredBeforeSDKIntegration as reportUserRegisteredBeforeSDKIntegrationCore,
  runSendLoop,
  setConsent as setConsentCore,
  setUserId as setUserIdCore,
  sweepRetiredInstallIds,
} from '@keewano/core';

import { emitInitialEvents } from './initialEvents';
import { defaultPlatformAdapter } from './platformDefaults';
import { resetSceneCursor } from './navigation/sceneCursor';
import { attachInitialEventsTracker, attachTrackers, detachAllTrackers } from './trackerPipeline';
import {
  allocBatchNum,
  clearRuntime,
  drainPreInitQueue,
  getInitPromise,
  getRuntime,
  getRuntimeOrNull,
  isInitialized,
  isInitializing,
  setInitPromise,
  setRuntime,
} from './runtime';
import { BareRNStorageAdapter } from './storage';
import {
  reportButtonClick,
  reportSceneLoaded,
  reportSceneUnloaded,
  reportWindowClose,
  reportWindowOpen,
} from './api/ui';

/** Directory name (relative to the storage adapter root) under which `.kwub` batch files live. */
const BATCHES_DIR = 'keewano';

/**
 * In-flight shutdown promise. `shutdown()` publishes its teardown
 * here so a concurrent second shutdown joins the same teardown
 * instead of double-swapping the dispatcher buffers, and `init()`
 * sequences behind it so a boot requested mid-teardown installs a
 * fresh runtime AFTER the old one is fully cleared (mirroring the
 * reverse sequencing where shutdown awaits an in-flight init).
 */
let activeShutdownPromise: Promise<void> | null = null;

/**
 * Resets requested and not yet complete, counted from the call itself:
 * a `setUserId` made in the same tick as `resetState()` must already see
 * the reset pending, and the runtime it would count on may not exist
 * yet while init is in flight.
 */
let resetsPending = 0;

/**
 * Settles as the latest reset did. A call deferred behind it belongs to
 * the identity that reset creates, so it must not apply after a reset
 * that failed and left the old identity running.
 */
let lastReset: Promise<void> = Promise.resolve();

/**
 * Boot the SDK. Resolves once the runtime is installed and the
 * background send loop has been kicked off. Re-init is tolerated:
 * a duplicate call logs a warning and awaits the in-flight promise.
 * An init requested while a `shutdown()` is still in flight waits
 * for the teardown to finish, then boots fresh - otherwise it would
 * observe the not-yet-cleared runtime, return the stale init
 * promise, and the concluding teardown would kill the session the
 * caller believes it just started. An empty or malformed `apiKey`
 * (surrounding whitespace, control characters, non-ByteString
 * characters) short-circuits with `console.error` so the
 * misconfiguration is visible and the loop never starts.
 */
async function init(config: KeewanoConfig): Promise<void> {
  if (activeShutdownPromise !== null) {
    try {
      await activeShutdownPromise;
    } catch {
      /** Teardown failed but the runtime is cleared; boot fresh anyway. */
    }
  }
  if (isInitialized() || isInitializing()) {
    console.warn('Keewano.init: SDK is already initialized; ignoring re-init.');
    const pending = getInitPromise();
    if (pending !== null) await pending;
    return;
  }
  if (typeof config.apiKey !== 'string' || config.apiKey.trim().length === 0) {
    console.error('Keewano.init: apiKey is empty; SDK will not start the send loop.');
    /**
     * This branch returns BEFORE startInit, so the catch/finally that
     * clears the module-scope scene buffer never runs. Clear it here
     * too: a pre-init `writeSceneCursor` would otherwise survive this
     * failed init and hydrate the next session's cursor on its first
     * read, emitting a phantom SCENE_UNLOADED for a scene this session
     * never loaded.
     */
    resetSceneCursor();
    return;
  }
  /**
   * Reject a malformed apiKey at the boundary instead of letting the
   * send loop discover it: the key travels as the `K-Token` HTTP
   * header, and surrounding whitespace, ASCII control characters, or
   * non-ByteString characters fail the transport's header-value
   * check on every ship attempt, permanently stalling delivery while
   * batches pile up on disk. Same scene-buffer reset as the
   * empty-key branch above (this returns before startInit too).
   */
  if (
    config.apiKey !== config.apiKey.trim() ||
    hasControlChar(config.apiKey) ||
    !isByteString(config.apiKey)
  ) {
    console.error('Keewano.init: invalid apiKey; SDK will not start the send loop.');
    resetSceneCursor();
    return;
  }
  const promise = startInit(config);
  setInitPromise(promise);
  try {
    await promise;
  } catch (err: unknown) {
    /**
     * startInit() rejected (transient storage error, bad platform
     * adapter, critical-path tracker attach failure, etc.). Detach
     * any trackers that did register before the throw - otherwise
     * their listeners leak across a failed init - then reset the
     * tracked init promise + any partial runtime so a later
     * Keewano.init() call can retry cleanly instead of getting stuck
     * awaiting a permanently-failed promise from the previous attempt.
     */
    const partialRuntime = getRuntimeOrNull();
    /**
     * Wrap detach in try/finally so a throwing tracker cleanup cannot
     * skip `clearRuntime()` and leave the SDK stuck in a partial state
     * that a retry could not recover from. The original init failure
     * is still propagated (the throw at the end of the catch).
     */
    try {
      if (partialRuntime !== null) {
        /**
         * Abort the send-loop signal FIRST. In current code `startInit`
         * calls `startSendLoop` as its last step, so an init throw can
         * only land BEFORE the loop kicks off - the abort is a no-op
         * in that path. The call is kept for symmetry with
         * `Keewano.shutdown()` (which also aborts) and as defense
         * against a future refactor that inserts a throwing step
         * after `startSendLoop`: without the abort, the captured
         * runtime in the loop's closure would keep running against
         * a cleared global runtime and race a subsequent init().
         */
        partialRuntime.sendLoopAbort.abort();
        try {
          detachAllTrackers(partialRuntime);
        } catch (error_: unknown) {
          console.error('Keewano.init: failed to detach trackers after init error.', error_);
        }
      }
    } finally {
      clearRuntime();
      /**
       * Drop the module-scope pre-init scene buffer on the failed-init
       * path too. Otherwise a `writeSceneCursor()` from a pre-init
       * render survives `clearRuntime()` and hydrates the runtime
       * cursor of the NEXT (successful) init on its first read,
       * producing a phantom SCENE_UNLOADED for a scene the new
       * session never loaded. Mirrors the equivalent reset in
       * `Keewano.shutdown()` (both teardown paths).
       */
      resetSceneCursor();
    }
    throw err;
  }
}

/**
 * Internal boot sequence. Resolves dependencies (storage, platform,
 * endpoint), loads identifiers + consent from disk, creates the
 * dispatcher, emits the seven init events, and kicks off the
 * background send loop. The loop is fire-and-forget: it runs until
 * shutdown aborts its signal.
 */
async function startInit(config: KeewanoConfig): Promise<void> {
  /** Tag every outbound request as React Native; there is no default. */
  configureSdkPlatform('ReactNative');
  const storage = config.storage ?? new BareRNStorageAdapter();
  const platform = config.platform ?? defaultPlatformAdapter();
  const endpoint = config.endpoint ?? KEEWANO_DEFAULT_BASE_URL;
  const requireUserConsent = resolveRequireUserConsent({
    requireUserConsent: config.requireUserConsent,
    requirePlayerConsent: config.requirePlayerConsent,
    fallback: false,
  });

  /**
   * Identity, consent, and the QA test-user marker live on
   * independent files; load in parallel so cold-start latency is
   * `max(t_id, t_consent, t_tester)` instead of sum.
   */
  const [identifiers, consentState, testUserName, retiredInstallIds] = await Promise.all([
    loadOrInitIdentifiers({ storage }),
    loadOrInitConsentState({ storage, requireUserConsent }),
    loadTestUserName({ storage }),
    loadRetiredInstallIds({ storage }),
  ]);
  await sweepRetiredIdsAgainstDisk({ storage, retired: retiredInstallIds });
  const dataSessionId = uuidToBytes(newUuid());
  const initialTimestamp = Math.floor(Date.now() / 1000);
  const dispatcher = new KEventDispatcher({
    installId: identifiers.installId,
    userId: identifiers.userId,
    dataSessionId,
    initialTimestamp,
  });
  if (testUserName !== null) {
    /**
     * Restore the persisted QA marker so the next batch ship picks
     * it up as `K-Tester` without the host having to re-call
     * `markAsTestUser`. Wrapped because the load layer already
     * validates the persisted value (round-5 hardening), but a
     * future regression or a manually-edited marker file could
     * still feed corrupt input to dispatcher.markAsTestUser which
     * would otherwise throw out of init() and prevent the SDK from
     * booting. Defense-in-depth: silently drop the marker on
     * throw; the host can re-flag via the public API.
     */
    try {
      dispatcher.markAsTestUser(testUserName);
    } catch {
      /** Persisted tester name was corrupted; ignore so init can complete. */
    }
  }
  const customEventSet = config.customEventSet;
  if (customEventSet !== undefined) {
    /**
     * Stamp both batches at construction time so every batch the
     * dispatcher emits - and every swap-on-empty - carries the
     * schema version. `resetForReuse()` deliberately preserves
     * `customEventsVersion`, so the value only needs to be written
     * once per init.
     */
    dispatcher.currentInBatch.customEventsVersion = customEventSet.version;
    dispatcher.currentSendingBatch.customEventsVersion = customEventSet.version;
  }
  const sendLoopAbort = new AbortController();
  const runtime: SdkRuntime = {
    config,
    endpoint,
    storage,
    platform,
    dispatcher,
    installId: identifiers.installId,
    userId: identifiers.userId,
    dataSessionId,
    consentState,
    sendLoopAbort,
    sendLoopPromise: null,
    consentOpChain: Promise.resolve(),
    shuttingDown: false,
    detachFns: [],
    /**
     * Seeded from disk, not from zero: an app relaunched with unsent
     * batches from the prior session would otherwise seal a new batch
     * onto the same `${batchEndTime}_${batchNum}` path within the same
     * second and overwrite it, losing everything that file held.
     */
    nextBatchNum: await seedNextBatchNum({ storage, dir: BATCHES_DIR }),
    onboardingCounters: new Map<string, number>(),
    preSdkInFlight: null,
    lastSceneName: undefined,
    customEventSet,
    retiredInstallIds,
    /**
     * Files are named without a suffix until the first reset, as every
     * install before this version named them; from then on the suffix
     * tells the files of one identity from the next one's.
     */
    batchFilenameSuffix:
      retiredInstallIds.size > 0 ? installIdSuffix(identifiers.installId) : undefined,
  };
  setRuntime(runtime);
  /**
   * Refuse collection at the dispatcher, not at the report layer: the
   * auto-trackers hold the dispatcher directly, so a gate anywhere
   * above them is one an ordinary button press walks straight past.
   * Reading the state through a closure rather than copying it means
   * the gate cannot fall out of step with the consent record.
   */
  dispatcher.setCollectionGate(() => consentGate(runtime.consentState) !== 'delete');
  /**
   * Three-step ordering, preserved on the wire:
   *   1. `attachInitialEventsTracker` emits the canonical APP_LAUNCH /
   *      PLATFORM / ... burst synchronously into the in-batch buffer.
   *   2. `drainPreInitQueue` replays any host `report*` calls that
   *      landed BEFORE init resolved, in arrival order.
   *   3. `attachTrackers` installs the live listener trackers and host
   *      plugins. A plugin (or a NetInfo build that fires its
   *      subscriber synchronously with current state) may emit on
   *      attach - those events MUST land after the host's pre-init
   *      reports, which were chronologically earlier than the plugin
   *      attach.
   */
  attachInitialEventsTracker(runtime);
  drainPreInitQueue();
  attachTrackers(runtime, config);
  startSendLoop(runtime);
}

/**
 * Build and start the send loop against `runtime`. Reads all loop
 * args from runtime fields (storage / dispatcher / endpoint /
 * installId / apiKey via config) and the live `sendLoopAbort` so
 * the loop's signal stays in sync with the runtime's controller.
 * Stashes the resulting promise on `runtime.sendLoopPromise` so
 * `shutdown()` can await it before tearing down.
 *
 * Called from `startInit` on the original boot, and from
 * `applyConsent` when a grant follows a refusal, on a fresh
 * controller: the refusal aborted the previous loop to cancel an
 * in-flight send.
 *
 * Centralizing the loop config here means any future config knob
 * (idleMs, batchesPerCycle, capBytes) lands in one place and a
 * future re-init path can call this helper directly.
 *
 * The loop's own helpers wrap every storage / HTTP call, so the
 * outer promise should never reject under normal operation; the
 * `.catch` is a defensive safety net that swallows regressions
 * instead of surfacing an unhandled-rejection warning.
 */
function startSendLoop(runtime: SdkRuntime): void {
  /**
   * `customEventSet` is spread conditionally because the field is
   * declared optional on `RunSendLoopArgs` and the project is on
   * `exactOptionalPropertyTypes: true` - assigning `undefined` to an
   * `T | undefined` slot trips the compiler.
   */
  runtime.sendLoopPromise = runSendLoop({
    storage: runtime.storage,
    dispatcher: runtime.dispatcher,
    endpoint: runtime.endpoint,
    apiKey: runtime.config.apiKey,
    installId: runtime.installId,
    /** The runtime is read per batch: a reset changes its identity under a restarted loop. */
    installIdForBatch: (_batch, path) =>
      installIdForFile({ path, retired: runtime.retiredInstallIds, current: runtime.installId }),
    getConsent: () => getRuntime().consentState,
    getNextBatchNum: () => allocBatchNum(getRuntime()),
    signal: runtime.sendLoopAbort.signal,
    batchesDir: BATCHES_DIR,
    ...(runtime.batchFilenameSuffix === undefined
      ? {}
      : { filenameSuffix: runtime.batchFilenameSuffix }),
    ...(runtime.customEventSet === undefined ? {} : { customEventSet: runtime.customEventSet }),
    ...(runtime.config.getExtraHeaders === undefined
      ? {}
      : { getExtraHeaders: runtime.config.getExtraHeaders }),
  }).catch(() => {
    /** Defensive; loop body already catches every expected throw. */
  });
}

/**
 * Wind down the SDK. Ordering matters: abort the loop first, await
 * its exit so the dispatcher is no longer racing a live tick, then
 * flush any in-memory events to disk, then detach trackers, then
 * clear the runtime singleton. Idempotent - shutdown without a
 * prior init is a no-op, and a shutdown requested while another is
 * already in flight joins that teardown instead of running a second
 * one (two concurrent teardowns would double-swap the dispatcher
 * and corrupt the sending batch's slice views).
 *
 * Persisting in-memory events on shutdown (instead of dropping them
 * with the dispatcher) is what keeps the last events of a session
 * from being lost when the host quits.
 */
async function shutdown(): Promise<void> {
  if (activeShutdownPromise !== null) {
    return activeShutdownPromise;
  }
  const promise = performShutdown();
  activeShutdownPromise = promise;
  try {
    await promise;
  } finally {
    activeShutdownPromise = null;
  }
}

/** The actual teardown sequence behind {@link shutdown}'s re-entrancy guard. */
async function performShutdown(): Promise<void> {
  /**
   * If an init() is in flight, wait for it to install the runtime
   * (or fail) before reading state. Otherwise shutdown can return
   * early while startInit() finishes asynchronously, leaving the
   * send loop running after teardown was already requested.
   */
  const pending = getInitPromise();
  if (pending !== null) {
    try {
      await pending;
    } catch {
      /** Init rejected; nothing was installed so there is nothing to tear down. */
    }
  }
  const runtime = getRuntimeOrNull();
  if (runtime === null) {
    /**
     * Even with no runtime to tear down, the module-scope pre-init
     * scene buffer may still hold a stale `writeSceneCursor` value
     * from a pre-init render. Clear it so the next init() does not
     * observe a leftover that would emit a phantom SCENE_UNLOADED
     * on the first nav transition.
     */
    resetSceneCursor();
    return;
  }
  /**
   * Teardown joins the consent chain: a consent call queued before the
   * shutdown finishes first, so the loop it may restart is aborted
   * here, and one queued after it finds the runtime cleared and starts
   * nothing.
   */
  runtime.shuttingDown = true;
  const teardown = runtime.consentOpChain
    .catch(() => undefined)
    .then(() => teardownRuntime(runtime));
  runtime.consentOpChain = teardown;
  await teardown;
}

async function teardownRuntime(runtime: SdkRuntime): Promise<void> {
  runtime.sendLoopAbort.abort();
  if (runtime.sendLoopPromise !== null) {
    await runtime.sendLoopPromise;
  }
  /**
   * The send loop's last `waitForSignal` may have armed the dispatcher's
   * idle timer (up to 30s). Aborting the loop wins its own race but does
   * not reach into the dispatcher to clear that timer, so without this
   * call the dispatcher and both batch buffers stay reachable until the
   * timer fires. Cancel it now that the loop has provably exited.
   */
  runtime.dispatcher.cancelPendingWait();
  /**
   * Wait for the one-shot pre-SDK registration to finish before the
   * final flush. The flow does an async `isPreSdkRegistered` read,
   * then `markPreSdkRegistered` write, then `addEventDateTime` on
   * the dispatcher. If shutdown landed in the middle, the marker
   * would be written to disk but the event would never reach a live
   * dispatcher (runtime gets cleared in the finally below), so the
   * one-shot slot would be burned with no wire output - permanently
   * losing the registration. Best-effort catch: a rejection here is
   * already documented as a no-op on the next launch.
   */
  if (runtime.preSdkInFlight !== null) {
    try {
      await runtime.preSdkInFlight;
    } catch {
      /** Best-effort: the one-shot pre-SDK registration failed before teardown. */
    }
  }
  /**
   * Honour the same consent gate the send loop applies: if the user
   * has revoked consent, the in-memory events MUST be dropped on
   * shutdown instead of getting one last chance to land on disk.
   * Otherwise denied-consent data would persist across the kill /
   * relaunch boundary.
   *
   * Wrapped in try / finally so the tracker detach + runtime
   * cleanup ALWAYS run, even if persistAccumulatedBatch ever
   * regresses and throws. A half-shutdown state (loop aborted but
   * trackers still attached, runtime still set) would otherwise
   * leak listeners and block a clean re-init.
   */
  try {
    await flushOrDropOnShutdown(runtime);
  } finally {
    detachAllTrackers(runtime);
    clearRuntime();
    /**
     * Drop the module-scope pre-init scene buffer too. Without this,
     * a pre-init `writeSceneCursor` that landed in the buffer (and
     * was already hydrated into the runtime's cursor on the first
     * post-init read) could survive `clearRuntime()` if a later
     * pre-shutdown nav write re-populated the buffer - leaking a
     * stale name into the next session's first transition.
     */
    resetSceneCursor();
  }
}

/**
 * Apply the consent gate to the in-memory + on-disk state at shutdown.
 * Denied consent drops the in-memory buffers AND deletes any .kwub
 * files the loop already persisted, so revoked consent leaves nothing
 * behind across the kill / relaunch boundary. Granted consent runs the
 * final persist of in-memory events instead.
 *
 * Best-effort cleanup on the denied path: listing or per-file delete
 * failures fall through silently and the next launch's send-loop
 * cleanup pass picks them up.
 */
async function flushOrDropOnShutdown(runtime: SdkRuntime): Promise<void> {
  if (consentGate(runtime.consentState) === 'delete') {
    /**
     * Isolate the two resets so a throw from the in-batch reset
     * does NOT skip the sending-batch reset (which would leave
     * denied-consent data in the other in-memory buffer). The
     * first reset error is captured and rethrown only AFTER
     * deleteQueuedBatches has run, so the on-disk cleanup
     * cannot be skipped by a tangled in-memory buffer either.
     * The rethrown error propagates to the outer try / finally
     * in shutdown so trackers detach and the runtime clears.
     */
    await purgeRevokedData({
      dispatcher: runtime.dispatcher,
      deleteQueued: () => deleteQueuedBatches(runtime),
    });
    return;
  }
  await persistAccumulatedBatch({
    storage: runtime.storage,
    dispatcher: runtime.dispatcher,
    dir: BATCHES_DIR,
    allocBatchNum: () => allocBatchNum(runtime),
    ...(runtime.batchFilenameSuffix === undefined
      ? {}
      : { filenameSuffix: runtime.batchFilenameSuffix }),
  });
}

/**
 * Best-effort delete every `.kwub` file under `BATCHES_DIR`. Listing
 * and per-file delete errors are swallowed so a transient storage
 * failure cannot block shutdown; the next launch's send-loop sweep
 * picks up anything left behind.
 */
async function deleteQueuedBatches(runtime: SdkRuntime): Promise<void> {
  try {
    const files = await listBatches({ storage: runtime.storage, dir: BATCHES_DIR });
    for (const file of files) {
      try {
        await deleteBatch({ storage: runtime.storage, path: file.path });
      } catch {
        /** Per-file failure; skip and let the next launch retry. */
      }
    }
  } catch {
    /** Listing failed (permissions / I/O); next launch will retry. */
  }
}

/** `true` when {@link init} has resolved at least once and `shutdown` has not run since. */
function isReady(): boolean {
  return isInitialized();
}

/**
 * Transition the consent state machine. Persists the new state.
 * No event is emitted into the dispatcher stream - consent is
 * dispatcher-private state, not a wire event.
 */
async function setUserConsent(granted: boolean): Promise<void> {
  const pending = getInitPromise();
  if (pending !== null) await pending;
  const runtime = getRuntime();
  if (runtime.shuttingDown) throw new Error('Keewano.setUserConsent: shutdown in progress');
  /**
   * One call at a time per runtime, and `shutdown` joins the same
   * chain. Core serializes only the record; the abort, purge and
   * restart in `applyConsent` would otherwise interleave: a grant
   * finishing during a refusal's purge would restart the loop that the
   * refusal then forgets, and the purge would wipe the events reported
   * after that grant.
   */
  const op = runtime.consentOpChain
    .catch(() => undefined)
    .then(() => applyConsent({ runtime, granted }));
  runtime.consentOpChain = op;
  return op;
}

async function applyConsent({ runtime, granted }: ApplyConsentArgs): Promise<void> {
  const next = await setConsentCore({
    storage: runtime.storage,
    current: runtime.consentState,
    granted,
  });
  runtime.consentState = next;
  /**
   * Privacy gap regression: revoking consent used to only flip the
   * in-memory state machine and leave the cleanup to the send loop's
   * next iteration. That left a window where:
   *   - accumulated in-memory events sat in `currentInBatch` /
   *     `currentSendingBatch`
   *   - queued `.kwub` files sat on disk
   *   - an already-issued `sendBatch` POST kept running and could
   *     deliver data AFTER the revoke returned
   * until the next loop tick (up to `idleMs`) or until `shutdown()`.
   * Purge both layers AND abort the in-flight send the moment the
   * gate flips to `'delete'` so the privacy promise is observable
   * as soon as the call returns. The loop is not restarted here: with
   * the gate at `'delete'` it would only spin; a later grant restarts
   * it (below). Best-effort: reset throws cannot mask the disk
   * cleanup; a disk failure is handled internally by
   * `deleteQueuedBatches`.
   */
  if (consentGate(next) === 'delete') {
    /**
     * Abort the live loop first: that cancels any in-flight
     * `sendBatch` via the shared signal so an already-issued POST
     * does not race the cleanup. Wait for the loop to exit so the
     * dispatcher is no longer racing us before resetting buffers.
     */
    runtime.sendLoopAbort.abort();
    if (runtime.sendLoopPromise !== null) {
      await runtime.sendLoopPromise;
    }
    /**
     * The aborted loop leaves its wait registered on the dispatcher;
     * the loop a later grant builds would find it there and back off
     * for a whole idle window before its first persist.
     */
    runtime.dispatcher.cancelPendingWait();
    try {
      await purgeRevokedData({
        dispatcher: runtime.dispatcher,
        deleteQueued: () => deleteQueuedBatches(runtime),
      });
    } catch {
      /** Best-effort buffer reset; the disk delete inside the purge handles its own failures. */
    }
    /**
     * Null out `sendLoopPromise` so a subsequent `shutdown()` no-ops
     * the await, and so the grant path below can tell that the loop
     * is gone.
     */
    runtime.sendLoopPromise = null;
  }
  /**
   * A grant after a refusal finds the loop the refusal stopped. It is
   * rebuilt on a fresh controller, as the aborted one cannot be reused.
   * The runtime check and the start run in one synchronous step after
   * the last await: a `shutdown()` that ran meanwhile has cleared the
   * runtime, and a loop built against a cleared runtime would spin
   * with no abort signal ever firing.
   */
  if (
    consentGate(next) === 'send' &&
    runtime.sendLoopPromise === null &&
    getRuntimeOrNull() === runtime
  ) {
    runtime.sendLoopAbort = new AbortController();
    startSendLoop(runtime);
  }
}

/**
 * The single facade end users interact with. Implements
 * {@link KeewanoApi}; the method surface is described in that
 * interface's header documentation.
 */
/**
 * The first 16 hex characters of the install id, the filename suffix
 * of the batches sealed under it. Derived rather than drawn, so a
 * relaunch names its files like the launch before it did.
 */
function installIdSuffix(installId: Uint8Array): string {
  return uuidBytesToString(installId).replaceAll('-', '').slice(0, 16);
}

/**
 * Drop the retired-ids entries whose files have all shipped. A listing
 * that fails sweeps nothing: an entry dropped while its files are still
 * there would ship them under the wrong install id.
 */
async function sweepRetiredIdsAgainstDisk({
  storage,
  retired,
}: SweepRetiredIdsAgainstDiskArgs): Promise<void> {
  let files;
  try {
    files = await listBatches({ storage, dir: BATCHES_DIR });
  } catch {
    return;
  }
  await sweepRetiredInstallIds({
    storage,
    retired,
    present: files.map((file) => file.filenameSuffix ?? ''),
  });
}

/**
 * The suffixes the retiring identity's files carry: the one it writes
 * now, plus every suffix on disk the record does not know yet. The
 * files of one identity do not all carry one suffix, because a launch
 * that finds the record empty writes none while an earlier launch of
 * the same identity wrote the install id's; files the record knows
 * belong to earlier identities and are left to them. A listing that
 * fails fails the reset before anything is written: a file it could not
 * see may be this identity's under another suffix.
 */
async function suffixesToRetire(runtime: SdkRuntime): Promise<string[]> {
  const suffixes = new Set([runtime.batchFilenameSuffix ?? '']);
  const files = await listBatches({ storage: runtime.storage, dir: BATCHES_DIR });
  for (const file of files) suffixes.add(file.filenameSuffix ?? '');
  return [...suffixes];
}

/**
 * Continue as a new install with no user, for an app whose user logged
 * out: the next user must not join the old install id. What the old
 * identity collected is sealed and persisted under it first, and its
 * files on disk are tied to it, so they still ship under the old install
 * and user ids. Then a fresh pair is persisted, a new data session
 * starts with the launch events, and the loop restarts under the new
 * identity. The pre-SDK registration marker, the onboarding milestone
 * counters and the scene cursor go with the old install; the consent
 * record and the QA test-user marker stay.
 *
 * Resolves once the new identity is on disk and running. Waits for an
 * in-flight init, is serialized with consent changes and shutdown, and
 * rejects before init or during shutdown. A `setUserId` or a pre-SDK
 * registration made while it is in progress waits for it and applies
 * to the new identity.
 */
async function resetState(): Promise<void> {
  resetsPending += 1;
  const reset = queueReset().finally(() => {
    resetsPending -= 1;
  });
  lastReset = reset;
  /** Handled here as well, so a host that drops the returned promise sees no unhandled rejection. */
  reset.catch(() => undefined);
  return reset;
}

async function queueReset(): Promise<void> {
  const pending = getInitPromise();
  if (pending !== null) await pending;
  const runtime = getRuntime();
  if (runtime.shuttingDown) throw new Error('Keewano.resetState: shutdown in progress');
  const op = runtime.consentOpChain.catch(() => undefined).then(() => applyReset(runtime));
  runtime.consentOpChain = op;
  return op;
}

/**
 * The loop is stopped before anything changes hands, so no send in
 * flight can pair the old files with the new install id. The files on
 * disk are tied to the old identity and the fresh pair is written while
 * reports keep landing in the old in-batch; then that batch is sealed
 * and the identity switched in one synchronous step, so every report
 * made before the switch ships under the old identity and the new
 * session cannot open with anything but APP_LAUNCH. Nothing that can
 * fail sits between the fresh pair reaching the disk and the switch.
 * The loop comes back whatever happened in between: a reset that failed
 * half-way leaves the old identity running rather than an SDK that
 * never ships again.
 */
async function applyReset(runtime: SdkRuntime): Promise<void> {
  runtime.sendLoopAbort.abort();
  if (runtime.sendLoopPromise !== null) {
    await runtime.sendLoopPromise;
  }
  runtime.dispatcher.cancelPendingWait();
  if (runtime.preSdkInFlight !== null) {
    try {
      await runtime.preSdkInFlight;
    } catch {
      /** Its own caller saw the failure; the marker is cleared below either way. */
    }
  }
  try {
    await retireInstallId({
      storage: runtime.storage,
      retired: runtime.retiredInstallIds,
      installId: runtime.installId,
      suffixes: await suffixesToRetire(runtime),
    });
    await clearPreSdkMarker({ storage: runtime.storage });
    const fresh = createFreshIdentifiers();
    await persistIdentifiers({ storage: runtime.storage, identifiers: fresh });
    await sealAndSwitch({ runtime, identifiers: fresh });
  } finally {
    restartSendLoop(runtime);
  }
}

/**
 * Seal what the old identity collected and switch inside the seal: the
 * persist swaps the in-batch out and runs the switch before its write,
 * so the sealed batch goes to disk under the old identity's suffix and
 * numbering while the in-batch already runs under the new one. A
 * refused consent has nothing to seal: the buffers are purged and the
 * switch runs at once.
 */
async function sealAndSwitch({ runtime, identifiers }: SwitchIdentityArgs): Promise<void> {
  if (consentGate(runtime.consentState) === 'delete') {
    await purgeRevokedData({
      dispatcher: runtime.dispatcher,
      deleteQueued: () => deleteQueuedBatches(runtime),
    });
    switchIdentity({ runtime, identifiers });
    return;
  }
  let next = runtime.nextBatchNum;
  const suffix = runtime.batchFilenameSuffix;
  await persistAccumulatedBatch({
    storage: runtime.storage,
    dispatcher: runtime.dispatcher,
    dir: BATCHES_DIR,
    allocBatchNum: () => {
      const n = next;
      next += 1;
      return n;
    },
    ...(suffix === undefined ? {} : { filenameSuffix: suffix }),
    afterSwap: () => switchIdentity({ runtime, identifiers }),
  });
}

/** The in-memory switch, in one synchronous step: no report can land between its lines. */
function switchIdentity({ runtime, identifiers }: SwitchIdentityArgs): void {
  const dataSessionId = uuidToBytes(newUuid());
  runtime.dispatcher.resetIdentity({ installId: identifiers.installId, dataSessionId });
  runtime.installId = identifiers.installId;
  runtime.userId = identifiers.userId;
  runtime.dataSessionId = dataSessionId;
  runtime.batchFilenameSuffix = installIdSuffix(identifiers.installId);
  runtime.nextBatchNum = 0;
  runtime.onboardingCounters.clear();
  resetSceneCursor();
  runtime.dispatcher.setFrameTimestamp(Math.floor(Date.now() / 1000));
  emitInitialEvents({ dispatcher: runtime.dispatcher, platform: runtime.platform });
}

/**
 * Bring the loop back after a reset, unless a refused consent stopped
 * it: that stop is the refusal's, and only a later grant undoes it.
 */
function restartSendLoop(runtime: SdkRuntime): void {
  if (consentGate(runtime.consentState) === 'delete') {
    runtime.sendLoopPromise = null;
    return;
  }
  runtime.sendLoopAbort = new AbortController();
  startSendLoop(runtime);
}

/**
 * A user id handed in while a reset is pending belongs to the identity
 * the reset creates, so the call waits for it; applied at once, it
 * would stamp the old user's last events with the next user and be
 * discarded by the reset. A validation failure on that path is logged
 * rather than thrown, since the caller's frame is gone.
 */
function setUserId(userId: string | bigint): void {
  if (resetsPending === 0) {
    setUserIdCore(userId);
    return;
  }
  lastReset
    .then(() => {
      setUserIdCore(userId);
    })
    .catch((err: unknown) => {
      console.error('Keewano.setUserId: not applied after the reset.', err);
    });
}

/** Same rule as `setUserId`: a registration date reported during a reset is the next user's. */
function reportUserRegisteredBeforeSDKIntegration(date: Date): Promise<void> {
  if (resetsPending === 0) {
    return reportUserRegisteredBeforeSDKIntegrationCore(date);
  }
  return lastReset.then(() => reportUserRegisteredBeforeSDKIntegrationCore(date));
}

const Keewano: KeewanoApi = {
  init,
  shutdown,
  isReady,
  getInstallId,
  setUserId,
  resetState,
  setUserConsent,
  markAsTestUser,
  reportUserRegisteredBeforeSDKIntegration,
  reportButtonClick,
  reportWindowOpen,
  reportWindowClose,
  reportSceneLoaded,
  reportSceneUnloaded,
  reportOnboardingMilestone,
  reportABTestGroupAssignment,
  reportInAppPurchase,
  reportInAppPurchaseItemsGranted,
  reportAdOffered,
  reportAdRevenue,
  reportAdItemsGranted,
  reportSubscriptionRevenue,
  reportSubscriptionItemsGranted,
  reportItemsExchange,
  reportItemsReset,
  reportInstallCampaign,
  reportGameLanguage,
  reportCustomEvent,
  logError,
};

export type { KeewanoApi } from './types/keewano';
export { Keewano };
