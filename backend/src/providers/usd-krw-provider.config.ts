/**
 * `TIINGO_FX_ENABLED` (default false): Tiingo FX Interbank becomes the primary
 * USD/KRW source and Korea EXIM its daily-notice backup. Off = the previous
 * behavior exactly (Korea EXIM, then ExchangeRate-API, by capturedAt), which
 * is also the rollback. Independent of `TIINGO_ENABLED` (US equities); only
 * `TIINGO_API_TOKEN` is shared. Startup validation rejects any other value
 * and a missing token (env-validation.ts).
 */
export function tiingoFxEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const value = env.TIINGO_FX_ENABLED?.trim() || 'false';
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  // @diagnosticSurface internal: Startup rejects invalid fixed provider configuration before serving requests.
  throw new Error('TIINGO_FX_ENABLED must be true or false');
}
