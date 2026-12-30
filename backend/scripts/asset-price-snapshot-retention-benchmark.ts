/**
 * Production-scale Before/After benchmark & parity verifier for
 * AssetPriceSnapshotRetentionService + AssetPriceSnapshotRetentionWorker.
 *
 * Runs ONLY against an isolated local *_test PostgreSQL database.
 * Generates a realistic multi-million-row dataset reproducing:
 *   1. Dense crypto spot history (Binance WS + intermittent REST fallback)
 *   2. US stocks with daily alternating regular + extended-hours sources
 *   3. KRX stocks with discontinued legacy KIS history followed by KOSCOM
 *   4. Heavy permanently-protected prefix (FK-pinned quotes, admin_manual, daily closes)
 *   5. Exact 10,000-row Rule ④ scan-limit boundary straddling a batch cut
 *   6. Ended + active Seasons (Rule ④ active on all rows)
 *
 * Compares the EXACT pre-optimization correlated SQL ("legacy") against the
 * current set-based SQL ("new") via EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
 * inside rolled-back transactions on the exact same DB snapshot (warm, cold
 * shared_buffers, and dead-tuple bloated states), then measures real
 * AssetPriceSnapshotRetentionWorker throughput and concurrent INSERT latency.
 *
 * Usage:
 *   DATABASE_URL="postgresql://postgres@localhost:55918/retention_bench_pg17_test?host=..." \
 *     pnpm exec tsx scripts/asset-price-snapshot-retention-benchmark.ts [--mode seed|bench|bloat|worker|all] [--scale full|medium]
 */
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { Client } from 'pg';
import { Prisma } from '../src/generated/prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  ASSET_PRICE_SNAPSHOT_REFERENCES,
  MIN_SNAPSHOT_AGE_DAYS,
  SEASON_EVIDENCE_ROWS,
  SEASON_EVIDENCE_SCAN_ROWS,
  assetPriceSnapshotRetentionBatchSql,
  type PriceSnapshotRetentionCursor,
} from '../src/providers/asset-price-snapshot-retention.service';
import { AssetPriceSnapshotRetentionWorker } from '../src/providers/asset-price-snapshot-retention.worker';
import { OpsJobLockService } from '../src/ops/ops-job-lock.service';
import { OpsJobRunService } from '../src/ops/ops-job-run.service';

const dbUrlRaw = process.env.DATABASE_URL ?? 'postgresql://invalid';
const dbUrl = new URL(dbUrlRaw);
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(dbUrl.hostname) &&
    dbUrl.pathname.endsWith('_test'),
  `Refusing to run benchmark on non-local or non-*_test database: ${dbUrl.hostname}${dbUrl.pathname}`,
);

const DAY = 24 * 60 * 60_000;
const RETENTION_DAYS = 14;

type BenchMode =
  | 'seed'
  | 'bench'
  | 'bloat'
  | 'worker'
  | 'toxic-seed'
  | 'toxic-bench'
  | 'all';

function parseArgs(argv: readonly string[]): {
  mode: BenchMode;
  scale: 'full' | 'medium';
  label: string;
  which: 'legacy' | 'improved' | 'both';
  warmup: boolean;
} {
  let mode: BenchMode = 'all';
  let scale: 'full' | 'medium' = 'full';
  let label = 'warm';
  let which: 'legacy' | 'improved' | 'both' = 'both';
  let warmup = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--mode' && argv[i + 1]) {
      mode = argv[++i] as BenchMode;
    } else if (argv[i] === '--scale' && argv[i + 1]) {
      scale = argv[++i] as 'full' | 'medium';
    } else if (argv[i] === '--label' && argv[i + 1]) {
      label = argv[++i];
    } else if (argv[i] === '--which' && argv[i + 1]) {
      which = argv[++i] as 'legacy' | 'improved' | 'both';
    } else if (argv[i] === '--warmup') {
      warmup = true;
    }
  }
  return { mode, scale, label, which, warmup };
}

/** Whether the current statement judges its batch alone. If not, it deletes
 * nothing and the service reads ahead in statements of their own (2026-12-30):
 * asset-price-snapshot-retention-parity-integration.ts compares those. */
async function settles(c: Client, statement: Prisma.Sql): Promise<boolean> {
  await c.query('BEGIN');
  try {
    const { rows } = await c.query<{ pending: unknown }>({
      text: statement.text,
      values: statement.values,
    });
    return rows[0].pending === null;
  } finally {
    await c.query('ROLLBACK');
  }
}

/** Exact pre-optimization correlated SQL (from main @ 108e3f66) for honest A/B comparison. */
function legacyRetentionBatchSql(input: {
  retentionDays: number;
  assetId: string;
  limit: number;
  now: Date;
  after?: PriceSnapshotRetentionCursor | null;
}) {
  const cutoff = new Date(input.now.getTime() - input.retentionDays * DAY);
  const youngest = new Date(input.now.getTime() - MIN_SNAPSHOT_AGE_DAYS * DAY);
  const after = input.after
    ? Prisma.sql`AND (m.effective_at, m.id) > (${input.after.effectiveAt}::timestamp, ${input.after.id})`
    : Prisma.empty;
  const sameSource = Prisma.sql`n.asset_id = m.asset_id
    AND n.source_type = m.source_type
    AND n.source_name IS NOT DISTINCT FROM m.source_name`;
  const newer = Prisma.sql`(n.effective_at, n.captured_at, n.id) > (m.effective_at, m.captured_at, m.id)`;
  const referenced = Prisma.join(
    ASSET_PRICE_SNAPSHOT_REFERENCES.map(
      ([table, column]) =>
        Prisma.sql`EXISTS (SELECT 1 FROM ${Prisma.raw(`"${table}"`)} r WHERE r.${Prisma.raw(`"${column}"`)} = m.id)`,
    ),
    ' OR ',
  );
  const localDate = (alias: 'm' | 'n') =>
    Prisma.sql`timezone(z.tz, timezone('UTC', ${Prisma.raw(alias)}.effective_at))::date`;
  const dateEnd = Prisma.sql`timezone('UTC', timezone(z.tz, (${localDate('m')} + 1)::timestamp))`;
  const sessionLast = Prisma.sql`NOT EXISTS (
    SELECT 1 FROM asset_price_snapshots n
    WHERE n.asset_id = m.asset_id
      AND n.effective_at >= m.effective_at AND n.effective_at < ${dateEnd}
      AND ${sameSource} AND ${newer}
      AND ${localDate('n')} = ${localDate('m')})`;
  const nextSeasonEnd = Prisma.sql`(SELECT min(s.end_at) FROM seasons s WHERE s.end_at >= m.effective_at)`;
  const seasonEvidence = Prisma.sql`(${nextSeasonEnd} IS NOT NULL
    AND (SELECT count(*) FROM (
          SELECT 1 FROM (
            SELECT n.source_type, n.source_name, n.price FROM asset_price_snapshots n
            WHERE n.asset_id = m.asset_id
              AND n.effective_at > m.effective_at
              AND n.effective_at <= ${nextSeasonEnd}
            ORDER BY n.effective_at
            LIMIT ${SEASON_EVIDENCE_SCAN_ROWS}) n
          WHERE n.source_type = m.source_type
            AND n.source_name IS NOT DISTINCT FROM m.source_name
            AND n.price > 0
          LIMIT ${SEASON_EVIDENCE_ROWS}) newer_rows) < ${SEASON_EVIDENCE_ROWS})`;

  return Prisma.sql`
    WITH scan AS MATERIALIZED (
      SELECT m.id, m.effective_at FROM asset_price_snapshots m
      WHERE m.asset_id = ${input.assetId} AND m.effective_at < ${cutoff} ${after}
      ORDER BY m.effective_at, m.id
      LIMIT ${input.limit}
    ), candidates AS (
      SELECT m.id FROM asset_price_snapshots m
      JOIN assets a ON a.id = m.asset_id
      CROSS JOIN LATERAL (
        SELECT CASE WHEN a.asset_type = 'us_stock'
          THEN 'America/New_York' ELSE 'Asia/Seoul' END AS tz) z
      WHERE m.id = ANY (ARRAY(SELECT s.id FROM scan s))
        AND m.effective_at < ${cutoff} AND m.captured_at < ${cutoff}
        AND m.asset_id = ${input.assetId}
        AND NOT (m.source_type = 'admin_manual')
        AND NOT (m.created_at >= ${youngest} OR m.captured_at >= ${youngest})
        AND NOT (${referenced}) AND NOT ${sessionLast} AND NOT ${seasonEvidence}
      FOR UPDATE OF m SKIP LOCKED
    ), deleted AS (
      DELETE FROM asset_price_snapshots d
      WHERE d.id = ANY (ARRAY(SELECT c.id FROM candidates c))
      RETURNING 1
    ), last_row AS (
      SELECT s.effective_at, s.id FROM scan s
      ORDER BY s.effective_at DESC, s.id DESC LIMIT 1
    )
    SELECT (SELECT count(*) FROM deleted)::int AS deleted,
      (SELECT count(*) FROM scan)::int AS scanned,
      (SELECT l.effective_at FROM last_row l) AS last_at,
      (SELECT l.id FROM last_row l) AS last_id`;
}

