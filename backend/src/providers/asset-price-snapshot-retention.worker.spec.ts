jest.mock('../generated/prisma/client', () => ({ Prisma: {} }));
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('../ops/ops-job-lock.service', () => ({
  OpsJobLockService: class {},
}));
jest.mock('../ops/ops-job-run.service', () => ({ OpsJobRunService: class {} }));
jest.mock('./asset-price-snapshot-retention.service', () => ({
  AssetPriceSnapshotRetentionService: class {
    deleteBatch(): Promise<unknown> {
      return Promise.resolve({
        deleted: 0,
        scanned: 0,
        next: null,
        skippedLocked: 0,
        tempProtected: 0,
        minTempAt: null,
        minTempUnlockAt: null,
        lookaheadRows: 0,
        deferred: false,
      });
    }
  },
}));
import { Logger } from '@nestjs/common';
import {
  AssetPriceSnapshotRetentionService,
  type PriceSnapshotRetentionBatch,
  type PriceSnapshotRetentionCursor,
} from './asset-price-snapshot-retention.service';
import {
  ASSET_COOLDOWN_SCHEDULE_MS,
  AssetPriceSnapshotRetentionWorker,
  FULL_RESCAN_INTERVAL_MS,
  MIN_ADAPTIVE_BATCH_SIZE,
  STALLED_AFTER_FAILURES,
} from './asset-price-snapshot-retention.worker';
import type { SnapshotLookahead } from './asset-price-snapshot-lookahead';
import { assetPriceSnapshotRetentionConfig } from './asset-price-snapshot-retention.config';
import {
  RETENTION_BACKLOG_AFTER,
  RETENTION_FAILING_AFTER,
} from '../futures/futures-retention-health';

const NOW = new Date('2026-10-16T00:00:00.000Z');
const events = (spy: jest.SpyInstance) =>
  spy.mock.calls
    .map(([line]) => String(line))
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);

const pgError = (originalCode: string, message = 'pg error') =>
  Object.assign(new Error(message), {
    code: 'P2010',
    meta: {
      driverAdapterError: {
        cause: { kind: 'postgres', originalCode },
      },
    },
  });

const timeout = () => pgError('57014', 'canceled');
const fkViolation = () => pgError('23503', 'foreign key violation');
const connectionLost = () => pgError('08006', 'connection failure');
const diskFull = () => pgError('53100', 'No space left on device');

const cursor = (id: string, offsetMs = 15e8) => ({
  effectiveAt: new Date(NOW.getTime() - offsetMs),
  id,
});

const batchResult = (
  partial: Partial<PriceSnapshotRetentionBatch> = {},
): PriceSnapshotRetentionBatch => ({
  deleted: 0,
  scanned: 0,
  next: null,
  skippedLocked: 0,
  tempProtected: 0,
  minTempAt: null,
  minTempUnlockAt: null,
  lookaheadRows: 0,
  deferred: false,
  ...partial,
});

type StateRow = {
  assetId: string;
  cursorEffectiveAt: Date | null;
  cursorId: string | null;
  sweepCompleted: boolean;
  isFullRescan: boolean;
  lastSweptAt: Date | null;
  lastFullRescanAt: Date | null;
  recheckEffectiveAt: Date | null;
  recheckDueAt: Date | null;
  consecutiveFailures: number;
  lastFailureKind: string | null;
  lastFailedAt: Date | null;
  cooldownUntil: Date | null;
  adaptiveBatchSize: number | null;
};

const stateRow = (
  assetId: string,
  partial: Partial<StateRow> = {},
): StateRow => ({
  assetId,
  cursorEffectiveAt: null,
  cursorId: null,
  sweepCompleted: false,
  isFullRescan: false,
  lastSweptAt: null,
  lastFullRescanAt: NOW,
  recheckEffectiveAt: null,
  recheckDueAt: null,
  consecutiveFailures: 0,
  lastFailureKind: null,
  lastFailedAt: null,
  cooldownUntil: null,
  adaptiveBatchSize: null,
  ...partial,
});

describe('asset price snapshot retention configuration', () => {
  it('is off by default with the 48-hour policy, the normal pace and strict values', () => {
    expect(assetPriceSnapshotRetentionConfig({})).toEqual({
      enabled: false,
      retentionDays: 2,
      batchSize: 1000,
      maxBatches: 20,
      maxRowsPerRun: 20000,
      intervalMs: 300000,
      maxRunMs: 60000,
      boosted: false,
    });
    for (const days of ['2', '14', '30'])
      expect(
        assetPriceSnapshotRetentionConfig({
          ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED: 'true',
          ASSET_PRICE_SNAPSHOT_RETENTION_DAYS: days,
        }),
      ).toMatchObject({ enabled: true, retentionDays: Number(days) });
    for (const env of [
      { ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED: 'yes' },
      // Never shorter than the approved 48-hour policy, and never silently
      // replaced by it.
      { ASSET_PRICE_SNAPSHOT_RETENTION_DAYS: '1' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_DAYS: '0' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_DAYS: '' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_DAYS: '-2' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_DAYS: '2.5' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_DAYS: '2d' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_DAYS: '3651' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_BATCH_SIZE: '10001' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES: '0' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES: '1001' },
      // The job must rest at least as long as it may run.
      { ASSET_PRICE_SNAPSHOT_RETENTION_INTERVAL_SECONDS: '119' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_INTERVAL_SECONDS: '3601' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_INTERVAL_SECONDS: '3m' },
    ])
      expect(() => assetPriceSnapshotRetentionConfig(env)).toThrow();
  });

  it('is boosted only by an explicit setting, interval and rows independently', () => {
    const boosted = {
      ASSET_PRICE_SNAPSHOT_RETENTION_INTERVAL_SECONDS: '180',
      ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES: '30',
    };
    expect(assetPriceSnapshotRetentionConfig(boosted)).toMatchObject({
      intervalMs: 180000,
      maxRowsPerRun: 30000,
      maxRunMs: 60000,
      boosted: true,
    });
    for (const [name, value] of Object.entries(boosted))
      expect(assetPriceSnapshotRetentionConfig({ [name]: value }).boosted).toBe(
        true,
      );
    // Production's former 250 × 80 is the normal pace in smaller batches.
    expect(
      assetPriceSnapshotRetentionConfig({
        ASSET_PRICE_SNAPSHOT_RETENTION_BATCH_SIZE: '250',
        ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES: '80',
        ASSET_PRICE_SNAPSHOT_RETENTION_INTERVAL_SECONDS: '600',
      }),
    ).toMatchObject({ maxRowsPerRun: 20000, boosted: false });
  });
});

