/**
 * Read-only status of the asset price snapshot retention for operators: what
 * it deleted in the last 24 hours, whether the backlog shrinks, which assets
 * stand still and why. It changes nothing and has no option that would.
 *
 * It reads the recorded runs of the last 25 hours (ops_job_runs), one small
 * row per asset (asset_price_snapshot_retention_states) and the size and the
 * planner's row estimate of the snapshot table. It never counts or scans the
 * snapshots, so it is safe to repeat. DATABASE_URL is read from the
 * environment only and is never printed.
 *
 *   DATABASE_URL=... pnpm tsx scripts/asset-price-snapshot-retention-status.ts
 */
import { PrismaService } from '../src/prisma/prisma.service';
import {
  retentionStatus,
  type RetentionAsset,
  type RetentionRun,
} from './lib/asset-price-snapshot-retention-status';

async function main() {
  const prisma = new PrismaService();
  try {
    await prisma.$connect();
    const status = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`SET LOCAL statement_timeout = '5s'`;
      const [{ now }] = await tx.$queryRaw<
        Array<{ now: Date }>
      >`SELECT clock_timestamp() AS now`;
      const runs = await tx.$queryRaw<RetentionRun[]>`
        SELECT r.status::text AS status, r.started_at AS "startedAt",
          r.duration_ms AS "durationMs", r.result_json AS result
        FROM ops_job_runs r
        WHERE r.job_name = 'asset_price_snapshot_retention'
          AND r.started_at >= ${new Date(now.getTime() - 25 * 3_600_000)}
        ORDER BY r.started_at DESC
        LIMIT 1000`;
      const assets = await tx.$queryRaw<RetentionAsset[]>`
        SELECT a.symbol, s.cursor_effective_at AS "cursorEffectiveAt",
          s.sweep_completed AS "sweepCompleted", s.last_swept_at AS "lastSweptAt",
          s.consecutive_failures AS "consecutiveFailures",
          s.last_failure_kind AS "lastFailureKind",
          s.last_failed_at AS "lastFailedAt", s.cooldown_until AS "cooldownUntil",
          s.adaptive_batch_size AS "adaptiveBatchSize"
        FROM asset_price_snapshot_retention_states s
        JOIN assets a ON a.id = s.asset_id`;
      const [table] = await tx.$queryRaw<
        Array<{
          estimatedRows: number;
          deadRows: number;
          bytes: number;
          lastAutovacuum: Date | null;
        }>
      >`
        SELECT t.n_live_tup::float8 AS "estimatedRows",
          t.n_dead_tup::float8 AS "deadRows",
          pg_total_relation_size(t.relid)::float8 AS bytes,
          t.last_autovacuum AT TIME ZONE 'UTC' AS "lastAutovacuum"
        FROM pg_stat_user_tables t
        WHERE t.relname = 'asset_price_snapshots'`;
      return {
        at: now.toISOString(),
        ...retentionStatus(runs, assets, now),
        // Deleted rows free space inside the table for new ones; the file
        // itself does not get smaller.
        table: table ?? null,
      };
    });
    console.log(JSON.stringify(status, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.name : 'Error');
  process.exitCode = 1;
});