type PlanNode = {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Actual Loops'?: number;
  'Actual Rows'?: number;
  'Shared Hit Blocks'?: number;
  'Shared Read Blocks'?: number;
  'Shared Dirtied Blocks'?: number;
  'I/O Read Time'?: number;
  'Shared I/O Read Time'?: number;
  Plans?: PlanNode[];
};

function summarizePlan(root: PlanNode) {
  let hasBitmapAnd = false;
  let hasSeqScanOnSnapshots = false;
  let maxSnapshotIndexScanLoops = 0;
  let totalSnapshotIndexScans = 0;
  let totalIoReadMs = 0;
  const walk = (n: PlanNode) => {
    if (n['Node Type'] === 'BitmapAnd') hasBitmapAnd = true;
    if (
      n['Relation Name'] === 'asset_price_snapshots' &&
      n['Node Type'] === 'Seq Scan'
    )
      hasSeqScanOnSnapshots = true;
    if (
      n['Relation Name'] === 'asset_price_snapshots' &&
      n['Node Type'] === 'Index Scan'
    ) {
      totalSnapshotIndexScans++;
      maxSnapshotIndexScanLoops = Math.max(
        maxSnapshotIndexScanLoops,
        n['Actual Loops'] ?? 0,
      );
    }
    const io = n['Shared I/O Read Time'] ?? n['I/O Read Time'] ?? 0;
    if (io > totalIoReadMs) totalIoReadMs = io;
    for (const c of n.Plans ?? []) walk(c);
  };
  walk(root);
  return {
    sharedHit: root['Shared Hit Blocks'] ?? 0,
    sharedRead: root['Shared Read Blocks'] ?? 0,
    sharedDirtied: root['Shared Dirtied Blocks'] ?? 0,
    totalBuffers:
      (root['Shared Hit Blocks'] ?? 0) + (root['Shared Read Blocks'] ?? 0),
    ioReadMs: +totalIoReadMs.toFixed(2),
    hasBitmapAnd,
    hasSeqScanOnSnapshots,
    totalSnapshotIndexScans,
    maxSnapshotIndexScanLoops,
  };
}

function pct(xs: number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return +s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))].toFixed(
    2,
  );
}

const iso = (ms: number) => new Date(ms).toISOString().replace('Z', '');

