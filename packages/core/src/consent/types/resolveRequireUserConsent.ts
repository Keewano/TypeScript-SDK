/**
 * Args bag for `resolveRequireUserConsent`.
 *
 * requireUserConsent - The host's `requireUserConsent` option as
 *   given. `null` and `undefined` both mean "not set".
 * requirePlayerConsent - The host's deprecated `requirePlayerConsent`
 *   option as given. `null` and `undefined` both mean "not set".
 * fallback - The platform default used when neither option is set.
 */
interface ResolveRequireUserConsentArgs {
  requireUserConsent: boolean | null | undefined;
  requirePlayerConsent: boolean | null | undefined;
  fallback: boolean;
}

export type { ResolveRequireUserConsentArgs };
