/**
 * Resolution of the per-entity buffering limits. Each has a default a
 * host can live with, so a bad value is reported and replaced rather
 * than failing init: analytics configuration is never worth a crash.
 */

import type { RenamedLimit, ResolveWindowMsArgs } from '../../types/entityLimits';

import { MAX_TIMER_MS } from './within';

const DEFAULT_MAX_ENTITIES = 10_000;
const DEFAULT_ENTITY_IDLE_MS = 30_000;
const DEFAULT_FLUSH_INTERVAL_MS = 30_000;

/**
 * The value and the config key it came from, for a limit that also has a
 * deprecated user spelling: the current name wins when both are set, and
 * a refusal names the key the host actually wrote.
 */
function pickRenamed(
  { value, deprecated }: RenamedLimit,
  names: readonly [current: string, deprecated: string],
): { name: string; configured: number | undefined } {
  if (value === undefined && deprecated !== undefined) {
    return { name: names[1], configured: deprecated };
  }
  return { name: names[0], configured: value };
}

/**
 * How many entities may hold an event queue at once. A positive integer.
 */
function resolveMaxEntities(limit: RenamedLimit): number {
  const { name, configured } = pickRenamed(limit, ['maxEntities', 'maxUsers']);
  if (configured === undefined) return DEFAULT_MAX_ENTITIES;
  if (!Number.isInteger(configured) || configured < 1) {
    console.error(`Keewano.init: ${name} must be a positive integer.`);
    return DEFAULT_MAX_ENTITIES;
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

/** How long an entity may be silent before the queue is sealed and the entity forgotten. */
function resolveEntityIdleMs(limit: RenamedLimit): number {
  const { name, configured } = pickRenamed(limit, ['entityIdleMs', 'userIdleMs']);
  return resolveWindowMs({ name, configured, fallback: DEFAULT_ENTITY_IDLE_MS });
}

/** How long an event may wait in a queue while its entity stays active. */
function resolveFlushIntervalMs(configured: number | undefined): number {
  return resolveWindowMs({
    name: 'flushIntervalMs',
    configured,
    fallback: DEFAULT_FLUSH_INTERVAL_MS,
  });
}

export {
  DEFAULT_FLUSH_INTERVAL_MS,
  DEFAULT_MAX_ENTITIES,
  DEFAULT_ENTITY_IDLE_MS,
  resolveFlushIntervalMs,
  resolveMaxEntities,
  resolveEntityIdleMs,
};