async function seedDataset(c: Client, scale: 'full' | 'medium') {
  const t0 = performance.now();
  // Clean existing benchmark data
  await c.query(
    `TRUNCATE asset_price_snapshot_retention_states, quotes, orders, asset_price_snapshots, seasons, assets, trading_accounts, users, ops_job_runs, ops_job_locks CASCADE`,
  );

  const {
    rows: [{ now_ts }],
  } = await c.query<{ now_ts: string }>(
    `SELECT to_char(date_trunc('second', clock_timestamp() AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI:SS') AS now_ts`,
  );
  const E = Date.parse(`${now_ts}Z`);

  // 2 seasons: one ended 21 days ago, one active ending in 30 days (Rule ④ applies to every row).
  await c.query(
    `INSERT INTO seasons (id, name, status, start_at, end_at, initial_capital_krw, trade_fee_rate, fx_fee_rate, updated_at) VALUES
     (gen_random_uuid()::text, 'bench-ended', 'ended', $1, $2, 10000000, 0.001, 0.001, now()),
     (gen_random_uuid()::text, 'bench-active', 'active', $3, $4, 10000000, 0.001, 0.001, now())`,
    [
      iso(E - 50 * DAY),
      iso(E - 21 * DAY),
      iso(E - 20 * DAY),
      iso(E + 30 * DAY),
    ],
  );

  // Fixture user & account for FK-pinned quotes
  const {
    rows: [{ id: userId }],
  } = await c.query<{ id: string }>(
    `INSERT INTO users (id, email, nickname, password_hash, updated_at)
     VALUES (gen_random_uuid()::text, 'bench@example.com', 'bench-user', 'hash', now()) RETURNING id`,
  );
  const {
    rows: [{ id: accountId }],
  } = await c.query<{ id: string }>(
    `INSERT INTO trading_accounts (id, user_id, mode, initial_capital_krw, opened_at, updated_at)
     VALUES (gen_random_uuid()::text, $1, 'season', 10000000, now(), now()) RETURNING id`,
    [userId],
  );

  const createAsset = async (
    symbol: string,
    market: string,
    assetType: string,
    currency: string,
  ) => {
    const {
      rows: [{ id }],
    } = await c.query<{ id: string }>(
      `INSERT INTO assets (id, symbol, name, market, currency_code, price_currency, settlement_currency, asset_type, updated_at)
       VALUES (gen_random_uuid()::text, $1, $1, $2, $3::"CurrencyCode", $3::"CurrencyCode", $3::"CurrencyCode", $4::"AssetType", now()) RETURNING id`,
      [symbol, market, currency, assetType],
    );
    return id;
  };

  // Scale factors: full ≈ 10,000,000 rows (~10+ GB); medium ≈ 1,200,000 rows (~1.2 GB, fast for PG16)
  const cfg =
    scale === 'full'
      ? {
          cryptoAssets: 30,
          cryptoOldRows: 120_000, // 30 * 120k = 3.6M old
          cryptoRecentRows: 90_000, // 30 * 90k = 2.7M recent -> 6.3M crypto
          usAssets: 16,
          usOldDays: 10,
          usRecentDays: 8,
          usRegPerDay: 4_000,
          usExtPrePerDay: 1_000,
          usExtAfterPerDay: 2_500, // 16 * 18 * 7.5k = 2.16M US
          krxAssets: 10,
          krxLegacyKisRows: 5_000,
          krxKoscomOldRows: 45_000,
          krxKoscomRecentRows: 40_000, // 10 * 90k = 900k KRX
          permPrefixRows: 5_000,
          permDeletableRows: 80_000,
          permRecentRows: 20_000,
          boundaryWsRows: 50_000,
        }
      : {
          cryptoAssets: 6,
          cryptoOldRows: 50_000,
          cryptoRecentRows: 30_000,
          usAssets: 4,
          usOldDays: 6,
          usRecentDays: 4,
          usRegPerDay: 3_000,
          usExtPrePerDay: 800,
          usExtAfterPerDay: 2_200,
          krxAssets: 3,
          krxLegacyKisRows: 3_000,
          krxKoscomOldRows: 20_000,
          krxKoscomRecentRows: 15_000,
          permPrefixRows: 2_000,
          permDeletableRows: 20_000,
          permRecentRows: 5_000,
          boundaryWsRows: 30_000,
        };

  // Production-representative JSON payload (~550 B for Binance, ~350 B for KOSCOM/Tiingo)
  const binanceRaw = `jsonb_build_object('truncated', false, 'payload', jsonb_build_object('provider','binance','messageType','spot_ws_ticker','streamName','benchusdt@ticker','payload', jsonb_build_object('stream','benchusdt@ticker','data', jsonb_build_object(
      'e','24hrTicker','E',(extract(epoch FROM t)*1000)::bigint,'s','BENCHUSDT','p','-12.34','P','-0.123','w','64123.12','x','64000.01','c',(100 + n % 97)::text,'Q','0.012',
      'b','64110.00','B','1.23','a','64110.01','A','0.98','o','64000.00','h','65000.00','l','63000.00','v','12345.67','q','791234567.12','n',543210))))`;
  const tiingoRaw = `jsonb_build_object('truncated', false, 'payload', jsonb_build_object('provider','tiingo','messageType','ws_reference_price','ticker','BENCH','price',(200 + n % 50)::text,'priceBasis','tiingo_reference_price'))`;
  const koscomRaw = `jsonb_build_object('truncated', false, 'payload', jsonb_build_object('provider','koscom','messageType','rest_current_price','row', jsonb_build_object('isuSrtCd','900100','trdPrc',(70000 + n % 300)::text,'accTrdval','86419123456'),'market','kospi'))`;
  const kisRaw = `jsonb_build_object('truncated', false, 'payload', jsonb_build_object('provider','kis','messageType','websocket_trade','rawFrame', repeat('0|H0STCNT0|001|', 20)))`;

  const insertSeries = (
    assetId: string,
    sourceName: string,
    ccy: string,
    fromMs: number,
    stepSeconds: number,
    count: number,
    rawExpr: string,
    note: string | null,
    sourceType: 'provider_api' | 'admin_manual' = 'provider_api',
  ) =>
    c.query(
      `INSERT INTO asset_price_snapshots
        (id, asset_id, price, price_krw, currency_code, source_type, source_name, source_timestamp, effective_at, captured_at, created_at, raw_payload_json, note)
       SELECT gen_random_uuid()::text, $1, 100 + (n % 97), (100 + (n % 97)) * 1400, $3::"CurrencyCode", $8::"AssetPriceSourceType", $2,
         t, t, t + interval '70 milliseconds', t + interval '70 milliseconds', ${rawExpr}, $6
       FROM (SELECT n, $4::timestamp + n * make_interval(secs => $5) AS t FROM generate_series(0, $7::int - 1) n) s`,
      [
        assetId,
        sourceName,
        ccy,
        iso(fromMs),
        stepSeconds,
        note,
        count,
        sourceType,
      ],
    );

  // 1) Crypto assets (dense WS + intermittent REST on first 5)
  const cryptoNote =
    'provider_api Binance WebSocket ticker ingestion requested by binance-websocket-streaming';
  const cryptoIds: string[] = [];
  for (let i = 0; i < cfg.cryptoAssets; i++) {
    const id = await createAsset(
      `BENCH_CRYPTO_${String(i).padStart(2, '0')}USDT`,
      'BINANCE',
      'crypto',
      'USD',
    );
    cryptoIds.push(id);
    // Old rows spanning Days -28..-14
    const oldStep = Math.max(
      5,
      Math.floor((14 * DAY) / 1000 / cfg.cryptoOldRows),
    );
    await insertSeries(
      id,
      'binance_spot_ws_ticker',
      'USD',
      E - 28 * DAY + i * 13,
      oldStep,
      cfg.cryptoOldRows,
      binanceRaw,
      cryptoNote,
    );
    // Intermittent REST fallback ticks on crypto_01..05 (1 REST tick every ~400 WS rows -> triggers Rule ④ source mixing!)
    if (i >= 1 && i <= Math.min(5, cfg.cryptoAssets - 1)) {
      await insertSeries(
        id,
        'binance_public_rest_24hr_ticker',
        'USD',
        E - 28 * DAY + 2_000,
        oldStep * 400,
        Math.floor(cfg.cryptoOldRows / 400),
        binanceRaw,
        null,
      );
    }
    // Recent rows inside 14d window
    const recStep = Math.max(
      5,
      Math.floor((13 * DAY) / 1000 / cfg.cryptoRecentRows),
    );
    await insertSeries(
      id,
      'binance_spot_ws_ticker',
      'USD',
      E - 13 * DAY + i * 13,
      recStep,
      cfg.cryptoRecentRows,
      binanceRaw,
      cryptoNote,
    );
    if ((i + 1) % 5 === 0 || i === cfg.cryptoAssets - 1) {
      console.log(
        `[seed] crypto ${i + 1}/${cfg.cryptoAssets} (${((performance.now() - t0) / 1000).toFixed(1)}s)`,
      );
    }
  }

  // 2) US stocks with daily alternating pre-market (extended) -> regular -> after-hours (extended)
  const usIds: string[] = [];
  for (let i = 0; i < cfg.usAssets; i++) {
    const id = await createAsset(
      `BENCH_US_${String(i).padStart(2, '0')}`,
      'NASDAQ',
      'us_stock',
      'USD',
    );
    usIds.push(id);
    // Old trading days (Days -30 .. -(30 - usOldDays))
    for (let d = 0; d < cfg.usOldDays; d++) {
      // Base UTC midnight of that day: approximate ET 04:00 = 09:00 UTC, 09:30 = 14:30 UTC, 16:00 = 21:00 UTC
      const dayBase = Math.floor((E - (30 - d) * DAY) / DAY) * DAY;
      await insertSeries(
        id,
        'tiingo_us_extended_reference_price',
        'USD',
        dayBase + 9 * 3600_000,
        Math.max(1, Math.floor((5.5 * 3600) / cfg.usExtPrePerDay)),
        cfg.usExtPrePerDay,
        tiingoRaw,
        null,
      );
      await insertSeries(
        id,
        'tiingo_us_reference_price',
        'USD',
        dayBase + 14.5 * 3600_000,
        Math.max(1, Math.floor((6.45 * 3600) / cfg.usRegPerDay)),
        cfg.usRegPerDay,
        tiingoRaw,
        null,
      );
      await insertSeries(
        id,
        'tiingo_us_extended_reference_price',
        'USD',
        dayBase + 21 * 3600_000,
        Math.max(1, Math.floor((4 * 3600) / cfg.usExtAfterPerDay)),
        cfg.usExtAfterPerDay,
        tiingoRaw,
        null,
      );
    }
    // Recent trading days (Days -10 .. -(10 - usRecentDays))
    for (let d = 0; d < cfg.usRecentDays; d++) {
      const dayBase = Math.floor((E - (10 - d) * DAY) / DAY) * DAY;
      await insertSeries(
        id,
        'tiingo_us_extended_reference_price',
        'USD',
        dayBase + 9 * 3600_000,
        Math.max(1, Math.floor((5.5 * 3600) / cfg.usExtPrePerDay)),
        cfg.usExtPrePerDay,
        tiingoRaw,
        null,
      );
      await insertSeries(
        id,
        'tiingo_us_reference_price',
        'USD',
        dayBase + 14.5 * 3600_000,
        Math.max(1, Math.floor((6.45 * 3600) / cfg.usRegPerDay)),
        cfg.usRegPerDay,
        tiingoRaw,
        null,
      );
      await insertSeries(
        id,
        'tiingo_us_extended_reference_price',
        'USD',
        dayBase + 21 * 3600_000,
        Math.max(1, Math.floor((4 * 3600) / cfg.usExtAfterPerDay)),
        cfg.usExtAfterPerDay,
        tiingoRaw,
        null,
      );
    }
    if ((i + 1) % 4 === 0 || i === cfg.usAssets - 1) {
      console.log(
        `[seed] us ${i + 1}/${cfg.usAssets} (${((performance.now() - t0) / 1000).toFixed(1)}s)`,
      );
    }
  }

  // 3) KRX stocks with discontinued legacy KIS history followed by active KOSCOM
  const krxIds: string[] = [];
  for (let i = 0; i < cfg.krxAssets; i++) {
    const id = await createAsset(
      String(910000 + i),
      'KOSPI',
      'domestic_stock',
      'KRW',
    );
    krxIds.push(id);
    // Discontinued legacy KIS (Days -45..-26) — NEVER writes again!
    await insertSeries(
      id,
      'kis_krx_realtime_trade',
      'KRW',
      E - 45 * DAY,
      Math.max(10, Math.floor((18 * DAY) / 1000 / cfg.krxLegacyKisRows)),
      cfg.krxLegacyKisRows,
      kisRaw,
      'provider_api KIS WebSocket trade ingestion',
    );
    // Active KOSCOM old rows (Days -25..-15)
    await insertSeries(
      id,
      'koscom_krx_realtime_price',
      'KRW',
      E - 25 * DAY,
      Math.max(5, Math.floor((10 * DAY) / 1000 / cfg.krxKoscomOldRows)),
      cfg.krxKoscomOldRows,
      koscomRaw,
      null,
    );
    // Active KOSCOM recent rows (Days -13..-1)
    await insertSeries(
      id,
      'koscom_krx_realtime_price',
      'KRW',
      E - 13 * DAY,
      Math.max(5, Math.floor((12 * DAY) / 1000 / cfg.krxKoscomRecentRows)),
      cfg.krxKoscomRecentRows,
      koscomRaw,
      null,
    );
  }
  console.log(
    `[seed] krx ${cfg.krxAssets}/${cfg.krxAssets} (${((performance.now() - t0) / 1000).toFixed(1)}s)`,
  );

  // 4) Heavy permanently-protected prefix asset (FK-pinned quotes + admin_manual)
  const permId = await createAsset(
    'BENCH_PERM_PREFIX',
    'BINANCE',
    'crypto',
    'USD',
  );
  const halfPerm = Math.floor(cfg.permPrefixRows / 2);
  // First half: provider_api rows ALL pinned by quotes FK!
  await insertSeries(
    permId,
    'binance_spot_ws_ticker',
    'USD',
    E - 40 * DAY,
    10,
    halfPerm,
    binanceRaw,
    null,
  );
  await c.query(
    `INSERT INTO quotes
      (id, user_id, trading_account_id, quote_type, cash_wallet_scope, asset_id, side, order_type, quantity, currency_code, quoted_price, asset_price_snapshot_id, max_change_bps, expires_at, request_hash, updated_at)
     SELECT gen_random_uuid()::text, $1, $2, 'order', 'crypto_spot', $3, 'buy', 'market', 1, 'USD', 100, s.id, 100, now() + interval '1 hour', 'bench-perm-' || s.id, now()
     FROM asset_price_snapshots s
     WHERE s.asset_id = $3`,
    [userId, accountId, permId],
  );
  // Second half of prefix: admin_manual rows!
  await insertSeries(
    permId,
    'manual_override',
    'USD',
    E - 38 * DAY,
    10,
    cfg.permPrefixRows - halfPerm,
    binanceRaw,
    null,
    'admin_manual',
  );
  // Followed by deletable rows + recent rows
  await insertSeries(
    permId,
    'binance_spot_ws_ticker',
    'USD',
    E - 25 * DAY,
    10,
    cfg.permDeletableRows,
    binanceRaw,
    null,
  );
  await insertSeries(
    permId,
    'binance_spot_ws_ticker',
    'USD',
    E - 5 * DAY,
    10,
    cfg.permRecentRows,
    binanceRaw,
    null,
  );

  // 5) Exact 10,000-row Rule ④ scan-limit boundary asset!
  // Legacy row #0 sits at offset 0 (first row of batch 1, limit=1000).
  // Rows 1..10,000 contain 19 more legacy rows (spaced every 500 WS rows -> last at offset 9,500) + WS rows.
  // Legacy row #20 sits at offset 10,300 (which is offset 9,300 AFTER batch 1's end at offset 999!).
  // Legacy SQL scans 10,000 rows after row #0 -> sees ONLY 19 successors -> KEEPS row #0!
  // A buggy set-based SQL without offset accounting would scan 10,000 after batch end -> see row #20 -> WRONGFULLY DELETE row #0!
  const boundaryId = await createAsset(
    'BENCH_BOUNDARY_10K',
    'BINANCE',
    'crypto',
    'USD',
  );
  const bStart = E - 26 * DAY;
  await insertSeries(
    boundaryId,
    'binance_spot_ws_ticker',
    'USD',
    bStart + 1_000,
    5,
    cfg.boundaryWsRows,
    binanceRaw,
    null,
  );
  // Row #0 at offset 0 (before first WS row)
  await c.query(
    `INSERT INTO asset_price_snapshots
      (id, asset_id, price, price_krw, currency_code, source_type, source_name, effective_at, captured_at, created_at)
     VALUES (gen_random_uuid()::text, $1, 100, 140000, 'USD', 'provider_api', 'boundary_legacy', $2::timestamp, $2::timestamp, $2::timestamp)`,
    [boundaryId, iso(bStart)],
  );
  // 19 more legacy rows inside offsets 1..9,900 (every 500 WS rows = 2,500s apart, starting at +2,500s)
  await insertSeries(
    boundaryId,
    'boundary_legacy',
    'USD',
    bStart + 2_500_000,
    2_500,
    19,
    tiingoRaw,
    null,
  );
  // 20th successor at offset ~10,300 (10,300 * 5s = 51,500s after bStart -> 10,300 rows after row #0, but only ~9,300 rows after batch 1 end!)
  await c.query(
    `INSERT INTO asset_price_snapshots
      (id, asset_id, price, price_krw, currency_code, source_type, source_name, effective_at, captured_at, created_at)
     VALUES (gen_random_uuid()::text, $1, 100, 140000, 'USD', 'provider_api', 'boundary_legacy', $2::timestamp, $2::timestamp, $2::timestamp)`,
    [boundaryId, iso(bStart + 51_500_000)],
  );
  // Recent rows inside 14d
  await insertSeries(
    boundaryId,
    'binance_spot_ws_ticker',
    'USD',
    E - 3 * DAY,
    60,
    5_000,
    binanceRaw,
    null,
  );

  console.log(
    `[seed] all inserts done (${((performance.now() - t0) / 1000).toFixed(1)}s); running VACUUM ANALYZE...`,
  );
  await c.query('VACUUM ANALYZE asset_price_snapshots');
  await c.query('VACUUM ANALYZE quotes');
  await c.query('VACUUM ANALYZE assets');
  await c.query('VACUUM ANALYZE seasons');

  const {
    rows: [stat],
  } = await c.query<{
    rows: string;
    older_than_14d: string;
    heap_bytes: string;
    index_bytes: string;
    total_bytes: string;
  }>(
    `SELECT
       (SELECT count(*) FROM asset_price_snapshots)::bigint AS rows,
       (SELECT count(*) FROM asset_price_snapshots WHERE effective_at < $1::timestamp)::bigint AS older_than_14d,
       pg_relation_size('asset_price_snapshots')::bigint AS heap_bytes,
       pg_indexes_size('asset_price_snapshots')::bigint AS index_bytes,
       pg_total_relation_size('asset_price_snapshots')::bigint AS total_bytes`,
    [iso(E - RETENTION_DAYS * DAY)],
  );
  console.log(
    JSON.stringify(
      {
        event: 'benchmark_seed_complete',
        scale,
        seconds: +((performance.now() - t0) / 1000).toFixed(1),
        rows: Number(stat.rows),
        olderThan14d: Number(stat.older_than_14d),
        heapGB: +(Number(stat.heap_bytes) / 1e9).toFixed(2),
        indexGB: +(Number(stat.index_bytes) / 1e9).toFixed(2),
        totalGB: +(Number(stat.total_bytes) / 1e9).toFixed(2),
      },
      null,
      2,
    ),
  );
}

