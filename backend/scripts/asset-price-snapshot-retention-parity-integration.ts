/**
 * Proves that the retention batch deletes exactly the rows its predecessor
 * (one statement that read every row it needed, 4aa948f2) deletes, on a
 * disposable local *_test PostgreSQL.
 *
 * Every fixture is stored twice, as two assets with the same rows. The old
 * statement sweeps one copy, the current service the other, both at the same
 * instant and for both the former 14-day and the current 48-hour retention.
 * The kept keys must be equal. An independent oracle that applies Rules ③/④ by
 * definition checks both, so a shared mistake cannot pass.
 *
 * The fixtures are the shapes that timed out in production (2026-12-30): US
 * regular-session rows every few seconds beside extended-hours rows minutes
 * apart, across a weekend, a Monday holiday, an early close; a source with
 * fewer than 20 successors; one whose 20th successor is the 10,000th or
 * 10,001st row; hundreds of rows at one instant; several Season ends, two of
 * them equal; and random mixes swept with small and large batches.
 *
 *   ASSET_PRICE_SNAPSHOT_RETENTION_DB_INTEGRATION=1 DATABASE_URL=<local *_test> \
 *   pnpm tsx scripts/asset-price-snapshot-retention-parity-integration.ts
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../src/generated/prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  INLINE_PROBE_ROWS,
  SEASON_EVIDENCE_ROWS,
  SEASON_EVIDENCE_SCAN_ROWS,
  SnapshotLookahead,
} from '../src/providers/asset-price-snapshot-lookahead';
import {
  AssetPriceSnapshotRetentionService,
  assetPriceSnapshotRetentionBatchSql,
  type PriceSnapshotRetentionCursor,
} from '../src/providers/asset-price-snapshot-retention.service';
import { legacyRetentionBatchSql } from './lib/asset-price-snapshot-retention-legacy-sql';

const dbUrl = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid');
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(dbUrl.hostname) &&
    dbUrl.pathname.endsWith('_test'),
  'Use a disposable local *_test PostgreSQL database.',
);

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const REGULAR = 'tiingo_us_equity_price';
const EXTENDED = 'us_extended_hours_price';

type Row = {
  at: number;
  source: string | null;
  type?: 'provider_api' | 'admin_manual';
  price?: number;
  capturedAt?: number;
};
type Fixture = {
  name: string;
  assetType: 'us_stock' | 'domestic_stock' | 'crypto';
  rows: Row[];
  /** Competition Seasons' ends in force while this fixture is swept. */
  seasonEnds: number[];
  /** "Now", so that the sweep's cutoff falls where the fixture needs it. */
  now: number;
  retentionDays: number[];
  limits: number[];
};

const prisma = new PrismaService();
const service = new AssetPriceSnapshotRetentionService(prisma);
const created = { assets: [] as string[], seasons: [] as string[] };

