/**
 * Resolution of the per-user buffering limits. Each has a default a
 * host can live with, so a bad value is reported and replaced rather
 * than failing init: analytics configuration is never worth a crash.
 */

import type { ResolveWindowMsArgs } from '../../types/userLimits';

import { MAX_TIMER_MS } from './within';

const DEFAULT_MAX_USERS = 10_000;
const DEFAULT_USER_IDLE_MS = 30_000;
const DEFAULT_FLUSH_INTERVAL_MS = 30_000;

/**
 * How many users may hold an event queue at once. A positive integer.
 */
function resolveMaxUsers(configured: number | undefined): number {
  if (configured === undefined) return DEFAULT_MAX_USERS;
  if (!Number.isInteger(configured) || configured < 1) {
    console.error('Keewano.init: maxUsers must be a positive integer.');
    return DEFAULT_MAX_USERS;
  }
  return configured;
}

/**
 * A time window: a positive whole number of milliseconds within what a
 * timer can honour.
 */
function resolveWindowMs({ name, configured, fallback }: ResolveWindowMsArgs): number {
  if (configured === undefined) return fallback;
  if (!Number.isInteger(configured) || configured < 1) {
    console.error(`Keewano.init: ${name} must be a positive whole number of milliseconds.`);
    return fallback;
  }
  if (configured > MAX_TIMER_MS) {
    console.error(
      `Keewano.init: ${name} above ${String(MAX_TIMER_MS)} ms cannot be honoured; using the default.`,
    );
    return fallback;
  }
  return configured;
}

/** How long a user may be silent before the queue is sealed and the user forgotten. */
function resolveUserIdleMs(configured: number | undefined): number {
  return resolveWindowMs({ name: 'userIdleMs', configured, fallback: DEFAULT_USER_IDLE_MS });
}

/** How long an event may wait in a queue while its user stays active. */
function resolveFlushIntervalMs(configured: number | undefined): number {
  return resolveWindowMs({
    name: 'flushIntervalMs',
    configured,
    fallback: DEFAULT_FLUSH_INTERVAL_MS,
  });
}

export {
  DEFAULT_FLUSH_INTERVAL_MS,
  DEFAULT_MAX_USERS,
  DEFAULT_USER_IDLE_MS,
  resolveFlushIntervalMs,
  resolveMaxUsers,
  resolveUserIdleMs,
};
