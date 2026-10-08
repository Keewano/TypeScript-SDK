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

export type { ResolveWindowMsArgs };
