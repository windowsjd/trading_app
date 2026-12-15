/**
 * Document versions of the current signup screen (docs/auth-api-contract.md).
 * Signup must send `ageConfirmed: true`, `termsAgreed: true` with exactly
 * CURRENT_TERMS_VERSION and `privacyAgreed: true` with one of
 * ACCEPTED_PRIVACY_VERSIONS. The two documents are versioned independently:
 * when one changes, raise its constant together with the app's matching value
 * (frontend/src/constants/legal.ts).
 *
 * A version names a document text (the revision label of the published page);
 * it is not shown in the app as an effective date.
 */
export const CURRENT_TERMS_VERSION = '2026-10-20';

/**
 * 2026-12-15.2 adds Meta's privacy contact portal. Signup also accepts the
 * earlier revisions, recording the version the installed app showed.
 * Drop a previous version only once no supported app shows it any more.
 */
export const CURRENT_PRIVACY_VERSION = '2026-12-15.2';
export const ACCEPTED_PRIVACY_VERSIONS: readonly string[] = [
  CURRENT_PRIVACY_VERSION,
  '2026-12-15',
  '2026-11-21',
  '2026-10-20',
];