describe('AssetPriceSnapshotRetentionWorker', () => {
  const saved = { ...process.env };
  const locks = {
    acquireLock: jest.fn(),
    extendLock: jest.fn(),
    releaseLock: jest.fn(),
  };
  const runs = {
    createRunning: jest.fn(),
    recordSucceeded: jest.fn<
      Promise<void>,
      [string, { finishedAt: Date; resultJson?: Record<string, unknown> }]
    >(),
    recordFailed: jest.fn<
      Promise<void>,
      [
        string,
        {
          finishedAt: Date;
          errorCode?: string;
          errorMessage?: string;
          resultJson?: Record<string, unknown>;
        },
      ]
    >(),
  };
  let dbNow = NOW;
  let stateStore: Map<string, StateRow>;
  const prisma = {
    $queryRaw: jest.fn(() => Promise.resolve([{ now: dbNow }])),
    asset: {
      findMany: jest.fn(() =>
        Promise.resolve([{ id: 'a1' }, { id: 'a2' }, { id: 'a3' }]),
      ),
    },
    assetPriceSnapshotRetentionState: {
      findMany: jest.fn(() => Promise.resolve([...stateStore.values()])),
      upsert: jest.fn(
        ({
          where,
          create,
          update,
        }: {
          where: { assetId: string };
          create: StateRow;
          update: Omit<StateRow, 'assetId'>;
        }) => {
          const next: StateRow = stateStore.has(where.assetId)
            ? { assetId: where.assetId, ...update }
            : { ...create };
          stateStore.set(where.assetId, next);
          return Promise.resolve(next);
        },
      ),
    },
  };
  let worker: AssetPriceSnapshotRetentionWorker;
  let deleteBatch: jest.SpyInstance<
    Promise<PriceSnapshotRetentionBatch>,
    [
      {
        retentionDays: number;
        assetId: string;
        limit: number;
        now?: Date;
        after?: PriceSnapshotRetentionCursor | null;
        lookahead?: SnapshotLookahead;
        mayReadAhead?: () => Promise<boolean>;
      },
    ]
  >;
  let error: jest.SpyInstance;
  let warn: jest.SpyInstance;

  const newWorker = () =>
    new AssetPriceSnapshotRetentionWorker(
      prisma as never,
      locks as never,
      runs as never,
    );

  beforeEach(() => {
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED = 'true';
    dbNow = NOW;
    stateStore = new Map();
    for (const mock of [
      ...Object.values(locks),
      ...Object.values(runs),
      prisma.$queryRaw,
      prisma.asset.findMany,
      prisma.assetPriceSnapshotRetentionState.findMany,
      prisma.assetPriceSnapshotRetentionState.upsert,
    ])
      mock.mockClear();
    prisma.$queryRaw.mockImplementation(() =>
      Promise.resolve([{ now: dbNow }]),
    );
    prisma.asset.findMany.mockImplementation(() =>
      Promise.resolve([{ id: 'a1' }, { id: 'a2' }, { id: 'a3' }]),
    );
    locks.acquireLock.mockResolvedValue({
      acquired: true,
      ownerId: 'owner',
      lockKey: 'asset_price_snapshot_retention:current',
    });
    locks.extendLock.mockResolvedValue(true);
    locks.releaseLock.mockResolvedValue(true);
    runs.createRunning.mockImplementation(() =>
      Promise.resolve({ id: 'run', startedAt: dbNow }),
    );
    deleteBatch = jest
      .spyOn(AssetPriceSnapshotRetentionService.prototype, 'deleteBatch')
      .mockResolvedValue(batchResult());
    worker = newWorker();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(() => {
    worker.onModuleDestroy();
    process.env = { ...saved };
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('does nothing while disabled', async () => {
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED = 'false';
    jest.useFakeTimers();
    worker.onModuleInit();
    jest.advanceTimersByTime(3600000);
    expect(await worker.run()).toBeUndefined();
    expect(locks.acquireLock).not.toHaveBeenCalled();
    expect(deleteBatch).not.toHaveBeenCalled();
  });

  /** [asset, cursor id] of every batch asked for. */
  const asked = () =>
    deleteBatch.mock.calls.map(([scope]) => [
      scope.assetId,
      scope.after?.id ?? null,
    ]);

  /** The first batch asked for of one asset. */
  const firstOf = (assetId: string) =>
    deleteBatch.mock.calls.find(([scope]) => scope.assetId === assetId)?.[0];

  it('sweeps every asset to cutoff and persists per-asset cursors across restarts', async () => {
    deleteBatch
      .mockResolvedValueOnce(
        batchResult({ deleted: 990, scanned: 1000, next: cursor('x') }),
      )
      .mockResolvedValueOnce(
        batchResult({ deleted: 0, scanned: 0, next: null }),
      )
      .mockResolvedValueOnce(
        batchResult({
          deleted: 3,
          scanned: 3,
          next: cursor('z', 14e8),
          lookaheadRows: 40,
        }),
      )
      .mockResolvedValueOnce(
        batchResult({ deleted: 5, scanned: 7, next: cursor('y') }),
      );
    const result = await worker.run();
    expect(result).toEqual({
      cutoff: '2026-10-14T00:00:00.000Z',
      retentionHours: 48,
      maxRowsPerRun: 20000,
      intervalSeconds: 300,
      boosted: false,
      deletedCount: 998,
      scannedCount: 1010,
      lookaheadCount: 40,
      batchCount: 4,
      assetCount: 3,
      assetsSwept: 3,
      assetsSkippedCooldown: 0,
      assetsDeferred: 0,
      stalledAssetCount: 0,
      lagHours: 0,
      progress: 'caught_up',
      failedAssetCount: 0,
      failedAssets: [],
      partialFailure: false,
      batchLimitReached: false,
    });
    // One batch at a time, never-swept assets first.
    expect(asked()).toEqual([
      ['a1', null],
      ['a2', null],
      ['a3', null],
      ['a1', 'x'],
    ]);
    expect(deleteBatch.mock.calls[0][0]).toMatchObject({
      retentionDays: 2,
      limit: 1000,
      now: NOW,
    });
    expect(runs.recordSucceeded.mock.calls[0][1].resultJson).toEqual(result);

    // Simulated server restart: a brand-new worker instance resumes each asset
    // from its persisted DB cursor without re-scanning already-examined rows.
    dbNow = new Date(NOW.getTime() + 5 * 60_000);
    deleteBatch.mockReset().mockResolvedValue(batchResult());
    const restarted = newWorker();
    await restarted.run();
    expect(asked()).toEqual([
      ['a2', null],
      ['a1', 'y'],
      ['a3', 'z'],
    ]);
  });

  it('continues from the cursors of the former 14-day policy without a rescan', async () => {
    // Swept to 14 days ago an hour ago; the policy is now 48 hours.
    const former = cursor('at-14-days', 14 * 24 * 3600_000);
    for (const assetId of ['a1', 'a2', 'a3'])
      stateStore.set(
        assetId,
        stateRow(assetId, {
          cursorEffectiveAt: former.effectiveAt,
          cursorId: former.id,
          sweepCompleted: true,
          isFullRescan: false,
          lastSweptAt: new Date(NOW.getTime() - 3600_000),
          lastFullRescanAt: new Date(NOW.getTime() - 3600_000),
        }),
      );
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '1';
    deleteBatch.mockResolvedValue(
      batchResult({
        deleted: 1000,
        scanned: 1000,
        next: cursor('a1-on', 13 * 24 * 3600_000),
      }),
    );
    const result = await worker.run();
    expect(asked()).toEqual([['a1', 'at-14-days']]);
    // The two assets this run did not reach are 12 days behind the new cutoff,
    // not caught up because they had reached the old one; the third is at 11.
    expect(result).toMatchObject({ lagHours: 280, batchLimitReached: true });
  });

  it('always takes the asset that is furthest behind, but no asset more than a quarter of a run while others wait', async () => {
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '8';
    const hour = 3600_000;
    const at: Record<string, number> = {
      a1: 100 * hour,
      a2: 60 * hour,
      a3: 61 * hour,
    };
    for (const [assetId, offset] of Object.entries(at))
      stateStore.set(
        assetId,
        stateRow(assetId, {
          cursorEffectiveAt: cursor('', offset).effectiveAt,
          cursorId: `${assetId}-${offset / hour}`,
        }),
      );
    deleteBatch.mockImplementation(({ assetId }) => {
      at[assetId] -= hour;
      return Promise.resolve(
        batchResult({
          deleted: 1000,
          scanned: 1000,
          next: cursor(`${assetId}-${at[assetId] / hour}`, at[assetId]),
        }),
      );
    });
    await worker.run();
    expect(asked()).toEqual([
      // a1 is 40 hours behind the others: its quarter first …
      ['a1', 'a1-100'],
      ['a1', 'a1-99'],
      // … then the others side by side in time, until each had its quarter.
      ['a3', 'a3-61'],
      ['a2', 'a2-60'],
      ['a3', 'a3-60'],
      ['a2', 'a2-59'],
      ['a1', 'a1-98'],
      ['a1', 'a1-97'],
    ]);
  });

  it('finishes a pass over many assets when each needs only a short batch', async () => {
    prisma.asset.findMany.mockResolvedValueOnce(
      Array.from({ length: 150 }, (_, k) => ({ id: `asset-${k}` })),
    );
    deleteBatch.mockResolvedValue(
      batchResult({ deleted: 2, scanned: 12, next: cursor('s') }),
    );
    const result = await worker.run();
    expect(result?.assetsSwept).toBe(150);
    expect(result?.batchLimitReached).toBe(false);
    expect(worker.getStatus().saturatedRuns).toBe(0);
  });

  it('stops at the per-run row cap and resumes the capped assets even after a restart', async () => {
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '2';
    // a1 finishes in 1 short batch; a2 and a3 use up the cap.
    deleteBatch
      .mockResolvedValueOnce(
        batchResult({ deleted: 10, scanned: 10, next: cursor('a1-end', 12e8) }),
      )
      .mockResolvedValueOnce(
        batchResult({ deleted: 1000, scanned: 1000, next: cursor('a2-b1') }),
      )
      .mockResolvedValueOnce(
        batchResult({
          deleted: 990,
          scanned: 990,
          next: cursor('a3-b1', 14e8),
        }),
      );
    const first = await worker.run();
    expect(deleteBatch.mock.calls.map(([call]) => call.limit)).toEqual([
      1000, 1000, 990,
    ]);
    expect(first?.scannedCount).toBe(2000);
    expect(first?.batchLimitReached).toBe(true);
    // A batch cut short by the cap is not a finished asset.
    expect(stateStore.get('a3')?.sweepCompleted).toBe(false);
    expect(first?.assetsSwept).toBe(1);
    expect(deleteBatch).toHaveBeenCalledTimes(3);

    dbNow = new Date(NOW.getTime() + 5 * 60_000);
    deleteBatch
      .mockReset()
      .mockResolvedValue(batchResult({ scanned: 5, next: cursor('done') }));
    const restarted = newWorker();
    await restarted.run();
    expect(asked()).toEqual([
      ['a2', 'a2-b1'],
      ['a3', 'a3-b1'],
      ['a1', 'a1-end'],
    ]);
  });

  /** Every asset has rows left; `rows` says how many a batch may find. */
  const backlogOf = (rows: Record<string, number>, deletedShare = 1) => {
    const left = { ...rows };
    deleteBatch.mockImplementation(({ assetId, limit }) => {
      const scanned = Math.min(limit, left[assetId]);
      left[assetId] -= scanned;
      return Promise.resolve(
        batchResult({
          deleted: Math.floor(scanned * deletedShare),
          scanned,
          next: cursor(`${assetId}-${left[assetId]}`, 15e8 - rows[assetId]),
        }),
      );
    });
    return left;
  };

  it.each([
    ['normal', {}, 20_000],
    ['boosted', { MAX_BATCHES: '30', INTERVAL_SECONDS: '180' }, 30_000],
    ['uneven sizes', { BATCH_SIZE: '700', MAX_BATCHES: '3' }, 2_100],
  ])(
    'examines exactly the configured rows and no more: %s',
    async (_, settings, cap) => {
      for (const [name, value] of Object.entries(settings))
        process.env[`ASSET_PRICE_SNAPSHOT_RETENTION_${name}`] = value;
      // Whole batches only, then short ones that leave an odd remainder, with
      // most rows kept by the protection rules: those count as examined too.
      for (const rows of [
        { a1: 1e6, a2: 1e6, a3: 1e6 },
        { a1: 13, a2: 1_207, a3: 1e6 },
      ]) {
        stateStore.clear();
        const left = backlogOf(rows, 0.1);
        const result = await worker.run();
        const examined = (['a1', 'a2', 'a3'] as const).reduce(
          (sum, id) => sum + rows[id] - left[id],
          0,
        );
        expect(examined).toBe(cap);
        expect(result).toMatchObject({
          scannedCount: cap,
          batchLimitReached: true,
        });
      }
    },
  );

  it('goes below the smallest adaptive size for the rest of the cap, without changing the size of the asset', async () => {
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '1';
    stateStore.set('a2', stateRow('a2', { adaptiveBatchSize: 400 }));
    const left = backlogOf({ a1: 970, a2: 5_000, a3: 0 });
    const first = await worker.run();
    const limits = () =>
      deleteBatch.mock.calls.map(([call]) => [call.assetId, call.limit]);
    // a3 has nothing; a2 gets the 30 rows that are left, below the floor of 50.
    expect(limits()).toEqual([
      ['a1', 1000],
      ['a2', 30],
    ]);
    expect(first?.scannedCount).toBe(1000);
    expect(stateStore.get('a2')).toMatchObject({
      adaptiveBatchSize: 400,
      cursorId: 'a2-4970',
      sweepCompleted: false,
    });
    // After a restart it goes on behind those 30 rows, at its own size.
    deleteBatch.mockClear();
    stateStore.set('a1', { ...stateStore.get('a1')!, cooldownUntil: null });
    dbNow = new Date(NOW.getTime() + 5 * 60_000);
    await newWorker().run();
    expect(
      deleteBatch.mock.calls.find(([call]) => call.assetId === 'a2')?.[0],
    ).toMatchObject({ limit: 400, after: { id: 'a2-4970' } });
    expect(left.a2).toBeLessThan(4_970);
  });

  it('keeps to the cap through a timeout, its retry and a stopped read-ahead', async () => {
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '1';
    prisma.asset.findMany.mockResolvedValueOnce([{ id: 'a1' }]);
    stateStore.set('a1', stateRow('a1', { adaptiveBatchSize: 600 }));
    // 400 rows are left after the first batch; the second times out with them
    // and is tried once more.
    deleteBatch
      .mockResolvedValueOnce(
        batchResult({ deleted: 600, scanned: 600, next: cursor('a1-b1') }),
      )
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce(
        batchResult({ deleted: 100, scanned: 400, next: cursor('a1-b2') }),
      );
    const result = await worker.run();
    expect(deleteBatch.mock.calls.map(([call]) => call.limit)).toEqual([
      600, 400, 400,
    ]);
    // The batch that was rolled back examined nothing that counts.
    expect(result).toMatchObject({ scannedCount: 1000, failedAssetCount: 0 });
    // Half of the asset's own size (1000 again by then), not of the 400.
    expect(stateStore.get('a1')).toMatchObject({
      adaptiveBatchSize: 500,
      cursorId: 'a1-b2',
    });

    // Rows of a batch that was not settled are examined when it is.
    stateStore.clear();
    deleteBatch
      .mockReset()
      .mockResolvedValueOnce(batchResult({ scanned: 1000, deferred: true }))
      .mockResolvedValueOnce(
        batchResult({ scanned: 1000, next: cursor('a2-b1') }),
      );
    expect(await worker.run()).toMatchObject({
      scannedCount: 1000,
      assetsDeferred: 1,
      batchLimitReached: true,
    });
    expect(deleteBatch).toHaveBeenCalledTimes(2);
  });

  it('starts no batch after the run time limit, however small the rows', async () => {
    const clock = jest.spyOn(Date, 'now');
    let ms = NOW.getTime();
    clock.mockImplementation(() => ms);
    deleteBatch.mockImplementation(() => {
      ms += 25_000;
      return Promise.resolve(
        batchResult({ deleted: 9, scanned: 1000, next: cursor(`c${ms}`) }),
      );
    });
    const result = await worker.run();
    expect(deleteBatch).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ batchLimitReached: true });
    expect(worker.getStatus().lastRun).toMatchObject({
      durationMs: 75_000,
      scannedCount: 3000,
      deletedCount: 27,
      limitReached: true,
    });
  });

  it('keeps the cursor of an asset whose read-ahead was stopped, goes on with the others and reuses what was read', async () => {
    deleteBatch.mockImplementation(async (scope) => {
      if (scope.assetId !== 'a1') return batchResult();
      scope.lookahead!.startAt(cursor('p').effectiveAt);
      scope.lookahead!.append(
        [
          {
            id: 'ahead',
            effectiveAt: cursor('ahead', 1e8).effectiveAt,
            sourceType: 'provider_api',
            sourceName: 's',
            positive: true,
          },
        ],
        1,
      );
      expect(await scope.mayReadAhead!()).toBe(true);
      return batchResult({
        scanned: 1000,
        next: scope.after ?? null,
        lookaheadRows: 1,
        deferred: true,
      });
    });
    const result = await worker.run();
    expect(result).toMatchObject({
      deletedCount: 0,
      scannedCount: 0,
      lookaheadCount: 1,
      batchCount: 2,
      assetsSwept: 2,
      assetsDeferred: 1,
      failedAssetCount: 0,
      batchLimitReached: true,
    });
    expect(stateStore.has('a1')).toBe(false);

    const remembered = deleteBatch.mock.calls[0][0].lookahead;
    deleteBatch.mockReset().mockResolvedValue(batchResult());
    await worker.run();
    expect(deleteBatch.mock.calls[0][0].assetId).toBe('a1');
    expect(deleteBatch.mock.calls[0][0].lookahead === remembered).toBe(true);
  });

  it('checks the lease before every read-ahead and stops it at the run time limit', async () => {
    const clock = jest.spyOn(Date, 'now');
    let ms = NOW.getTime();
    clock.mockImplementation(() => ms);
    const allowed: boolean[] = [];
    deleteBatch.mockImplementation(async (scope) => {
      allowed.push(await scope.mayReadAhead!());
      ms += 60_000;
      allowed.push(await scope.mayReadAhead!());
      return batchResult({ scanned: 1000, deferred: true });
    });
    await worker.run();
    expect(allowed).toEqual([true, false]);
    expect(deleteBatch).toHaveBeenCalledTimes(1);

    // The lease goes to another instance in the middle of a read-ahead.
    deleteBatch.mockReset().mockImplementation(async (scope) => {
      locks.extendLock.mockResolvedValue(false);
      await scope.mayReadAhead!();
      return batchResult();
    });
    await expect(worker.run()).rejects.toThrow(/LEASE_LOST/);
    expect(deleteBatch).toHaveBeenCalledTimes(1);
    expect(runs.recordFailed.mock.calls[0][1].resultJson.failureKind).toBe(
      'lease_lost',
    );
  });

  it('does not start a second run while one is going', async () => {
    let finish: (batch: PriceSnapshotRetentionBatch) => void = () => undefined;
    deleteBatch.mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const first = worker.run();
    await new Promise((resolve) => setImmediate(resolve));
    expect(await worker.run()).toBeUndefined();
    expect(locks.acquireLock).toHaveBeenCalledTimes(1);
    finish(batchResult());
    expect((await first)?.assetsSwept).toBe(3);
  });

  it('runs at the configured interval', () => {
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_INTERVAL_SECONDS = '180';
    jest.useFakeTimers();
    const run = jest.spyOn(worker, 'run').mockResolvedValue(undefined);
    worker.onModuleInit();
    jest.advanceTimersByTime(15_000);
    expect(run).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(180_000 * 3);
    expect(run).toHaveBeenCalledTimes(4);
  });

  it('adapts batch size on timeout, retries in-run, and recovers on subsequent clean sweeps', async () => {
    // a1 times out at 1000, immediately retries at 500 and succeeds.
    deleteBatch
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce(
        batchResult({ deleted: 120, scanned: 120, next: cursor('a1-ok') }),
      )
      .mockResolvedValueOnce(batchResult())
      .mockResolvedValueOnce(batchResult());

    const run1 = await worker.run();
    expect(run1?.partialFailure).toBe(false);
    expect(run1?.assetsSwept).toBe(3);
    expect(run1?.deletedCount).toBe(120);
    expect(
      deleteBatch.mock.calls
        .slice(0, 2)
        .map(([s]) => [s.assetId, s.limit, s.after ?? null]),
    ).toEqual([
      ['a1', 1000, null],
      ['a1', 500, null],
    ]);
    // Saved reduced batch size 500 after in-run retry succeeded.
    expect(stateStore.get('a1')?.adaptiveBatchSize).toBe(500);

    // The next clean batch at 500 brings a1 back to the default (null => 1000).
    dbNow = new Date(NOW.getTime() + 5 * 60_000);
    deleteBatch.mockReset().mockResolvedValue(batchResult());
    await worker.run();
    expect(firstOf('a1')?.limit).toBe(500);
    expect(stateStore.get('a1')?.adaptiveBatchSize).toBeNull();
  });

  it('tries once more in the same run at the smallest batch size too, and grows back without waiting for a finished sweep', async () => {
    // Production, 2026-12-30: four US stocks sat at 50 rows and an hourly
    // attempt that always started with nothing in memory.
    prisma.asset.findMany.mockResolvedValue([{ id: 'a1' }]);
    stateStore.set(
      'a1',
      stateRow('a1', {
        cursorEffectiveAt: cursor('stuck').effectiveAt,
        cursorId: 'stuck',
        consecutiveFailures: 158,
        lastFailureKind: 'statement_timeout',
        adaptiveBatchSize: MIN_ADAPTIVE_BATCH_SIZE,
      }),
    );
    let calls = 0;
    deleteBatch.mockImplementation(({ limit }) =>
      calls++ === 0
        ? Promise.reject(timeout())
        : Promise.resolve(
            batchResult({
              deleted: limit,
              scanned: limit,
              next: cursor(`c${calls}`),
            }),
          ),
    );
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '1';
    expect((await worker.run())?.failedAssetCount).toBe(0);
    expect(stateStore.get('a1')).toMatchObject({
      consecutiveFailures: 0,
      adaptiveBatchSize: MIN_ADAPTIVE_BATCH_SIZE,
    });

    deleteBatch.mockClear();
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '3';
    await worker.run();
    expect(deleteBatch.mock.calls.map(([scope]) => scope.limit)).toEqual([
      50, 100, 200, 400, 800, 1000, 450,
    ]);
    expect(stateStore.get('a1')?.adaptiveBatchSize).toBeNull();
  });

  it('does not enlarge a reduced batch that was slow', async () => {
    prisma.asset.findMany.mockResolvedValue([{ id: 'a1' }]);
    stateStore.set('a1', stateRow('a1', { adaptiveBatchSize: 250 }));
    const clock = jest.spyOn(Date, 'now');
    let ms = NOW.getTime();
    clock.mockImplementation(() => ms);
    deleteBatch.mockImplementation(() => {
      ms += 1_000;
      return Promise.resolve(batchResult({ scanned: 10, next: cursor('c') }));
    });
    await worker.run();
    expect(stateStore.get('a1')?.adaptiveBatchSize).toBe(250);
  });

  it('reports a backlog only when it does not shrink, and stalled assets apart from it', async () => {
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '3';
    let behindHours = 300;
    deleteBatch.mockImplementation(({ assetId }) =>
      Promise.resolve(
        batchResult({
          deleted: 1000,
          scanned: 1000,
          next: {
            effectiveAt: new Date(dbNow.getTime() - behindHours * 3600_000),
            id: `${assetId}-${behindHours}`,
          },
        }),
      ),
    );
    const runFor = async (count: number, change: number) => {
      for (let index = 0; index < count; index++) {
        dbNow = new Date(dbNow.getTime() + 5 * 60_000);
        behindHours += change;
        await worker.run();
      }
    };
    // Hours of capped runs, each closer to the cutoff: no alert.
    await runFor(3 * RETENTION_BACKLOG_AFTER, -1);
    expect(worker.getStatus()).toMatchObject({
      backlog: false,
      progress: 'shrinking',
      lagHours: 222,
      lastRun: { limitReached: true },
    });
    // The same runs, but new rows arrive as fast as old ones go.
    await runFor(24, 0.5);
    await runFor(RETENTION_BACKLOG_AFTER, 0.5);
    expect(worker.getStatus()).toMatchObject({
      backlog: true,
      progress: 'not_shrinking',
    });
    expect(
      events(warn).filter((e) => e.event === 'price_snapshot_retention_backlog')
        .length > 0,
    ).toBe(true);
    // Caught up again.
    deleteBatch.mockResolvedValue(batchResult({ scanned: 1 }));
    await runFor(1, 0);
    expect(worker.getStatus()).toMatchObject({
      backlog: false,
      progress: 'caught_up',
      lagHours: 0,
      stalledAssetCount: 0,
    });
    // Two assets time out for hours while the third is fine.
    deleteBatch.mockImplementation(({ assetId }) =>
      assetId === 'a3'
        ? Promise.resolve(batchResult({ scanned: 1 }))
        : Promise.reject(timeout()),
    );
    for (let failure = 1; failure <= STALLED_AFTER_FAILURES; failure++) {
      dbNow = new Date(dbNow.getTime() + 3600_000);
      await worker.run();
      expect(worker.getStatus()).toMatchObject({
        failing: false,
        backlog: false,
        stalledAssetCount: failure < STALLED_AFTER_FAILURES ? 0 : 2,
        repeatedTimeoutAssetCount: failure === 1 ? 0 : 2,
        progress: 'waiting_for_retry',
      });
    }
  });

  it('is not caught up while a failed asset waits, also after a restart, until that asset is done', async () => {
    const old = cursor('a1-old', 10 * 24 * 3600_000);
    stateStore.set(
      'a1',
      stateRow('a1', {
        cursorEffectiveAt: old.effectiveAt,
        cursorId: old.id,
      }),
    );
    deleteBatch.mockImplementation(({ assetId }) =>
      assetId === 'a1'
        ? Promise.reject(timeout())
        : Promise.resolve(batchResult({ scanned: 1 })),
    );
    const failed = await worker.run();
    // 8 days behind the cutoff, over three assets.
    const waiting = {
      progress: 'waiting_for_retry',
      lagHours: 64,
      batchLimitReached: false,
    };
    expect(failed).toMatchObject({ ...waiting, failedAssetCount: 1 });
    expect(worker.getStatus()).toMatchObject({
      progress: 'waiting_for_retry',
      cooldownAssetCount: 1,
      stalledAssetCount: 0,
      backlog: false,
    });

    // The next runs skip it: no failure of theirs, but still not done.
    dbNow = new Date(NOW.getTime() + 60_000);
    const restarted = newWorker();
    expect(restarted.getStatus().progress).toBe('unknown');
    for (const instance of [worker, restarted]) {
      const skipped = await instance.run();
      expect(skipped).toMatchObject({
        progress: 'waiting_for_retry',
        failedAssetCount: 0,
        assetsSkippedCooldown: 1,
      });
      expect(skipped!.lagHours).toBeGreaterThanOrEqual(64);
    }

    dbNow = new Date(NOW.getTime() + 3600_000);
    deleteBatch.mockResolvedValue(batchResult({ scanned: 1 }));
    await restarted.run();
    expect(restarted.getStatus()).toMatchObject({
      progress: 'caught_up',
      lagHours: 0,
      cooldownAssetCount: 0,
    });
  });

  it('knows no progress after a failed run, whatever the run before said', async () => {
    await worker.run();
    expect(worker.getStatus().progress).toBe('caught_up');
    deleteBatch.mockRejectedValue(timeout());
    await expect(worker.run()).rejects.toBeTruthy();
    expect(worker.getStatus().progress).toBe('unknown');
  });

  it('counts it as progress when the asset furthest behind catches up while all others wait', async () => {
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '1';
    const at = new Map([
      ['a1', NOW.getTime() - 40 * 24 * 3600_000],
      ['a2', NOW.getTime() - 14 * 24 * 3600_000],
      ['a3', NOW.getTime() - 14 * 24 * 3600_000],
    ]);
    for (const [assetId, cursorAt] of at)
      stateStore.set(
        assetId,
        stateRow(assetId, {
          cursorEffectiveAt: new Date(cursorAt),
          cursorId: `${assetId}-start`,
        }),
      );
    deleteBatch.mockImplementation(({ assetId }) => {
      at.set(assetId, at.get(assetId)! + 3600_000);
      return Promise.resolve(
        batchResult({
          deleted: 1000,
          scanned: 1000,
          next: { effectiveAt: new Date(at.get(assetId)!), id: assetId },
        }),
      );
    });
    for (let index = 0; index < 3 * RETENTION_BACKLOG_AFTER; index++) {
      dbNow = new Date(dbNow.getTime() + 5 * 60_000);
      await worker.run();
    }
    expect(
      new Set(deleteBatch.mock.calls.map(([call]) => call.assetId)),
    ).toEqual(new Set(['a1']));
    expect(worker.getStatus()).toMatchObject({
      backlog: false,
      progress: 'shrinking',
    });
  });

  it('isolates a persistently timing-out asset so healthy assets still process, and preserves committed progress without advancing failed cursor', async () => {
    // a1 commits batch 1 (400 deleted, cursor k), then times out on batch 2 (1000) and retry (500).
    // a2 and a3 still process normally in the same run!
    deleteBatch
      .mockResolvedValueOnce(
        batchResult({ deleted: 400, scanned: 1000, next: cursor('k') }),
      )
      .mockResolvedValueOnce(
        batchResult({ deleted: 50, scanned: 50, next: cursor('a2-done') }),
      )
      .mockResolvedValueOnce(
        batchResult({ deleted: 30, scanned: 30, next: cursor('a3-done') }),
      )
      .mockRejectedValueOnce(timeout())
      .mockRejectedValueOnce(timeout());

    const result = await worker.run();
    expect(result).toMatchObject({
      deletedCount: 480,
      scannedCount: 1080,
      batchCount: 3,
      assetCount: 3,
      assetsSwept: 2,
      assetsSkippedCooldown: 0,
      failedAssetCount: 1,
      partialFailure: true,
      failureKind: 'statement_timeout',
      batchLimitReached: false,
    });
    expect(result?.failedAssets).toEqual([
      {
        assetId: 'a1',
        failureKind: 'statement_timeout',
        consecutiveFailures: 1,
        cooldownUntil: new Date(
          NOW.getTime() + ASSET_COOLDOWN_SCHEDULE_MS[0],
        ).toISOString(),
        adaptiveBatchSize: 250,
      },
    ]);
    // a1's cursor stayed at committed batch 1 ('k') and did NOT advance on failure.
    expect(stateStore.get('a1')?.cursorId).toBe('k');
    expect(stateStore.get('a1')?.sweepCompleted).toBe(false);
    expect(worker.getStatus()).toMatchObject({
      failing: false,
      lastPartialFailureKind: 'statement_timeout',
      lastFailedAssetCount: 1,
      cooldownAssetCount: 1,
    });
    expect(
      events(warn).some(
        (e) => e.event === 'price_snapshot_retention_partial_failure',
      ),
    ).toBe(true);
  });

  it('applies bounded exponential cooldown to repeated failures and retries once cooldown expires (never permanent exclusion)', async () => {
    // Only a1 fails repeatedly; a2 & a3 succeed.
    deleteBatch.mockImplementation((scope: { assetId: string }) =>
      scope.assetId === 'a1'
        ? Promise.reject(timeout())
        : Promise.resolve(
            batchResult({
              deleted: 1,
              scanned: 1,
              next: cursor(`${scope.assetId}-ok`),
            }),
          ),
    );

    // Run 1 (t=0): a1 fails (consecutiveFailures=1, cooldown 5m, adaptiveBatch=250).
    await worker.run();
    expect(stateStore.get('a1')?.consecutiveFailures).toBe(1);
    expect(stateStore.get('a1')?.cooldownUntil?.getTime()).toBe(
      NOW.getTime() + ASSET_COOLDOWN_SCHEDULE_MS[0],
    );

    // Run 2 (t=2m, still in cooldown): a1 is skipped; a2 & a3 still run.
    dbNow = new Date(NOW.getTime() + 2 * 60_000);
    const duringCooldown = await worker.run();
    expect(duringCooldown?.assetsSkippedCooldown).toBe(1);
    expect(duringCooldown?.failedAssetCount).toBe(0);

    // Advance past each backoff step and verify cooldown caps at 60m.
    for (let step = 1; step < ASSET_COOLDOWN_SCHEDULE_MS.length + 2; step++) {
      const due = stateStore.get('a1')!.cooldownUntil!.getTime();
      dbNow = new Date(due);
      await worker.run();
      const expectedCooldown =
        ASSET_COOLDOWN_SCHEDULE_MS[
          Math.min(step, ASSET_COOLDOWN_SCHEDULE_MS.length - 1)
        ];
      expect(stateStore.get('a1')?.cooldownUntil?.getTime()).toBe(
        dbNow.getTime() + expectedCooldown,
      );
      expect(stateStore.get('a1')?.adaptiveBatchSize).toBeGreaterThanOrEqual(
        MIN_ADAPTIVE_BATCH_SIZE,
      );
    }
    expect(stateStore.get('a1')?.adaptiveBatchSize).toBe(
      MIN_ADAPTIVE_BATCH_SIZE,
    );

    // Once a1 becomes healthy again after cooldown expires, it IS retried and clears cooldown.
    dbNow = new Date(stateStore.get('a1')!.cooldownUntil!.getTime());
    deleteBatch.mockResolvedValue(
      batchResult({ deleted: 10, scanned: 10, next: cursor('a1-recovered') }),
    );
    const recovered = await worker.run();
    expect(recovered?.partialFailure).toBe(false);
    expect(recovered?.assetsSwept).toBe(3);
    expect(stateStore.get('a1')?.consecutiveFailures).toBe(0);
    expect(stateStore.get('a1')?.cooldownUntil).toBeNull();
  });

  it('retries once immediately on FK data_rejected race without shrinking batch size', async () => {
    deleteBatch
      .mockRejectedValueOnce(fkViolation())
      .mockResolvedValueOnce(
        batchResult({ deleted: 99, scanned: 100, next: cursor('a1-fk-ok') }),
      )
      .mockResolvedValue(batchResult());

    const result = await worker.run();
    expect(result?.partialFailure).toBe(false);
    expect(result?.deletedCount).toBe(99);
    expect(deleteBatch.mock.calls[0][0].limit).toBe(1000);
    expect(deleteBatch.mock.calls[1][0].limit).toBe(1000);
    expect(stateStore.get('a1')?.adaptiveBatchSize).toBeNull();
  });

  it('marks the run failed and triggers health failing when all attempted assets fail repeatedly', async () => {
    deleteBatch.mockRejectedValue(timeout());
    for (let i = 0; i < RETENTION_FAILING_AFTER; i++) {
      // Advance dbNow past cooldown so each run attempts assets again.
      dbNow = new Date(NOW.getTime() + i * 2 * 60 * 60_000);
      await expect(worker.run()).rejects.toBeTruthy();
    }
    expect(runs.recordFailed).toHaveBeenCalledTimes(RETENTION_FAILING_AFTER);
    const recorded = runs.recordFailed.mock.calls[0][1];
    expect(recorded.errorCode).toBe('ASSET_PRICE_SNAPSHOT_RETENTION_FAILED');
    expect(recorded.resultJson).toMatchObject({
      failureKind: 'statement_timeout',
      batchCount: 0,
      failedAssetCount: 3,
    });
    expect(worker.getStatus()).toMatchObject({
      enabled: true,
      retentionDays: 2,
      retentionHours: 48,
      intervalSeconds: 300,
      maxRowsPerRun: 20000,
      boosted: false,
      failing: true,
      lastFailureKind: 'statement_timeout',
    });
    expect(
      events(error).filter(
        (e) =>
          e.event === 'price_snapshot_retention_failing' &&
          e.job === 'asset_price_snapshot_retention',
      ),
    ).toHaveLength(1);

    dbNow = new Date(NOW.getTime() + 10 * 60 * 60_000);
    deleteBatch.mockResolvedValue(batchResult());
    await worker.run();
    expect(worker.getStatus().failing).toBe(false);
  });

  it('fails the run with the fixed code when every asset fails with a non-Error rejection', async () => {
    // A driver may reject with a plain object; it is still isolated per asset,
    // and an all-failed run must still end failed with only fixed Ops text.
    deleteBatch.mockRejectedValue({
      code: 'P2010',
      message: 'private driver text',
      meta: {
        driverAdapterError: {
          cause: { kind: 'postgres', originalCode: '57014' },
        },
      },
    });
    await expect(worker.run()).rejects.toThrow(
      /^ASSET_PRICE_SNAPSHOT_RETENTION_FAILED$/,
    );
    expect(runs.recordSucceeded).not.toHaveBeenCalled();
    expect(runs.recordFailed).toHaveBeenCalledTimes(1);
    const recorded = runs.recordFailed.mock.calls[0][1];
    expect(recorded.errorCode).toBe('ASSET_PRICE_SNAPSHOT_RETENTION_FAILED');
    expect(recorded.errorMessage).toBe(
      'Asset price snapshot retention failed.',
    );
    expect(JSON.stringify(recorded).includes('private driver text')).toBe(
      false,
    );
    expect(recorded.resultJson).toMatchObject({
      batchCount: 0,
      failedAssetCount: 3,
    });
    // Each asset was attempted and isolated on its own; no cursor advanced.
    for (const assetId of ['a1', 'a2', 'a3']) {
      expect(stateStore.get(assetId)?.consecutiveFailures).toBe(1);
      expect(stateStore.get(assetId)?.lastFailureKind).toBe(
        'statement_timeout',
      );
      expect((stateStore.get(assetId)?.cursorId ?? null) === null).toBe(true);
    }
  });

  it('aborts the whole run immediately on fatal DB connection, disk_full, or lease loss errors', async () => {
    // 1) Lease lost
    locks.extendLock.mockResolvedValueOnce(false);
    await expect(worker.run()).rejects.toThrow(/LEASE_LOST/);
    expect(deleteBatch).not.toHaveBeenCalled();
    expect(runs.recordFailed.mock.calls[0][1].resultJson.failureKind).toBe(
      'lease_lost',
    );

    // 2) Connection error after batch 1 committed on a1: stops immediately
    deleteBatch
      .mockResolvedValueOnce(
        batchResult({ deleted: 200, scanned: 1000, next: cursor('c1') }),
      )
      .mockRejectedValueOnce(connectionLost());
    await expect(worker.run()).rejects.toBeTruthy();
    expect(deleteBatch).toHaveBeenCalledTimes(2);
    expect(runs.recordFailed.mock.calls[1][1].resultJson).toMatchObject({
      deletedCount: 200,
      batchCount: 1,
      failureKind: 'connection',
    });
    // Batch 1 cursor was saved; batch 2 did not advance it.
    expect(stateStore.get('a1')?.cursorId).toBe('c1');

    // 3) Disk full aborts immediately
    deleteBatch.mockReset().mockRejectedValueOnce(diskFull());
    await expect(worker.run()).rejects.toBeTruthy();
    expect(deleteBatch).toHaveBeenCalledTimes(1);
    expect(runs.recordFailed.mock.calls[2][1].resultJson.failureKind).toBe(
      'disk_full',
    );

    // 4) Never runs concurrently when lock cannot be acquired
    locks.acquireLock.mockResolvedValueOnce({ acquired: false });
    expect(await worker.run()).toBeUndefined();
    expect(runs.createRunning).toHaveBeenCalledTimes(3);
  });

  it('schedules immediate recheck for SKIP LOCKED rows and rewinds without skipping', async () => {
    const skippedAt = new Date('2026-09-25T10:00:00.000Z');
    const endCursor = {
      effectiveAt: new Date('2026-10-01T10:00:00.000Z'),
      id: 'end1',
    };
    deleteBatch
      .mockResolvedValueOnce(
        batchResult({
          deleted: 9,
          scanned: 10,
          next: endCursor,
          skippedLocked: 1,
          minTempAt: skippedAt,
          minTempUnlockAt: NOW,
        }),
      )
      .mockResolvedValue(batchResult());

    await worker.run();
    const stateAfterRun1 = stateStore.get('a1')!;
    expect(stateAfterRun1.cursorId).toBe('end1');
    expect(stateAfterRun1.recheckEffectiveAt?.getTime()).toBe(
      skippedAt.getTime() - 1,
    );
    expect(stateAfterRun1.recheckDueAt?.getTime()).toBe(NOW.getTime());

    // Next run (5 min later): rewinds cursor to skippedAt - 1ms (id: '') to re-inspect!
    dbNow = new Date(NOW.getTime() + 5 * 60_000);
    deleteBatch
      .mockReset()
      .mockResolvedValue(
        batchResult({ deleted: 1, scanned: 1, next: endCursor }),
      );
    await worker.run();
    expect(firstOf('a1')).toMatchObject({
      assetId: 'a1',
      after: {
        effectiveAt: new Date(skippedAt.getTime() - 1),
        id: '',
      },
    });
    expect(stateStore.get('a1')?.recheckEffectiveAt).toBeNull();
    expect(stateStore.get('a1')?.recheckDueAt).toBeNull();
  });

  it('schedules delayed recheck for temporary age protection (Rule ⑥/⑦) and only rewinds once due', async () => {
    const tempAt = new Date('2026-09-20T05:00:00.000Z');
    const unlockAt = new Date(NOW.getTime() + 12 * 3600_000);
    const endCursor = {
      effectiveAt: new Date('2026-10-01T00:00:00.000Z'),
      id: 'end-temp',
    };
    deleteBatch
      .mockResolvedValueOnce(
        batchResult({
          deleted: 4,
          scanned: 5,
          next: endCursor,
          tempProtected: 1,
          minTempAt: tempAt,
          minTempUnlockAt: unlockAt,
        }),
      )
      .mockResolvedValue(batchResult());

    await worker.run();
    expect(stateStore.get('a1')?.recheckDueAt?.getTime()).toBe(
      unlockAt.getTime(),
    );

    // Before unlockAt: does NOT rewind prematurely.
    dbNow = new Date(NOW.getTime() + 6 * 3600_000);
    deleteBatch.mockReset().mockResolvedValue(batchResult());
    await worker.run();
    expect(firstOf('a1')?.after?.id).toBe('end-temp');

    // At/after unlockAt: rewinds to tempAt - 1ms and clears bookmark.
    dbNow = new Date(unlockAt.getTime() + 1000);
    deleteBatch
      .mockReset()
      .mockResolvedValue(
        batchResult({ deleted: 1, scanned: 1, next: endCursor }),
      );
    await worker.run();
    expect(firstOf('a1')?.after).toEqual({
      effectiveAt: new Date(tempAt.getTime() - 1),
      id: '',
    });
    expect(stateStore.get('a1')?.recheckEffectiveAt).toBeNull();
  });

  it('never moves cursor forward when a due recheck points ahead of the current cursor', async () => {
    const earlierCursor = new Date('2026-09-10T00:00:00.000Z');
    const laterRecheck = new Date('2026-09-20T00:00:00.000Z');
    stateStore.set(
      'a1',
      stateRow('a1', {
        cursorEffectiveAt: earlierCursor,
        cursorId: 'earlier-id',
        recheckEffectiveAt: laterRecheck,
        recheckDueAt: NOW,
      }),
    );
    deleteBatch.mockResolvedValue(batchResult());

    await worker.run();
    expect(firstOf('a1')).toMatchObject({
      assetId: 'a1',
      after: { effectiveAt: earlierCursor, id: 'earlier-id' },
    });
    expect(stateStore.get('a1')?.recheckEffectiveAt).toBeNull();
  });

  it('runs periodic 24h full rescan only after sweep completion, never mid-backlog', async () => {
    deleteBatch.mockResolvedValue(
      batchResult({ deleted: 0, scanned: 5, next: cursor('q') }),
    );
    await worker.run();

    // 12 hours later: stays on persisted cursor q.
    dbNow = new Date(NOW.getTime() + 12 * 3600_000);
    deleteBatch.mockClear();
    await worker.run();
    expect(deleteBatch.mock.calls[0][0].after?.id).toBe('q');

    // 24 hours later (sweepCompleted is true): triggers full rescan from null.
    dbNow = new Date(NOW.getTime() + FULL_RESCAN_INTERVAL_MS);
    deleteBatch.mockClear();
    await worker.run();
    expect(deleteBatch.mock.calls[0][0].after ?? null).toBeNull();

    // Mid-backlog (sweepCompleted is false): even >24h later must NOT reset cursor to null!
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '1';
    stateStore.set('a1', {
      ...stateStore.get('a1')!,
      cursorEffectiveAt: cursor('mid-backlog').effectiveAt,
      cursorId: 'mid-backlog',
      sweepCompleted: false,
      lastSweptAt: null,
      lastFullRescanAt: new Date(NOW.getTime() - 48 * 3600_000),
    });
    dbNow = new Date(NOW.getTime() + 72 * 3600_000);
    deleteBatch.mockReset().mockResolvedValue(
      batchResult({
        deleted: 1000,
        scanned: 1000,
        next: cursor('mid-backlog-2'),
      }),
    );
    await worker.run();
    expect(deleteBatch.mock.calls[0][0]).toMatchObject({
      assetId: 'a1',
      after: { id: 'mid-backlog' },
    });
  });
});