/** Deterministic pseudo-random numbers, so that a failure can be repeated. */
function generator(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

/** One New York day of production's shape. `offset` is the UTC offset hours. */
function usDay(
  date: string,
  offset: number,
  session: { open?: number; close?: number } = {},
): Row[] {
  const midnight = Date.parse(`${date}T00:00:00Z`) + offset * HOUR;
  const open = midnight + (session.open ?? 9.5) * HOUR;
  const close = midnight + (session.close ?? 16) * HOUR;
  const rows: Row[] = [];
  // Extended hours: a row only when somebody trades, 5–40 minutes apart.
  const gaps = generator(Date.parse(date) / DAY);
  for (let at = midnight + 4 * HOUR; at < open; )
    rows.push({ at: (at += (5 + gaps() * 35) * MINUTE), source: EXTENDED });
  for (let at = close; at < midnight + 19.5 * HOUR; )
    rows.push({ at: (at += (5 + gaps() * 35) * MINUTE), source: EXTENDED });
  for (let at = open; at < close; at += 10 * SECOND)
    rows.push({ at, source: REGULAR });
  return rows.map((row) => ({ ...row, at: Math.round(row.at) }));
}

function fixtures(): Fixture[] {
  // Fri 2026-11-20 … Wed 2026-11-25 (EST, UTC-5), as in production.
  const farEnd = Date.parse('2099-12-31T00:00:00Z');
  const week = ['2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24'];
  const usWeek = week.flatMap((day) => usDay(day, 5));
  const wednesday = Date.parse('2026-11-25T14:00:00Z');
  // Thanksgiving (closed) and the 13:00 close on the day after it.
  const holiday = [
    ...usDay('2026-11-25', 5),
    ...usDay('2026-11-27', 5, { close: 13 }),
    ...usDay('2026-11-30', 5),
  ];
  const tuesday = Date.parse('2026-12-01T14:00:00Z');

  /** A sparse source whose 20th successor of its oldest row is that row's
   * `position`-th follower among all of the asset's rows. */
  const boundary = (position: number): Row[] => {
    const start = Date.parse('2026-11-02T00:00:00Z');
    const rows: Row[] = [{ at: start, source: 'sparse' }];
    for (let index = 1; index <= position; index++)
      rows.push({
        at: start + index * 5 * SECOND,
        source: index > position - SEASON_EVIDENCE_ROWS ? 'sparse' : 'dense',
      });
    return rows;
  };
  const afterBoundary = Date.parse('2026-11-20T00:00:00Z');

  /** Rows of three sources sharing instants, one instant with 700 rows. */
  const ties: Row[] = [];
  const tieStart = Date.parse('2026-11-02T03:00:00Z');
  for (let instant = 0; instant < 60; instant++)
    for (let index = 0; index < (instant === 30 ? 700 : 7); index++)
      ties.push({
        at: tieStart + instant * HOUR,
        source: ['one', 'two', null][index % 3],
        price: index % 11 === 0 ? 0 : 100,
        capturedAt: tieStart + instant * HOUR + (index % 5) * SECOND,
      });

  const list: Fixture[] = [
    {
      name: 'US weekend',
      assetType: 'us_stock',
      rows: usWeek,
      seasonEnds: [farEnd],
      now: wednesday,
      retentionDays: [2],
      limits: [50, 1_000],
    },
    {
      name: 'US weekend, former retention',
      assetType: 'us_stock',
      rows: usWeek,
      seasonEnds: [farEnd],
      now: wednesday + 11 * DAY,
      retentionDays: [14],
      limits: [1_000],
    },
    {
      name: 'US holiday and early close',
      assetType: 'us_stock',
      rows: holiday,
      // One Season ends during a regular session, two at the same instant
      // over the weekend.
      seasonEnds: [
        Date.parse('2026-11-27T16:00:00Z'),
        Date.parse('2026-11-28T15:00:00Z'),
        Date.parse('2026-11-28T15:00:00Z'),
        farEnd,
      ],
      now: tuesday + 2 * DAY,
      retentionDays: [2],
      limits: [250, 1_000],
    },
    {
      name: 'source with too few successors',
      assetType: 'domestic_stock',
      rows: boundary(3_000).filter(
        (row, index) => row.source === 'dense' || index < 2_990,
      ),
      seasonEnds: [farEnd],
      now: afterBoundary,
      retentionDays: [2],
      limits: [1_000],
    },
    ...[0, 1].map((beyond) => ({
      name: `20th successor at row ${SEASON_EVIDENCE_SCAN_ROWS + beyond}`,
      assetType: 'crypto' as const,
      rows: boundary(SEASON_EVIDENCE_SCAN_ROWS + beyond),
      seasonEnds: [farEnd],
      now: afterBoundary,
      retentionDays: [2],
      limits: [1_000],
    })),
    {
      name: 'identical instants',
      assetType: 'domestic_stock',
      rows: ties,
      seasonEnds: [tieStart + 30 * HOUR, farEnd],
      now: afterBoundary,
      retentionDays: [2],
      limits: [3, 40, 1_000],
    },
  ];

  for (let seed = 1; seed <= 24; seed++) {
    const random = generator(seed * 7_919);
    const sources = [REGULAR, EXTENDED, null, 'retired'];
    const rows: Row[] = [];
    let at = Date.parse('2026-10-30T00:00:00Z');
    let sparse = 0.5;
    const count = 300 + Math.floor(random() * 900);
    for (let index = 0; index < count; index++) {
      // Long stretches in which one source writes almost alone.
      if (index % 250 === 0) sparse = random() < 0.6 ? 0.985 : 0.4;
      if (random() < 0.9) at += Math.floor(random() * 6 * MINUTE);
      const source =
        random() < sparse
          ? REGULAR
          : sources[Math.floor(random() * (index < count / 2 ? 4 : 3))];
      const manual = random() < 0.01;
      rows.push({
        at,
        source: manual ? null : source,
        type: manual ? 'admin_manual' : 'provider_api',
        price: random() < 0.04 ? 0 : 100,
        capturedAt: at + (random() < 0.02 ? 3 * DAY : 0),
      });
    }
    list.push({
      name: `random ${seed}`,
      assetType: (['us_stock', 'domestic_stock', 'crypto'] as const)[seed % 3],
      rows,
      seasonEnds: [
        rows[Math.floor(random() * rows.length)].at,
        rows[Math.floor(random() * rows.length)].at + 1,
        ...(seed % 4 === 0 ? [] : [farEnd]),
      ],
      now: at + Math.floor((1 + random() * 2) * DAY),
      retentionDays: [2],
      limits: [[1, 7, 60, 300, 1_000][seed % 5]],
    });
  }
  return list;
}

async function store(fixture: Fixture): Promise<string> {
  const asset = await prisma.asset.create({
    data: {
      symbol: `RP${randomUUID().slice(0, 12)}`,
      name: 'retention parity fixture',
      market: fixture.assetType === 'us_stock' ? 'NASDAQ' : 'KRX',
      assetType: fixture.assetType,
      currencyCode: fixture.assetType === 'us_stock' ? 'USD' : 'KRW',
      isActive: false,
    },
  });
  created.assets.push(asset.id);
  for (let start = 0; start < fixture.rows.length; start += 4_000)
    await prisma.assetPriceSnapshot.createMany({
      data: fixture.rows.slice(start, start + 4_000).map((row, index) => ({
        // Ids decide ties: the same order in both copies.
        id: `${rowKey(start + index)}:${asset.id}`,
        assetId: asset.id,
        price: String(row.price ?? 100),
        currencyCode: 'USD' as const,
        sourceType: row.type ?? ('provider_api' as const),
        sourceName: row.source,
        effectiveAt: new Date(row.at),
        capturedAt: new Date(row.capturedAt ?? row.at),
        createdAt: new Date(row.at),
      })),
    });
  return asset.id;
}

/** A second asset with the same rows and the same order of ids. */
async function copyOf(assetId: string): Promise<string> {
  const source = await prisma.asset.findUniqueOrThrow({
    where: { id: assetId },
    select: {
      name: true,
      market: true,
      assetType: true,
      currencyCode: true,
      isActive: true,
    },
  });
  const copy = await prisma.asset.create({
    data: { ...source, symbol: `RP${randomUUID().slice(0, 12)}` },
  });
  created.assets.push(copy.id);
  await prisma.$executeRaw`
    INSERT INTO asset_price_snapshots
      (id, asset_id, price, currency_code, source_type, source_name, effective_at, captured_at, created_at)
    SELECT split_part(id, ':', 1) || ':' || ${copy.id}, ${copy.id}, price, currency_code,
      source_type, source_name, effective_at, captured_at, created_at
    FROM asset_price_snapshots WHERE asset_id = ${assetId}`;
  return copy.id;
}

const rowKey = (index: number) =>
  // Not in time order, so that ids and instants disagree.
  `${String((index * 7_919) % 100_003).padStart(6, '0')}-${index}`;

async function keptKeys(assetId: string): Promise<Set<string>> {
  const rows = await prisma.assetPriceSnapshot.findMany({
    where: { assetId },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id.split(':')[0]));
}

async function sweepLegacy(input: {
  assetId: string;
  retentionDays: number;
  limit: number;
  now: Date;
}) {
  let after: PriceSnapshotRetentionCursor | null = null;
  for (;;) {
    const [batch]: Array<{
      scanned: number;
      last_at: Date | null;
      last_id: string | null;
    }> = await prisma.$queryRaw(legacyRetentionBatchSql({ ...input, after }));
    if (batch.last_at !== null && batch.last_id !== null)
      after = { effectiveAt: batch.last_at, id: batch.last_id };
    if (batch.scanned < input.limit) return;
  }
}

/** Sweeps with one shared lookahead, as the worker does, or a new one a batch. */
async function sweepCurrent(input: {
  assetId: string;
  retentionDays: number;
  limit: number;
  now: Date;
  shared: boolean;
}) {
  let after: PriceSnapshotRetentionCursor | null = null;
  let readAhead = 0;
  let interruptions = 0;
  const shared = new SnapshotLookahead();
  for (let call = 0; ; call++) {
    let allowed = call % 3 === 0 ? 1 : Infinity;
    const batch = await service.deleteBatch({
      ...input,
      after,
      lookahead: input.shared ? shared : undefined,
      // Every third call is interrupted, as a run out of budget would be.
      mayReadAhead: input.shared
        ? () => Promise.resolve(allowed-- > 0)
        : undefined,
    });
    readAhead += batch.lookaheadRows;
    if (batch.deferred) {
      interruptions++;
      assert.equal(batch.deleted, 0, 'an unsettled batch deletes nothing');
      assert.equal(batch.next === after, true, 'and does not move the cursor');
      continue;
    }
    after = batch.next ?? after;
    if (batch.scanned < input.limit) return { readAhead, interruptions };
  }
}

/** Rules ③, ④ and ⑤–⑦ by their definition, one row at a time. */
function oracle(fixture: Fixture, retentionDays: number): Set<string> {
  const cutoff = fixture.now - retentionDays * DAY;
  const youngest = fixture.now - 2 * DAY;
  const zone =
    fixture.assetType === 'us_stock' ? 'America/New_York' : 'Asia/Seoul';
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: zone });
  const rows = fixture.rows.map((row, index) => ({
    ...row,
    key: rowKey(index),
    captured: row.capturedAt ?? row.at,
    positive: (row.price ?? 100) > 0,
    day: format.format(row.at),
    group: JSON.stringify([row.type ?? 'provider_api', row.source]),
  }));
  const ordered = [...rows].sort(
    (a, b) => a.at - b.at || (a.key < b.key ? -1 : 1),
  );
  const kept = new Set<string>();
  ordered.forEach((row, index) => {
    const isLast = !ordered.some(
      (other) =>
        other.group === row.group &&
        other.day === row.day &&
        (other.positive || !row.positive) &&
        (other.at > row.at ||
          (other.at === row.at &&
            (other.captured > row.captured ||
              (other.captured === row.captured && other.key > row.key)))),
    );
    const end = Math.min(...fixture.seasonEnds.filter((at) => at >= row.at));
    let successors = 0;
    let position = 0;
    for (
      let ahead = index + 1;
      ahead < ordered.length &&
      ordered[ahead].at <= end &&
      position < SEASON_EVIDENCE_SCAN_ROWS;
      ahead++
    ) {
      if (ordered[ahead].at === row.at) continue;
      position++;
      if (ordered[ahead].group === row.group && ordered[ahead].positive)
        successors++;
    }
    if (
      row.at >= cutoff ||
      row.captured >= cutoff ||
      row.captured >= youngest ||
      row.type === 'admin_manual' ||
      isLast ||
      (end !== Infinity && successors < SEASON_EVIDENCE_ROWS)
    )
      kept.add(row.key);
  });
  return kept;
}