async function runExplainComparison(
  c: Client,
  label: string,
  which: 'legacy' | 'improved' | 'both',
  warmup: boolean,
) {
  const {
    rows: [{ now, pg_version }],
  } = await c.query<{ now: Date; pg_version: string }>(
    `SELECT clock_timestamp() AS now, version() AS pg_version`,
  );
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * DAY);

  const findAsset = async (symbol: string) => {
    const { rows } = await c.query<{ id: string }>(
      `SELECT id FROM assets WHERE symbol = $1`,
      [symbol],
    );
    assert.ok(rows[0], `Missing benchmark asset ${symbol}`);
    return rows[0].id;
  };

  const cryptoDenseId = await findAsset('BENCH_CRYPTO_00USDT');
  const cryptoMixedId = await findAsset('BENCH_CRYPTO_01USDT');
  const usId = await findAsset('BENCH_US_00');
  const krxId = await findAsset('910000');
  const permId = await findAsset('BENCH_PERM_PREFIX');
  const boundaryId = await findAsset('BENCH_BOUNDARY_10K');

  // Locate exact US 16:00 ET regular -> after-hours transition cursor (500 rows before end of day 1 regular session)
  const { rows: usBoundaryCursorRows } = await c.query<{
    effective_at: Date;
    id: string;
  }>(
    `WITH day1_reg_last AS (
       SELECT max(effective_at) AS t
       FROM asset_price_snapshots
       WHERE asset_id = $1 AND source_name = 'tiingo_us_reference_price' AND effective_at < $2
         AND effective_at < (SELECT min(effective_at) + interval '1 day' FROM asset_price_snapshots WHERE asset_id = $1 AND source_name = 'tiingo_us_reference_price')
     )
     SELECT effective_at, id
     FROM asset_price_snapshots
     WHERE asset_id = $1 AND effective_at < (SELECT t FROM day1_reg_last)
     ORDER BY effective_at DESC, id DESC
     OFFSET 500 LIMIT 1`,
    [usId, cutoff],
  );
  const usBoundaryCursor: PriceSnapshotRetentionCursor | null =
    usBoundaryCursorRows[0]
      ? {
          effectiveAt: usBoundaryCursorRows[0].effective_at,
          id: usBoundaryCursorRows[0].id,
        }
      : null;

  // Locate exact KRX legacy KIS -> KOSCOM transition cursor (500 rows before last KIS row)
  const { rows: krxBoundaryCursorRows } = await c.query<{
    effective_at: Date;
    id: string;
  }>(
    `WITH kis_last AS (
       SELECT max(effective_at) AS t
       FROM asset_price_snapshots
       WHERE asset_id = $1 AND source_name = 'kis_krx_realtime_trade'
     )
     SELECT effective_at, id
     FROM asset_price_snapshots
     WHERE asset_id = $1 AND effective_at < (SELECT t FROM kis_last)
     ORDER BY effective_at DESC, id DESC
     OFFSET 500 LIMIT 1`,
    [krxId],
  );
  const krxBoundaryCursor: PriceSnapshotRetentionCursor | null =
    krxBoundaryCursorRows[0]
      ? {
          effectiveAt: krxBoundaryCursorRows[0].effective_at,
          id: krxBoundaryCursorRows[0].id,
        }
      : null;

  const scenarios: Array<{
    name: string;
    assetId: string;
    limit: number;
    after?: PriceSnapshotRetentionCursor | null;
  }> = [
    { name: 'crypto_dense_1000', assetId: cryptoDenseId, limit: 1000 },
    { name: 'crypto_mixed_ws_rest_1000', assetId: cryptoMixedId, limit: 1000 },
    { name: 'us_regular_mid_1000', assetId: usId, limit: 1000 },
    {
      name: 'us_regular_to_extended_boundary_1000',
      assetId: usId,
      limit: 1000,
      after: usBoundaryCursor,
    },
    { name: 'krx_legacy_kis_mid_1000', assetId: krxId, limit: 1000 },
    {
      name: 'krx_legacy_kis_to_koscom_boundary_1000',
      assetId: krxId,
      limit: 1000,
      after: krxBoundaryCursor,
    },
    { name: 'heavy_permanent_prefix_1000', assetId: permId, limit: 1000 },
    { name: 'boundary_10k_scan_parity_1000', assetId: boundaryId, limit: 1000 },
  ];

  const measureSql = async (
    sqlObj: Prisma.Sql,
    timeoutMs: number,
  ): Promise<
    | {
        ok: true;
        execMs: number;
        planMs: number;
        deleted: number | null;
        planSummary: ReturnType<typeof summarizePlan>;
      }
    | { ok: false; timedOut: boolean; elapsedMs: number; code?: string }
  > => {
    const t0 = performance.now();
    await c.query('BEGIN');
    try {
      await c.query(`SET LOCAL statement_timeout = '${timeoutMs}ms'`);
      // First get actual deleted count via a dry execution? EXPLAIN ANALYZE executes the DELETE and rolls back!
      const res = await c.query<{
        'QUERY PLAN': Array<{
          'Execution Time': number;
          'Planning Time': number;
          Plan: PlanNode;
        }>;
      }>({
        text: `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sqlObj.text}`,
        values: sqlObj.values,
      });
      const root = res.rows[0]['QUERY PLAN'][0];
      // Also capture actual deleted count in a second rollback? No, inspect ModifyTable Actual Rows!
      let deletedRows: number | null = null;
      const findDeleted = (n: PlanNode) => {
        if (n['Node Type'] === 'ModifyTable') {
          deletedRows = n['Actual Rows'] ?? 0;
        }
        for (const ch of n.Plans ?? []) findDeleted(ch);
      };
      findDeleted(root.Plan);
      await c.query('ROLLBACK');
      return {
        ok: true,
        execMs: +root['Execution Time'].toFixed(2),
        planMs: +root['Planning Time'].toFixed(2),
        deleted: deletedRows,
        planSummary: summarizePlan(root.Plan),
      };
    } catch (err: unknown) {
      await c.query('ROLLBACK').catch(() => {});
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : undefined;
      return {
        ok: false,
        timedOut: code === '57014',
        elapsedMs: +(performance.now() - t0).toFixed(2),
        code,
      };
    }
  };

  const results: Array<Record<string, unknown>> = [];
  for (const sc of scenarios) {
    const legacySql = legacyRetentionBatchSql({
      retentionDays: RETENTION_DAYS,
      assetId: sc.assetId,
      limit: sc.limit,
      now,
      after: sc.after ?? null,
    });
    const newSql = assetPriceSnapshotRetentionBatchSql({
      retentionDays: RETENTION_DAYS,
      assetId: sc.assetId,
      limit: sc.limit,
      now,
      after: sc.after ?? null,
    });

    if (warmup) {
      if (which === 'legacy' || which === 'both')
        await measureSql(legacySql, 45_000);
      if (which === 'improved' || which === 'both')
        await measureSql(newSql, 5_000);
    }

    const legacy5s =
      which === 'legacy' || which === 'both'
        ? await measureSql(legacySql, 5_000)
        : null;
    const legacyFull =
      legacy5s === null
        ? null
        : legacy5s.ok
          ? legacy5s
          : await measureSql(legacySql, 45_000);
    const new5s =
      which === 'improved' || which === 'both'
        ? await measureSql(newSql, 5_000)
        : null;

    // Exact deletion parity check when both ran!
    if (legacyFull?.ok && new5s?.ok && (await settles(c, newSql))) {
      assert.equal(
        new5s.deleted,
        legacyFull.deleted,
        `Parity mismatch on ${sc.name}: legacy=${legacyFull.deleted} new=${new5s.deleted}`,
      );
    }

    const bufferReductionPct =
      legacyFull?.ok && new5s?.ok && legacyFull.planSummary.totalBuffers > 0
        ? +(
            (1 -
              new5s.planSummary.totalBuffers /
                legacyFull.planSummary.totalBuffers) *
            100
          ).toFixed(2)
        : null;
    const speedupX =
      legacyFull?.ok && new5s?.ok && new5s.execMs > 0
        ? +(legacyFull.execMs / new5s.execMs).toFixed(1)
        : null;

    results.push({
      scenario: sc.name,
      deletedEqual:
        legacyFull?.ok && new5s?.ok
          ? new5s.deleted
          : new5s?.ok
            ? new5s.deleted
            : legacyFull?.ok
              ? legacyFull.deleted
              : null,
      legacyTimedOutAt5s: legacy5s ? !legacy5s.ok && legacy5s.timedOut : null,
      legacy:
        legacyFull === null
          ? null
          : legacyFull.ok
            ? {
                execMs: legacyFull.execMs,
                totalBuffers: legacyFull.planSummary.totalBuffers,
                sharedRead: legacyFull.planSummary.sharedRead,
                ioReadMs: legacyFull.planSummary.ioReadMs,
                hasBitmapAnd: legacyFull.planSummary.hasBitmapAnd,
                maxIndexLoops: legacyFull.planSummary.maxSnapshotIndexScanLoops,
              }
            : legacyFull,
      improved:
        new5s === null
          ? null
          : new5s.ok
            ? {
                execMs: new5s.execMs,
                totalBuffers: new5s.planSummary.totalBuffers,
                sharedRead: new5s.planSummary.sharedRead,
                ioReadMs: new5s.planSummary.ioReadMs,
                hasBitmapAnd: new5s.planSummary.hasBitmapAnd,
                hasSeqScan: new5s.planSummary.hasSeqScanOnSnapshots,
                maxIndexLoops: new5s.planSummary.maxSnapshotIndexScanLoops,
              }
            : new5s,
      bufferReductionPct,
      speedupX,
    });
  }

  console.log(
    JSON.stringify(
      {
        event: 'benchmark_explain_comparison',
        label,
        pgVersion: pg_version.split(' on ')[0],
        results,
      },
      null,
      2,
    ),
  );
}

