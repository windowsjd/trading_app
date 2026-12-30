/**
 * The 48-hour retention policy (2026-12-30) end to end on a disposable local
 * *_test PostgreSQL, with the real scheduled worker:
 *
 * - the boundary: under, exactly and over 48 hours; an old price that was
 *   captured or created recently;
 * - an asset whose trading stopped long ago keeps its last prices;
 * - an existing 14-day installation switches over: every asset goes on from
 *   its cursor, nothing is skipped, nothing already examined is read again,
 *   and the end state equals the one a first sweep reaches;
 * - an asset that failed is not "caught up", neither for the worker nor for
 *   the operator diagnostic, until it is done;
 * - a general-mode season's end protects its evidence like a Season's end.
 *
 *   ASSET_PRICE_SNAPSHOT_RETENTION_DB_INTEGRATION=1 DATABASE_URL=<local *_test> \
 *   pnpm tsx scripts/asset-price-snapshot-retention-policy-integration.ts
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { OpsJobLockService } from '../src/ops/ops-job-lock.service';
import { OpsJobRunService } from '../src/ops/ops-job-run.service';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  AssetPriceSnapshotRetentionService,
  SEASON_EVIDENCE_ROWS,
} from '../src/providers/asset-price-snapshot-retention.service';
import { AssetPriceSnapshotRetentionWorker } from '../src/providers/asset-price-snapshot-retention.worker';
import {
  retentionStatus,
  type RetentionAsset,
} from './lib/asset-price-snapshot-retention-status';

const dbUrl = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid');
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(dbUrl.hostname) &&
    dbUrl.pathname.endsWith('_test'),
  'Use a disposable local *_test PostgreSQL database.',
);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SOURCE = 'binance_spot_ws_ticker';

const prisma = new PrismaService();
const service = new AssetPriceSnapshotRetentionService(prisma);
const created = {
  assets: [] as string[],
  seasons: [] as string[],
  generalSeasons: [] as string[],
};

type Row = { key: string; at: number; capturedAt?: number; createdAt?: number };

async function asset(rows: Row[]): Promise<string> {
  const { id } = await prisma.asset.create({
    data: {
      symbol: `RQ${randomUUID().slice(0, 12)}`,
      name: 'retention policy fixture',
      market: 'BINANCE',
      assetType: 'crypto',
      currencyCode: 'USD',
      isActive: false,
    },
  });
  created.assets.push(id);
  for (let start = 0; start < rows.length; start += 4_000)
    await prisma.assetPriceSnapshot.createMany({
      data: rows.slice(start, start + 4_000).map((row) => ({
        id: `${row.key}:${id}`,
        assetId: id,
        price: '100',
        currencyCode: 'USD' as const,
        sourceType: 'provider_api' as const,
        sourceName: SOURCE,
        effectiveAt: new Date(row.at),
        capturedAt: new Date(row.capturedAt ?? row.at),
        createdAt: new Date(row.createdAt ?? row.at),
      })),
    });
  return id;
}

async function kept(assetId: string): Promise<string[]> {
  const rows = await prisma.assetPriceSnapshot.findMany({
    where: { assetId },
    select: { id: true },
    orderBy: [{ effectiveAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map((row) => row.id.split(':')[0]);
}

const series = (key: string, from: number, step: number, count: number) =>
  Array.from(
    { length: count },
    (_, index): Row => ({
      key: `${key}${String(index).padStart(6, '0')}`,
      at: from + index * step,
    }),
  );

async function boundary() {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const cutoff = now - 2 * DAY;
  const id = await asset([
    { key: 'over', at: cutoff - 1 },
    { key: 'exactly', at: cutoff },
    { key: 'under', at: cutoff + 1 },
    // Old prices that were written late.
    { key: 'captured-late', at: cutoff - 5 * HOUR, capturedAt: cutoff + 1 },
    { key: 'captured-at-48h', at: cutoff - 4 * HOUR, capturedAt: cutoff },
    { key: 'captured-over', at: cutoff - 3 * HOUR, capturedAt: cutoff - 1 },
    { key: 'created-late', at: cutoff - 2 * HOUR, createdAt: cutoff + 1 },
    { key: 'created-over', at: cutoff - 1 * HOUR, createdAt: cutoff - 1 },
    ...series('recent', cutoff + HOUR, MINUTE, 60),
  ]);
  const batch = await service.deleteBatch({
    assetId: id,
    retentionDays: 2,
    limit: 100,
    now: new Date(now),
  });
  assert.equal(batch.deleted, 3);
  assert.deepEqual(
    (await kept(id)).filter((key) => !key.startsWith('recent')),
    ['captured-late', 'captured-at-48h', 'created-late', 'exactly', 'under'],
    'only what is more than 48 hours old by every timestamp goes',
  );
  assert.equal(batch.tempProtected, 3, 'the late ones are looked at again');
  // One millisecond later the row at the boundary is over 48 hours old.
  const later = await service.deleteBatch({
    assetId: id,
    retentionDays: 2,
    limit: 100,
    now: new Date(now + 1),
    after: batch.next,
  });
  assert.equal(later.deleted, 1);
  assert.equal((await kept(id)).includes('exactly'), false);
}

async function halted() {
  const now = Date.now();
  const from = now - 60 * DAY;
  const id = await asset(series('halted', from, HOUR, 48));
  const input = { assetId: id, retentionDays: 2, now: new Date(now) };
  await service.deleteBatch({ ...input, limit: 1_000 });
  const rest = await kept(id);
  assert.equal(rest.at(-1), 'halted000047', 'the last price is never deleted');
  assert.ok(rest.length < 10, 'the superseded ones are');

  // While a Season runs, the last prices are also its evidence.
  const season = await prisma.season.create({
    data: {
      name: `retention-policy-${randomUUID()}`,
      status: 'active',
      startAt: new Date(from),
      endAt: new Date('2099-12-31T00:00:00Z'),
      initialCapitalKrw: '10000000',
      tradeFeeRate: '0.001',
      fxFeeRate: '0.001',
    },
  });
  created.seasons.push(season.id);
  const inSeason = await asset(series('halted', from, HOUR, 48));
  await service.deleteBatch({ ...input, assetId: inSeason, limit: 1_000 });
  assert.deepEqual(
    (await kept(inSeason)).slice(-SEASON_EVIDENCE_ROWS),
    series('halted', from, HOUR, 48)
      .slice(-SEASON_EVIDENCE_ROWS)
      .map((row) => row.key),
  );
  await prisma.season.delete({ where: { id: season.id } });
}

async function switchFrom14Days() {
  const now = Date.now();
  const rows = () => series('row', now - 20 * DAY, 10 * MINUTE, 20 * 144);
  const ids = [await asset(rows()), await asset(rows()), await asset(rows())];
  const worker = () =>
    new AssetPriceSnapshotRetentionWorker(
      prisma,
      new OpsJobLockService(prisma),
      new OpsJobRunService(prisma),
    );
  const untilCaughtUp = async () => {
    let scanned = 0;
    for (let run = 0; run < 100; run++) {
      // A restart between any two runs loses and repeats nothing.
      const result = await worker().run();
      assert.ok(result !== undefined);
      scanned += result.scannedCount;
      assert.ok(result.scannedCount <= 1_000, 'the run cap holds');
      if (!result.batchLimitReached) return { scanned, runs: run + 1 };
    }
    // @diagnosticSurface internal: Test script failure.
    throw new Error('the worker never caught up');
  };
  process.env.ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED = 'true';
  process.env.ASSET_PRICE_SNAPSHOT_RETENTION_BATCH_SIZE = '250';
  process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '4';
  // Other fixtures' assets have nothing left to do but are part of every run.
  process.env.ASSET_PRICE_SNAPSHOT_RETENTION_DAYS = '14';
  await untilCaughtUp();
  const former = await prisma.assetPriceSnapshotRetentionState.findMany({
    where: { assetId: { in: ids } },
  });
  assert.equal(former.length, 3);
  for (const state of former) {
    assert.equal(state.sweepCompleted, true);
    const behind = now - state.cursorEffectiveAt!.getTime();
    assert.ok(behind >= 14 * DAY - HOUR && behind <= 14 * DAY + HOUR);
  }
  for (const id of ids)
    assert.ok((await kept(id)).length >= 14 * 144, '14 days are still there');

  // The variable is removed: the default applies at the next start.
  delete process.env.ASSET_PRICE_SNAPSHOT_RETENTION_DAYS;
  const drained = await untilCaughtUp();
  assert.ok(drained.runs > 1, 'the backlog goes in capped runs, not at once');
  assert.ok(
    drained.scanned <= 3 * (12 * 144 + 10) + 200,
    `no row examined under the old policy is read again: ${drained.scanned}`,
  );
  // The same end state as a sweep that never knew the old policy.
  const fresh = await asset(rows());
  await untilCaughtUp();
  const expected = await kept(fresh);
  assert.ok(expected.length < 2 * 144 + 30);
  for (const id of ids) {
    assert.deepEqual(await kept(id), expected);
    const check = await service.dryRun({ assetId: id, retentionDays: 2 });
    // Rows that crossed 48 hours since the last run, a few at most.
    assert.ok(check.candidates <= 1, `candidates left: ${check.candidates}`);
  }
  delete process.env.ASSET_PRICE_SNAPSHOT_RETENTION_BATCH_SIZE;
  delete process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES;
}

/** The worker and the operator diagnostic say the same about one that failed. */
async function failedAsset() {
  const now = Date.now();
  const id = await asset(series('row', now - 5 * DAY, 10 * MINUTE, 5 * 144));
  const before = (await kept(id)).length;
  const worker = () =>
    new AssetPriceSnapshotRetentionWorker(
      prisma,
      new OpsJobLockService(prisma),
      new OpsJobRunService(prisma),
    );
  const states = async (running: AssetPriceSnapshotRetentionWorker) => {
    await running.run();
    const runs = await prisma.opsJobRun.findMany({
      where: { jobName: 'asset_price_snapshot_retention' },
    });
    const rows = await prisma.assetPriceSnapshotRetentionState.findMany();
    return [
      running.getStatus().progress,
      retentionStatus(
        runs.map((run) => ({
          status: run.status,
          startedAt: run.startedAt,
          durationMs: run.durationMs,
          result: run.resultJson as Record<string, unknown> | null,
        })),
        rows.map((row): RetentionAsset => ({ ...row, symbol: row.assetId })),
        new Date(),
      ).state,
    ];
  };
  const waiting = ['waiting_for_retry', 'waiting_for_retry'];

  const failing = worker();
  const inner = (
    failing as unknown as { retention: AssetPriceSnapshotRetentionService }
  ).retention;
  inner.deleteBatch = (input) =>
    input.assetId === id
      ? prisma
          .$transaction([
            prisma.$executeRaw`SET LOCAL statement_timeout = '20ms'`,
            prisma.$queryRaw`SELECT 1 AS slept FROM pg_sleep(1)`,
          ])
          .then(() => service.deleteBatch(input))
      : service.deleteBatch(input);
  assert.deepEqual(await states(failing), waiting);
  // A new process skips it (cooldown) and still does not call it done.
  assert.deepEqual(await states(worker()), waiting);
  assert.equal((await kept(id)).length, before, 'nothing of it was deleted');

  await prisma.assetPriceSnapshotRetentionState.update({
    where: { assetId: id },
    data: { cooldownUntil: new Date(now - HOUR) },
  });
  assert.deepEqual(await states(worker()), ['caught_up', 'caught_up']);
  assert.equal((await kept(id)).length < before, true);
}