/** What was read ahead can be outdated by the time a batch is judged with it. */
async function changedBetweenStatements() {
  const start = Date.parse('2026-11-02T03:00:00Z');
  const season = await prisma.season.create({
    data: {
      name: `retention-parity-${randomUUID()}`,
      status: 'active',
      startAt: new Date('2026-01-01T00:00:00Z'),
      endAt: new Date('2099-12-31T00:00:00Z'),
      initialCapitalKrw: '10000000',
      tradeFeeRate: '0.001',
      fxFeeRate: '0.001',
    },
  });
  created.seasons.push(season.id);
  // Three sparse rows, 300 dense ones, then `later` more sparse ones.
  const layout = (later: number): Row[] =>
    Array.from({ length: 303 + later }, (_, index) => ({
      at: start + index * MINUTE,
      source: index < 3 || index >= 303 ? 'sparse' : 'dense',
    }));
  const fixture = (rows: Row[]): Fixture => ({
    name: 'changed',
    assetType: 'domestic_stock',
    rows,
    seasonEnds: [Date.parse('2099-12-31T00:00:00Z')],
    now: start + 10 * DAY,
    retentionDays: [2],
    limits: [1],
  });
  const input = { retentionDays: 2, now: new Date(start + 10 * DAY) };

  // 1) A remembered successor is gone: the row that needed it stays.
  const shrunk = await store(fixture(layout(SEASON_EVIDENCE_ROWS)));
  const lookahead = new SnapshotLookahead();
  const first = await service.deleteBatch({
    ...input,
    assetId: shrunk,
    limit: 2,
    lookahead,
  });
  assert.equal(first.deleted, 2);
  assert.ok(first.lookaheadRows > INLINE_PROBE_ROWS);
  await prisma.assetPriceSnapshot.delete({
    where: { id: `${rowKey(310)}:${shrunk}` },
  });
  const second = await service.deleteBatch({
    ...input,
    assetId: shrunk,
    limit: 1,
    after: first.next,
    lookahead,
  });
  assert.deepEqual(
    [second.scanned, second.deleted, second.lookaheadRows],
    [1, 0, 0],
    'judged from memory, but against the rows that exist now',
  );

  // 2) A late price lands inside the batch while the rows ahead are read: the
  // batch now ends one row earlier, and is judged again from there. Its last
  // row then has exactly 20 successors, one more than the evidence shows that
  // was read for the batch as it was.
  const grown = await store(fixture(layout(SEASON_EVIDENCE_ROWS - 1)));
  let inserted = false;
  const batch = await service.deleteBatch({
    ...input,
    assetId: grown,
    limit: 3,
    mayReadAhead: async () => {
      if (!inserted) {
        inserted = true;
        await prisma.assetPriceSnapshot.create({
          data: {
            id: `late:${grown}`,
            assetId: grown,
            price: '100',
            currencyCode: 'USD',
            sourceType: 'provider_api',
            sourceName: 'sparse',
            effectiveAt: new Date(start + MINUTE / 2),
            capturedAt: new Date(start + MINUTE / 2),
            createdAt: new Date(start + MINUTE / 2),
          },
        });
      }
      return true;
    },
  });
  assert.deepEqual(
    [batch.deferred, batch.scanned, batch.deleted],
    [false, 3, 3],
  );
  assert.deepEqual(batch.next, {
    effectiveAt: new Date(start + MINUTE),
    id: `${rowKey(1)}:${grown}`,
  });
  await prisma.assetPriceSnapshot.deleteMany({
    where: { assetId: { in: [shrunk, grown] } },
  });
  await prisma.season.delete({ where: { id: season.id } });
}