async function runWorkerThroughputBenchmark(c: Client) {
  process.env.ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED = 'true';
  process.env.ASSET_PRICE_SNAPSHOT_RETENTION_DAYS = String(RETENTION_DAYS);
  process.env.ASSET_PRICE_SNAPSHOT_RETENTION_BATCH_SIZE = '1000';
  process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '20';

  const prisma = new PrismaService();
  await prisma.$connect();
  const locks = new OpsJobLockService(prisma);
  const runs = new OpsJobRunService(prisma);
  const worker = new AssetPriceSnapshotRetentionWorker(prisma, locks, runs);

  // Concurrent realtime INSERT workload while retention deletes!
  const { rows: activeAssets } = await c.query<{ id: string }>(
    `SELECT id FROM assets WHERE symbol LIKE 'BENCH_CRYPTO_%' ORDER BY symbol LIMIT 10`,
  );
  let stopIngest = false;
  const insertLatenciesMs: number[] = [];
  const ingestTask = (async () => {
    const ic = new Client({ connectionString: dbUrlRaw });
    await ic.connect();
    try {
      while (!stopIngest) {
        const t = performance.now();
        for (const a of activeAssets) {
          await ic.query(
            `INSERT INTO asset_price_snapshots
              (id, asset_id, price, price_krw, currency_code, source_type, source_name, effective_at, captured_at, created_at)
             VALUES (gen_random_uuid()::text, $1, 100.5, 140700, 'USD', 'provider_api', 'binance_spot_ws_ticker', clock_timestamp() AT TIME ZONE 'UTC', clock_timestamp() AT TIME ZONE 'UTC', clock_timestamp() AT TIME ZONE 'UTC')`,
            [a.id],
          );
        }
        insertLatenciesMs.push((performance.now() - t) / activeAssets.length);
        await new Promise((r) => setTimeout(r, 250));
      }
    } finally {
      await ic.end();
    }
  })();

  // Phase 1: 20 ticks at production default settings (20,000 scanned rows/tick = 5.76M/day cap)
  const tickMs: number[] = [];
  let defaultDeleted = 0;
  let defaultScanned = 0;
  let defaultBatches = 0;
  let defaultPartialFailures = 0;
  const tDefaultStart = performance.now();
  for (let i = 0; i < 20; i++) {
    const t = performance.now();
    const res = await worker.run();
    tickMs.push(performance.now() - t);
    defaultDeleted += res?.deletedCount ?? 0;
    defaultScanned += res?.scannedCount ?? 0;
    defaultBatches += res?.batchCount ?? 0;
    if (res?.partialFailure) defaultPartialFailures++;
  }
  const defaultElapsedS = (performance.now() - tDefaultStart) / 1000;

  // Phase 2: One sustained high-cap run (MAX_BATCHES=250 within 10s measurement or full 250k)
  // to measure raw deletion rate ceiling.
  process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '250';
  const tBurstStart = performance.now();
  const burstRes = await worker.run();
  const burstElapsedS = (performance.now() - tBurstStart) / 1000;

  stopIngest = true;
  await ingestTask;

  // Check bloat state (dead tuples accumulated without VACUUM!)
  const {
    rows: [bloatStat],
  } = await c.query<{ live: string; dead: string }>(
    `SELECT n_live_tup::bigint AS live, n_dead_tup::bigint AS dead
     FROM pg_stat_user_tables WHERE relname = 'asset_price_snapshots'`,
  );

  await prisma.$disconnect();

  const deletedPerDefaultTick = Math.round(defaultDeleted / 20);
  const projectedDailyAtDefaults = deletedPerDefaultTick * 288; // 288 5-min ticks/day
  const burstRowsPerSec = Math.round(
    (burstRes?.deletedCount ?? 0) / Math.max(0.001, burstElapsedS),
  );

  console.log(
    JSON.stringify(
      {
        event: 'benchmark_worker_throughput',
        defaultConfig20Ticks: {
          ticks: 20,
          totalDeleted: defaultDeleted,
          totalScanned: defaultScanned,
          totalBatches: defaultBatches,
          partialFailures: defaultPartialFailures,
          elapsedSeconds: +defaultElapsedS.toFixed(2),
          rowsPerSecond: Math.round(defaultDeleted / defaultElapsedS),
          tickMs: {
            p50: pct(tickMs, 50),
            p95: pct(tickMs, 95),
            max: pct(tickMs, 100),
          },
          avgDeletedPerTick: deletedPerDefaultTick,
          projectedDailyRowsAt288Ticks: projectedDailyAtDefaults,
          ratioVs201MInflow: +(projectedDailyAtDefaults / 2_010_000).toFixed(2),
        },
        burstRunMaxBatches250: {
          deleted: burstRes?.deletedCount ?? 0,
          scanned: burstRes?.scannedCount ?? 0,
          batches: burstRes?.batchCount ?? 0,
          elapsedSeconds: +burstElapsedS.toFixed(2),
          rowsPerSecond: burstRowsPerSec,
          rowsPerMinute: burstRowsPerSec * 60,
          partialFailure: burstRes?.partialFailure ?? false,
        },
        concurrentInsertPerRowMs: {
          samples: insertLatenciesMs.length,
          p50: pct(insertLatenciesMs, 50),
          p95: pct(insertLatenciesMs, 95),
          max: pct(insertLatenciesMs, 100),
        },
        postRunTableStatsNoVacuum: {
          nLiveTup: Number(bloatStat?.live ?? 0),
          nDeadTup: Number(bloatStat?.dead ?? 0),
        },
      },
      null,
      2,
    ),
  );
}

