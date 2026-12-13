/**
 * Args bag for `resolveWindowMs`.
 *
 * name - The config field, named in the message when the value is refused.
 * configured - The host's value, if any.
 * fallback - What is used when nothing, or nothing usable, was given.
 */

interface ResolveWindowMsArgs {
  name: string;
  configured: number | undefined;
  fallback: number;
}

/**
 * A limit renamed from its user spelling, as `init` was given it.
 *
 * value - The value under the current name, if any.
 * deprecated - The value under the deprecated user name, if any.
 */
interface RenamedLimit {
  value: number | undefined;
  deprecated: number | undefined;
}

export type { RenamedLimit, ResolveWindowMsArgs };