async function generalSeason() {
  const now = Date.now();
  const from = Date.parse(
    `${new Date(now - 6 * DAY).toISOString().slice(0, 10)}T00:00:00Z`,
  );
  // Ends at noon, in the middle of that day's prices; closing it takes longer
  // than the retention (a missing price, an outage).
  const endAt = new Date(from + 12 * HOUR);
  const season = await prisma.generalSeason.create({
    data: {
      name: `retention-policy-${randomUUID()}`,
      status: 'active',
      startAt: new Date(from - 30 * DAY),
      endAt,
      approvedAt: new Date(from - 31 * DAY),
      activatedAt: new Date(from - 30 * DAY),
    },
  });
  created.generalSeasons.push(season.id);
  const id = await asset(series('row', from, 10 * MINUTE, 144));
  const input = { assetId: id, retentionDays: 2, now: new Date(now) };
  const { protectedSeasonEvidence, candidates } = await service.dryRun(input);
  assert.equal(protectedSeasonEvidence, SEASON_EVIDENCE_ROWS);
  const { deleted } = await service.deleteBatch({ ...input, limit: 1_000 });
  assert.equal(deleted, candidates, 'dry-run and delete agree');
  const evidence = await prisma.assetPriceSnapshot.count({
    where: { assetId: id, effectiveAt: { lte: endAt } },
  });
  assert.equal(
    evidence >= SEASON_EVIDENCE_ROWS,
    true,
    'the prices the season closes with are kept',
  );
  assert.equal(
    (await kept(id)).includes('row000072'),
    true,
    'the last at noon',
  );
  assert.equal((await kept(id)).includes('row000053'), true, 'the 20th before');
  assert.equal((await kept(id)).includes('row000052'), false, 'not the 21st');
}

async function main() {
  await prisma.$connect();
  assert.equal(
    (await prisma.season.count()) + (await prisma.generalSeason.count()),
    0,
    'run on a database without Seasons',
  );
  try {
    await boundary();
    await halted();
    await switchFrom14Days();
    await failedAsset();
    await generalSeason();
    console.log(
      'asset price snapshot retention policy ok: 48 h boundary, halted asset, switch from 14 days, failed asset, general season',
    );
  } finally {
    await prisma.assetPriceSnapshot.deleteMany({
      where: { assetId: { in: created.assets } },
    });
    await prisma.asset.deleteMany({ where: { id: { in: created.assets } } });
    await prisma.season.deleteMany({ where: { id: { in: created.seasons } } });
    await prisma.generalSeason.deleteMany({
      where: { id: { in: created.generalSeasons } },
    });
    await prisma.opsJobRun.deleteMany({
      where: { jobName: 'asset_price_snapshot_retention' },
    });
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