async function seedToxicInterleaved(c: Client) {
  const t0 = performance.now();
  const {
    rows: [{ now_ts }],
  } = await c.query<{ now_ts: string }>(
    `SELECT to_char(date_trunc('second', clock_timestamp() AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI:SS') AS now_ts`,
  );
  const E = Date.parse(`${now_ts}Z`);

  const ensureAsset = async (
    symbol: string,
    market: string,
    assetType: string,
    currency: string,
  ) => {
    const existing = await c.query<{ id: string }>(
      `SELECT id FROM assets WHERE symbol = $1`,
      [symbol],
    );
    if (existing.rows[0]) {
      await c.query(`DELETE FROM asset_price_snapshots WHERE asset_id = $1`, [
        existing.rows[0].id,
      ]);
      return existing.rows[0].id;
    }
    const {
      rows: [{ id }],
    } = await c.query<{ id: string }>(
      `INSERT INTO assets (id, symbol, name, market, currency_code, price_currency, settlement_currency, asset_type, updated_at)
       VALUES (gen_random_uuid()::text, $1, $1, $2, $3::"CurrencyCode", $3::"CurrencyCode", $3::"CurrencyCode", $4::"AssetType", now()) RETURNING id`,
      [symbol, market, currency, assetType],
    );
    return id;
  };

  const krxToxic = await ensureAsset(
    'TOXIC_KRX_SWITCH',
    'KOSPI',
    'domestic_stock',
    'KRW',
  );
  const usToxic = await ensureAsset(
    'TOXIC_US_EXTENDED',
    'NASDAQ',
    'us_stock',
    'USD',
  );
  const cryptoToxic = await ensureAsset(
    'TOXIC_CRYPTO_REST',
    'BINANCE',
    'crypto',
    'USD',
  );

  // 16 background filler assets interleaved row-by-row with the 3 toxic assets
  // so consecutive rows of each toxic asset land on DISTINCT 8KB heap pages,
  // reproducing real 270-asset 5s production heap scatter!
  const fillers: string[] = [];
  for (let i = 0; i < 16; i++) {
    fillers.push(
      await ensureAsset(`TOXIC_FILLER_${i}`, 'BINANCE', 'crypto', 'USD'),
    );
  }
  const padJson = `jsonb_build_object('truncated', false, 'pad', repeat('x', 500))`;

  // Insert 15,000 time ticks (Day -19 .. Day -18, AFTER bench-ended at Day -21, BEFORE bench-active at Day +30),
  // writing 1 row per toxic asset + 16 filler rows at EACH tick (~285,000 rows scattered across ~35,000 heap pages!):
  // - TOXIC_KRX_SWITCH: ticks 0..999 alternate KIS (even) & KOSCOM (odd) -> 500 KIS + 500 KOSCOM in batch 1,
  //   then ticks 1000..14999 are 100% KOSCOM (KIS discontinued -> every KIS row hits 10,000-row scan bound!)
  // - TOXIC_US_EXTENDED: ticks 0..499 are regular (15:15..16:00 ET), ticks 500..4499 are extended (4,000 rows),
  //   ticks 4500..14999 are next-day regular!
  // - TOXIC_CRYPTO_REST: ticks 0..999 have 1 REST row every 10 WS rows (100 REST rows in batch 1),
  //   ticks 1000..14999 are 100% WS (REST stopped -> every REST row hits 10,000-row scan bound!)
  const startMs = E - 19 * DAY;
  const allAssets = [krxToxic, usToxic, cryptoToxic, ...fillers];
  await c.query(
    `WITH ticks AS (
       SELECT tick, $1::timestamp + tick * interval '5 seconds' AS t
       FROM generate_series(0, 14999) tick
     ),
     slots AS (
       SELECT idx, asset_id FROM unnest($2::text[]) WITH ORDINALITY AS u(asset_id, idx)
     )
     INSERT INTO asset_price_snapshots
       (id, asset_id, price, price_krw, currency_code, source_type, source_name, source_timestamp, effective_at, captured_at, created_at, raw_payload_json)
     SELECT
       gen_random_uuid()::text,
       s.asset_id,
       100 + (tk.tick % 50),
       (100 + (tk.tick % 50)) * 1400,
       CASE WHEN s.idx = 1 THEN 'KRW'::"CurrencyCode" ELSE 'USD'::"CurrencyCode" END,
       'provider_api'::"AssetPriceSourceType",
       CASE
         WHEN s.idx = 1 THEN CASE WHEN tk.tick < 1000 AND (tk.tick % 2 = 0) THEN 'kis_krx_realtime_trade' ELSE 'koscom_krx_realtime_price' END
         WHEN s.idx = 2 THEN CASE WHEN tk.tick >= 500 AND tk.tick < 4500 THEN 'tiingo_us_extended_reference_price' ELSE 'tiingo_us_reference_price' END
         WHEN s.idx = 3 THEN CASE WHEN tk.tick < 1000 AND (tk.tick % 10 = 0) THEN 'binance_public_rest_24hr_ticker' ELSE 'binance_spot_ws_ticker' END
         ELSE 'binance_spot_ws_ticker'
       END,
       tk.t,
       tk.t,
       tk.t + interval '50 milliseconds',
       tk.t + interval '50 milliseconds',
       ${padJson}
     FROM ticks tk
     CROSS JOIN slots s
     ORDER BY tk.tick, s.idx`,
    [iso(startMs), allAssets],
  );
  await c.query('VACUUM ANALYZE asset_price_snapshots');
  console.log(
    JSON.stringify({
      event: 'benchmark_toxic_seed_complete',
      seconds: +((performance.now() - t0) / 1000).toFixed(1),
      interleavedTicks: 15000,
      assetsPerTick: allAssets.length,
      totalInserted: 15000 * allAssets.length,
    }),
  );
}

