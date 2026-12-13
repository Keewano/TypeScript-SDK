/**
 * Ingress throttling, shared by both transports: which statuses mean
 * "slow down", and how long a throttled response asks the SDK to wait.
 * The names match the other Keewano SDKs so the behavior greps the same
 * everywhere.
 */

/**
 * Statuses that mean "slow down": the gateway answers its rate limits
 * with 429, and the ingress sheds load with 503. The batch itself is
 * fine, so it stays queued and is retried once the wait has passed.
 */
const THROTTLE_STATUS: ReadonlySet<number> = new Set([429, 503]);

/** Floor of an honored `Retry-After`, so a `0` cannot turn into a tight retry loop. */
const MIN_RETRY_AFTER_MS = 1_000;

/** Ceiling of an honored `Retry-After`, so one wrong or hostile header cannot stop uploads for hours. */
const MAX_RETRY_AFTER_MS = 300_000;

/** Each wait is stretched by a random 0-20 %, so clients throttled together do not retry in lockstep. */
const RETRY_AFTER_JITTER = 0.2;

/** Delta-seconds: ASCII digits only (`\d` is ASCII without the `u` flag), no sign, decimal point or HTTP-date. */
const DELTA_SECONDS = /^\d+$/;

/**
 * How long to hold uploads after a throttled response, from its
 * `Retry-After` header: delta-seconds clamped to
 * `MIN_RETRY_AFTER_MS`-`MAX_RETRY_AFTER_MS`, plus up to
 * `RETRY_AFTER_JITTER` of random jitter.
 *
 * @returns The wait in ms, or `null` for a missing header, an
 *   HTTP-date, or anything else that is not a non-negative integer;
 *   the send loop then waits its idle interval. Never throws.
 */
function computeThrottleWaitMs(header: string | null): number | null {
  if (header === null) return null;
  const seconds = header.trim();
  if (!DELTA_SECONDS.test(seconds)) return null;
  /** A digit string too long for a double parses to `Infinity`, which the clamp caps. */
  const waitMs = Math.min(Math.max(Number(seconds) * 1000, MIN_RETRY_AFTER_MS), MAX_RETRY_AFTER_MS);
  /** Jitter only spreads retries out, so a non-cryptographic generator is enough. */
  const jitter = Math.random() * RETRY_AFTER_JITTER; // NOSONAR
  return Math.floor(waitMs * (1 + jitter));
}

/**
 * Call `onThrottled` with the `Retry-After` wait when `response` is a
 * 429 or 503, so a call that resolves a plain failure can still tell
 * its caller the server asked it to slow down. Never throws.
 */
function reportThrottle(
  response: Response,
  onThrottled: ((throttleWaitMs: number | null) => void) | undefined,
): void {
  if (THROTTLE_STATUS.has(response.status)) {
    onThrottled?.(computeThrottleWaitMs(response.headers.get('Retry-After')));
  }
}

export {
  computeThrottleWaitMs,
  MAX_RETRY_AFTER_MS,
  MIN_RETRY_AFTER_MS,
  reportThrottle,
  RETRY_AFTER_JITTER,
  THROTTLE_STATUS,
};
