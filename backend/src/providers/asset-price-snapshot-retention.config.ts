/** The normal pace. Anything above it is a temporary, explicit setting. */
const NORMAL_INTERVAL_SECONDS = 300;
const NORMAL_ROWS_PER_RUN = 20_000;

/** Scheduled asset price snapshot retention (P1, 2026-10-16). Off unless
 * ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED is exactly "true": turning it on in
 * production starts deleting the existing backlog, which is an approved step.
 * The retention is the product policy, 2 days = 48 hours to the millisecond
 * (14 days until 2026-12-30); the job never keeps less. */
export function assetPriceSnapshotRetentionConfig(
  env: NodeJS.ProcessEnv = process.env,
) {
  const enabled = env.ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED ?? 'false';
  if (!['true', 'false'].includes(enabled))
    // @diagnosticSurface internal: Startup validation collects this fixed configuration error before the server accepts requests.
    throw new Error(
      'ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED must be true or false',
    );
  const integer = (
    name: string,
    fallback: number,
    min: number,
    max: number,
  ) => {
    const value = env[name] === undefined ? fallback : Number(env[name]);
    if (!Number.isSafeInteger(value) || value < min || value > max)
      // @diagnosticSurface internal: Startup validation collects this fixed configuration error before the server accepts requests.
      throw new Error(`${name} must be an integer from ${min} to ${max}`);
    return value;
  };
  const batchSize = integer(
    'ASSET_PRICE_SNAPSHOT_RETENTION_BATCH_SIZE',
    1000,
    1,
    10000,
  );
  const maxBatches = integer(
    'ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES',
    20,
    1,
    1000,
  );
  // At least twice the run limit, so the job rests half of the time.
  const intervalSeconds = integer(
    'ASSET_PRICE_SNAPSHOT_RETENTION_INTERVAL_SECONDS',
    NORMAL_INTERVAL_SECONDS,
    120,
    3600,
  );
  /** Per run at most this many rows are examined (and so at most that many
   * deleted) across all assets, kept rows included. A failed batch was rolled
   * back and does not count; its one retry and the run time bound it. */
  const maxRowsPerRun = maxBatches * batchSize;
  return {
    enabled: enabled === 'true',
    retentionDays: integer('ASSET_PRICE_SNAPSHOT_RETENTION_DAYS', 2, 2, 3650),
    batchSize,
    maxBatches,
    maxRowsPerRun,
    intervalMs: intervalSeconds * 1000,
    /** No new batch starts after this long; each statement has a 5 s timeout. */
    maxRunMs: 60000,
    /** Faster than the normal pace: meant for a backlog, not to stay on. */
    boosted:
      intervalSeconds < NORMAL_INTERVAL_SECONDS ||
      maxRowsPerRun > NORMAL_ROWS_PER_RUN,
  };
}