/** The point of the change, independent of any clock: what one statement reads
 * must not depend on how far away the next price of a sparse source is. */
async function boundedReads() {
  const fixture = fixtures()[0];
  const season = await prisma.season.create({
    data: {
      name: `retention-parity-${randomUUID()}`,
      status: 'active',
      startAt: new Date('2026-01-01T00:00:00Z'),
      endAt: new Date(fixture.seasonEnds[0]),
      initialCapitalKrw: '10000000',
      tradeFeeRate: '0.001',
      fxFeeRate: '0.001',
    },
  });
  created.seasons.push(season.id);
  const assetId = await store(fixture);
  await prisma.$executeRaw`ANALYZE asset_price_snapshots`;
  // The batch that stood still in production: extended-hours rows of Monday
  // morning, with the whole regular session before the next ones.
  const after = {
    effectiveAt: new Date('2026-11-23T13:30:00Z'),
    id: '',
  };
  const input = {
    assetId,
    retentionDays: 2,
    limit: 50,
    now: new Date(fixture.now + DAY),
    after,
  };
  type Node = {
    'Relation Name'?: string;
    'Actual Rows': number;
    'Actual Loops': number;
    'Rows Removed by Filter'?: number;
    Plans?: Node[];
  };
  const rowsRead = async (statement: Prisma.Sql): Promise<number> => {
    const plan = await prisma
      .$transaction(async (tx) => {
        const [row] = await tx.$queryRaw<
          Array<{ 'QUERY PLAN': Array<{ Plan: Node }> }>
        >(Prisma.sql`EXPLAIN (ANALYZE, FORMAT JSON) ${statement}`);
        throw new RolledBack(row['QUERY PLAN'][0].Plan);
      })
      .catch((error: unknown) => {
        if (error instanceof RolledBack) return error.plan as Node;
        throw error;
      });
    const read = (node: Node): number =>
      (node['Relation Name'] === 'asset_price_snapshots'
        ? (node['Actual Rows'] + (node['Rows Removed by Filter'] ?? 0)) *
          node['Actual Loops']
        : 0) + (node.Plans ?? []).reduce((sum, child) => sum + read(child), 0);
    return read(plan);
  };
  const before = await rowsRead(legacyRetentionBatchSql(input));
  const now = await rowsRead(assetPriceSnapshotRetentionBatchSql(input));
  assert.ok(before > 2_000, `the fixture shows the problem: ${before}`);
  assert.ok(now < 500, `one statement still reads ${now} rows`);
  console.log(
    `bounded reads ok: a 50-row batch read ${before} rows in one statement before, ${now} now`,
  );
  await prisma.assetPriceSnapshot.deleteMany({ where: { assetId } });
  await prisma.season.delete({ where: { id: season.id } });
}

