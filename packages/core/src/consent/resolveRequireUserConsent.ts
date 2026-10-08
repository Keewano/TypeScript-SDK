import type { ResolveRequireUserConsentArgs } from './types/resolveRequireUserConsent';

/**
 * Resolve the consent-gate option of a platform config. The
 * `requireUserConsent` option wins whenever it is set, silently, so a
 * host may pass both names to stay compatible with older SDK
 * versions. The deprecated `requirePlayerConsent` alone is still
 * honoured and logs a warning. With neither set, the platform
 * `fallback` applies.
 *
 * Exists only to carry the deprecated alias and goes away with it.
 */
function resolveRequireUserConsent(args: ResolveRequireUserConsentArgs): boolean {
  const { requireUserConsent, requirePlayerConsent, fallback } = args;
  if (requireUserConsent !== null && requireUserConsent !== undefined) {
    return requireUserConsent;
  }
  if (requirePlayerConsent !== null && requirePlayerConsent !== undefined) {
    console.warn('Keewano.init: requirePlayerConsent is deprecated; use requireUserConsent.');
    return requirePlayerConsent;
  }
  return fallback;
}

export { resolveRequireUserConsent };
