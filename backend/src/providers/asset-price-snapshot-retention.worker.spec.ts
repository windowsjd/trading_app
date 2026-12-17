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
} from './asset-price-snapshot-retention.worker';
import { assetPriceSnapshotRetentionConfig } from './asset-price-snapshot-retention.config';
import { RETENTION_FAILING_AFTER } from '../futures/futures-retention-health';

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

describe('asset price snapshot retention configuration', () => {
  it('is off by default with the 14-day policy and strict values', () => {
    expect(assetPriceSnapshotRetentionConfig({})).toEqual({
      enabled: false,
      retentionDays: 14,
      batchSize: 1000,
      maxBatches: 20,
      intervalMs: 300000,
      maxRunMs: 60000,
    });
    expect(
      assetPriceSnapshotRetentionConfig({
        ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED: 'true',
        ASSET_PRICE_SNAPSHOT_RETENTION_DAYS: '30',
      }),
    ).toMatchObject({ enabled: true, retentionDays: 30 });
    for (const env of [
      { ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED: 'yes' },
      // Never shorter than the approved 14-day policy.
      { ASSET_PRICE_SNAPSHOT_RETENTION_DAYS: '13' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_DAYS: '14.5' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_BATCH_SIZE: '10001' },
      { ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES: '0' },
    ])
      expect(() => assetPriceSnapshotRetentionConfig(env)).toThrow();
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

  it('sweeps every asset to cutoff and persists per-asset cursors across restarts', async () => {
    deleteBatch
      .mockResolvedValueOnce(
        batchResult({ deleted: 990, scanned: 1000, next: cursor('x') }),
      )
      .mockResolvedValueOnce(
        batchResult({ deleted: 5, scanned: 7, next: cursor('y') }),
      )
      .mockResolvedValueOnce(
        batchResult({ deleted: 0, scanned: 0, next: null }),
      )
      .mockResolvedValueOnce(
        batchResult({ deleted: 3, scanned: 3, next: cursor('z') }),
      );
    const result = await worker.run();
    expect(result).toEqual({
      cutoff: '2026-10-02T00:00:00.000Z',
      deletedCount: 998,
      scannedCount: 1010,
      batchCount: 4,
      assetCount: 3,
      assetsSwept: 3,
      assetsSkippedCooldown: 0,
      failedAssetCount: 0,
      failedAssets: [],
      partialFailure: false,
      batchLimitReached: false,
    });
    expect(
      deleteBatch.mock.calls.map(([scope]) => [
        scope.assetId,
        scope.after?.id ?? null,
      ]),
    ).toEqual([
      ['a1', null],
      ['a1', 'x'],
      ['a2', null],
      ['a3', null],
    ]);
    expect(deleteBatch.mock.calls[0][0]).toMatchObject({
      retentionDays: 14,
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
    expect(
      deleteBatch.mock.calls.map(([scope]) => [
        scope.assetId,
        scope.after?.id ?? null,
      ]),
    ).toEqual([
      ['a1', 'y'],
      ['a2', null],
      ['a3', 'z'],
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

  it('stops at the per-run row cap and resumes the capped asset even after a restart', async () => {
    process.env.ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES = '2';
    // a1 finishes in 1 short batch; a2 takes 2 full batches and gets capped.
    deleteBatch
      .mockResolvedValueOnce(
        batchResult({ deleted: 10, scanned: 10, next: cursor('a1-end') }),
      )
      .mockResolvedValueOnce(
        batchResult({ deleted: 1000, scanned: 1000, next: cursor('a2-b1') }),
      )
      .mockResolvedValueOnce(
        batchResult({ deleted: 1000, scanned: 1000, next: cursor('a2-b2') }),
      );
    const first = await worker.run();
    expect(first?.batchLimitReached).toBe(true);
    expect(first?.assetsSwept).toBe(1);
    expect(deleteBatch).toHaveBeenCalledTimes(3);

    // Restarted worker must resume at a2 (at cursor a2-b2), then a3, then a1.
    dbNow = new Date(NOW.getTime() + 5 * 60_000);
    deleteBatch
      .mockReset()
      .mockResolvedValue(batchResult({ scanned: 5, next: cursor('done') }));
    const restarted = newWorker();
    await restarted.run();
    expect(
      deleteBatch.mock.calls.map(([scope]) => [
        scope.assetId,
        scope.after?.id ?? null,
      ]),
    ).toEqual([
      ['a2', 'a2-b2'],
      ['a3', null],
      ['a1', 'a1-end'],
    ]);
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

    // Next clean run starts a1 at 500 and recovers back to default (null => 1000).
    dbNow = new Date(NOW.getTime() + 5 * 60_000);
    deleteBatch.mockReset().mockResolvedValue(batchResult());
    await worker.run();
    expect(deleteBatch.mock.calls[0][0].limit).toBe(500);
    expect(stateStore.get('a1')?.adaptiveBatchSize).toBeNull();
  });

  it('isolates a persistently timing-out asset so healthy assets still process, and preserves committed progress without advancing failed cursor', async () => {
    // a1 commits batch 1 (400 deleted, cursor k), then times out on batch 2 (1000) and retry (500).
    // a2 and a3 still process normally in the same run!
    deleteBatch
      .mockResolvedValueOnce(
        batchResult({ deleted: 400, scanned: 1000, next: cursor('k') }),
      )
      .mockRejectedValueOnce(timeout())
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce(
        batchResult({ deleted: 50, scanned: 50, next: cursor('a2-done') }),
      )
      .mockResolvedValueOnce(
        batchResult({ deleted: 30, scanned: 30, next: cursor('a3-done') }),
      );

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
      retentionDays: 14,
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

    // 2) Connection error after batch 1 committed on a1: stops immediately without touching a2/a3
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
    expect(deleteBatch.mock.calls[0][0]).toMatchObject({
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
    expect(deleteBatch.mock.calls[0][0].after?.id).toBe('end-temp');

    // At/after unlockAt: rewinds to tempAt - 1ms and clears bookmark.
    dbNow = new Date(unlockAt.getTime() + 1000);
    deleteBatch
      .mockReset()
      .mockResolvedValue(
        batchResult({ deleted: 1, scanned: 1, next: endCursor }),
      );
    await worker.run();
    expect(deleteBatch.mock.calls[0][0].after).toEqual({
      effectiveAt: new Date(tempAt.getTime() - 1),
      id: '',
    });
    expect(stateStore.get('a1')?.recheckEffectiveAt).toBeNull();
  });

  it('never moves cursor forward when a due recheck points ahead of the current cursor', async () => {
    const earlierCursor = new Date('2026-09-10T00:00:00.000Z');
    const laterRecheck = new Date('2026-09-20T00:00:00.000Z');
    stateStore.set('a1', {
      assetId: 'a1',
      cursorEffectiveAt: earlierCursor,
      cursorId: 'earlier-id',
      sweepCompleted: false,
      isFullRescan: false,
      lastSweptAt: null,
      lastFullRescanAt: NOW,
      recheckEffectiveAt: laterRecheck,
      recheckDueAt: NOW,
      consecutiveFailures: 0,
      lastFailureKind: null,
      lastFailedAt: null,
      cooldownUntil: null,
      adaptiveBatchSize: null,
    });
    deleteBatch.mockResolvedValue(batchResult());

    await worker.run();
    expect(deleteBatch.mock.calls[0][0]).toMatchObject({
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