class RolledBack extends Error {
  constructor(readonly plan: unknown) {
    super('rolled back');
  }
}

const difference = (left: Set<string>, right: Set<string>) =>
  [...left].filter((key) => !right.has(key)).slice(0, 5);

async function main() {
  await prisma.$connect();
  const foreignEnds =
    (await prisma.season.count()) + (await prisma.generalSeason.count());
  assert.equal(foreignEnds, 0, 'run on a database without Seasons');
  // Both statements and the oracle share these: protection must not change by
  // changing them.
  assert.deepEqual(
    [SEASON_EVIDENCE_ROWS, SEASON_EVIDENCE_SCAN_ROWS],
    [20, 10_000],
  );
  let compared = 0;
  let rowsCompared = 0;
  let totalReadAhead = 0;
  let totalInterruptions = 0;
  try {
    await changedBetweenStatements();
    await boundedReads();
    for (const fixture of fixtures()) {
      const seasons = await Promise.all(
        fixture.seasonEnds.map((endAt) =>
          prisma.season.create({
            data: {
              name: `retention-parity-${randomUUID()}`,
              status: 'ended',
              startAt: new Date(Date.parse('2026-01-01T00:00:00Z')),
              endAt: new Date(endAt),
              initialCapitalKrw: '10000000',
              tradeFeeRate: '0.001',
              fxFeeRate: '0.001',
            },
          }),
        ),
      );
      created.seasons.push(...seasons.map((season) => season.id));
      for (const retentionDays of fixture.retentionDays) {
        const expected =
          fixture.rows.length <= 12_000
            ? oracle(fixture, retentionDays)
            : undefined;
        for (const limit of fixture.limits) {
          const label = `${fixture.name}, ${retentionDays} d, limit ${limit}`;
          const now = new Date(fixture.now);
          const old = await store(fixture);
          const [fresh, shared] = await Promise.all([copyOf(old), copyOf(old)]);
          const input = { retentionDays, limit, now };
          const [, , sweep] = await Promise.all([
            sweepLegacy({ ...input, assetId: old }),
            sweepCurrent({ ...input, assetId: fresh, shared: false }),
            sweepCurrent({ ...input, assetId: shared, shared: true }),
          ]);
          const keptOld = await keptKeys(old);
          for (const assetId of [fresh, shared]) {
            const kept = await keptKeys(assetId);
            assert.deepEqual(
              {
                keptOnlyBefore: difference(keptOld, kept),
                keptOnlyNow: difference(kept, keptOld),
              },
              { keptOnlyBefore: [], keptOnlyNow: [] },
              label,
            );
          }
          if (expected)
            assert.deepEqual(
              {
                deletedAgainstRules: difference(expected, keptOld),
                keptWithoutRule: difference(keptOld, expected),
              },
              { deletedAgainstRules: [], keptWithoutRule: [] },
              `${label}: oracle`,
            );
          assert.ok(
            keptOld.size < fixture.rows.length || fixture.rows.length < 400,
            `${label}: the fixture deletes something`,
          );
          compared++;
          rowsCompared += fixture.rows.length;
          totalReadAhead += sweep.readAhead;
          totalInterruptions += sweep.interruptions;
          if (!fixture.name.startsWith('random'))
            console.log(
              `parity ok: ${label}: ${fixture.rows.length} rows, ${keptOld.size} kept, ${sweep.readAhead} read ahead`,
            );
          await prisma.assetPriceSnapshot.deleteMany({
            where: { assetId: { in: [old, fresh, shared] } },
          });
        }
      }
      await prisma.season.deleteMany({
        where: { id: { in: seasons.map((season) => season.id) } },
      });
    }
    assert.ok(
      totalReadAhead > INLINE_PROBE_ROWS && totalInterruptions > 0,
      'the fixtures exercised the read-ahead and its interruption',
    );
    console.log(
      `asset price snapshot retention parity ok: ${compared} sweeps, ${rowsCompared} rows, ${totalReadAhead} read ahead, ${totalInterruptions} interrupted`,
    );
  } finally {
    await prisma.assetPriceSnapshot.deleteMany({
      where: { assetId: { in: created.assets } },
    });
    await prisma.asset.deleteMany({ where: { id: { in: created.assets } } });
    await prisma.season.deleteMany({ where: { id: { in: created.seasons } } });
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