async function runToxicComparison(
  c: Client,
  label: string,
  which: 'legacy' | 'improved' | 'both',
  warmup: boolean,
) {
  const {
    rows: [{ now, pg_version }],
  } = await c.query<{ now: Date; pg_version: string }>(
    `SELECT clock_timestamp() AS now, version() AS pg_version`,
  );
  const findAsset = async (symbol: string) => {
    const { rows } = await c.query<{ id: string }>(
      `SELECT id FROM assets WHERE symbol = $1`,
      [symbol],
    );
    assert.ok(rows[0], `Missing toxic asset ${symbol}`);
    return rows[0].id;
  };
  const scenarios = [
    {
      name: 'toxic_krx_discontinued_kis_interleaved_1000',
      assetId: await findAsset('TOXIC_KRX_SWITCH'),
      limit: 1000,
    },
    {
      name: 'toxic_us_regular_to_extended_interleaved_1000',
      assetId: await findAsset('TOXIC_US_EXTENDED'),
      limit: 1000,
    },
    {
      name: 'toxic_crypto_stopped_rest_interleaved_1000',
      assetId: await findAsset('TOXIC_CRYPTO_REST'),
      limit: 1000,
    },
  ];

  const measureSql = async (sqlObj: Prisma.Sql, timeoutMs: number) => {
    const t0 = performance.now();
    await c.query('BEGIN');
    try {
      await c.query(`SET LOCAL statement_timeout = '${timeoutMs}ms'`);
      const res = await c.query<{
        'QUERY PLAN': Array<{
          'Execution Time': number;
          Plan: PlanNode;
        }>;
      }>({
        text: `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sqlObj.text}`,
        values: sqlObj.values,
      });
      const root = res.rows[0]['QUERY PLAN'][0];
      let deletedRows: number | null = null;
      const findDeleted = (n: PlanNode) => {
        if (n['Node Type'] === 'ModifyTable')
          deletedRows = n['Actual Rows'] ?? 0;
        for (const ch of n.Plans ?? []) findDeleted(ch);
      };
      findDeleted(root.Plan);
      await c.query('ROLLBACK');
      return {
        ok: true as const,
        execMs: +root['Execution Time'].toFixed(2),
        deleted: deletedRows,
        planSummary: summarizePlan(root.Plan),
      };
    } catch (err: unknown) {
      await c.query('ROLLBACK').catch(() => {});
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : undefined;
      return {
        ok: false as const,
        timedOut: code === '57014',
        elapsedMs: +(performance.now() - t0).toFixed(2),
        code,
      };
    }
  };

  const results: Array<Record<string, unknown>> = [];
  for (const sc of scenarios) {
    const legacySql = legacyRetentionBatchSql({
      retentionDays: RETENTION_DAYS,
      assetId: sc.assetId,
      limit: sc.limit,
      now,
    });
    const newSql = assetPriceSnapshotRetentionBatchSql({
      retentionDays: RETENTION_DAYS,
      assetId: sc.assetId,
      limit: sc.limit,
      now,
    });
    if (warmup) {
      if (which === 'legacy' || which === 'both')
        await measureSql(legacySql, 60_000);
      if (which === 'improved' || which === 'both')
        await measureSql(newSql, 5_000);
    }
    const legacy5s =
      which === 'legacy' || which === 'both'
        ? await measureSql(legacySql, 5_000)
        : null;
    const legacyFull =
      legacy5s === null
        ? null
        : legacy5s.ok
          ? legacy5s
          : await measureSql(legacySql, 60_000);
    const new5s =
      which === 'improved' || which === 'both'
        ? await measureSql(newSql, 5_000)
        : null;

    if (legacyFull?.ok && new5s?.ok && (await settles(c, newSql))) {
      assert.equal(
        new5s.deleted,
        legacyFull.deleted,
        `Toxic parity mismatch on ${sc.name}: legacy=${legacyFull.deleted} new=${new5s.deleted}`,
      );
    }
    results.push({
      scenario: sc.name,
      deletedEqual:
        legacyFull?.ok && new5s?.ok
          ? new5s.deleted
          : new5s?.ok
            ? new5s.deleted
            : legacyFull?.ok
              ? legacyFull.deleted
              : null,
      legacyTimedOutAt5s: legacy5s ? !legacy5s.ok && legacy5s.timedOut : null,
      legacy:
        legacyFull === null
          ? null
          : legacyFull.ok
            ? {
                execMs: legacyFull.execMs,
                totalBuffers: legacyFull.planSummary.totalBuffers,
                sharedRead: legacyFull.planSummary.sharedRead,
                ioReadMs: legacyFull.planSummary.ioReadMs,
                hasBitmapAnd: legacyFull.planSummary.hasBitmapAnd,
                maxIndexLoops: legacyFull.planSummary.maxSnapshotIndexScanLoops,
              }
            : legacyFull,
      improved:
        new5s === null
          ? null
          : new5s.ok
            ? {
                execMs: new5s.execMs,
                totalBuffers: new5s.planSummary.totalBuffers,
                sharedRead: new5s.planSummary.sharedRead,
                ioReadMs: new5s.planSummary.ioReadMs,
                hasBitmapAnd: new5s.planSummary.hasBitmapAnd,
                hasSeqScan: new5s.planSummary.hasSeqScanOnSnapshots,
                maxIndexLoops: new5s.planSummary.maxSnapshotIndexScanLoops,
              }
            : new5s,
      bufferReductionPct:
        legacyFull?.ok && new5s?.ok && legacyFull.planSummary.totalBuffers > 0
          ? +(
              (1 -
                new5s.planSummary.totalBuffers /
                  legacyFull.planSummary.totalBuffers) *
              100
            ).toFixed(2)
          : null,
      speedupX:
        legacyFull?.ok && new5s?.ok && new5s.execMs > 0
          ? +(legacyFull.execMs / new5s.execMs).toFixed(1)
          : null,
    });
  }
  console.log(
    JSON.stringify(
      {
        event: 'benchmark_toxic_comparison',
        label,
        pgVersion: pg_version.split(' on ')[0],
        results,
      },
      null,
      2,
    ),
  );
}

async function main() {
  const { mode, scale, label, which, warmup } = parseArgs(
    process.argv.slice(2),
  );
  const c = new Client({ connectionString: dbUrlRaw });
  await c.connect();
  try {
    if (mode === 'seed' || mode === 'all') {
      await seedDataset(c, scale);
    }
    if (mode === 'toxic-seed') {
      await seedToxicInterleaved(c);
    }
    if (mode === 'toxic-bench') {
      await runToxicComparison(c, label, which, warmup);
    }
    if (mode === 'bench' || mode === 'all') {
      await runExplainComparison(c, label, which, warmup);
    }
    if (mode === 'worker' || mode === 'all') {
      await runWorkerThroughputBenchmark(c);
    }
    if (mode === 'bloat') {
      // Run EXPLAIN comparison against dead-tuple bloated state!
      await runExplainComparison(
        c,
        `${label}_bloated_dead_tuples`,
        which,
        warmup,
      );
    }
  } finally {
    await c.end();
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
