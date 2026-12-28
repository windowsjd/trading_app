jest.mock('../generated/prisma/client', () => ({
  CurrencyCode: { KRW: 'KRW', USD: 'USD' },
  FxRateSourceType: {
    provider_api: 'provider_api',
    admin_manual: 'admin_manual',
    official_batch: 'official_batch',
  },
  PrismaClient: class PrismaClient {},
}));

import { Logger } from '@nestjs/common';
import { usdKrwCollectionStatus } from './usd-krw-collection-status';
import {
  USD_KRW_MODE_HISTORY_PERSISTENT_FAILURE_THRESHOLD,
  USD_KRW_MODE_HISTORY_RETRY_INITIAL_MS,
  USD_KRW_MODE_PAIR,
  UsdKrwModeHistoryService,
  findUsdKrwTiingoModeAt,
  recordUsdKrwProviderMode,
  syncUsdKrwProviderMode,
} from './usd-krw-mode-history.service';

describe('UsdKrwModeHistoryService', () => {
  type ModeRow = {
    id: string;
    pair: string;
    tiingoEnabled: boolean;
    effectiveAt: Date;
    recordedAt: Date;
    note: string | null;
  };

  function createFixture(options?: {
    hasExistingTiingoSnapshot?: boolean;
    failTransactions?: number;
  }) {
    const rows: ModeRow[] = [];
    let remainingFailures = options?.failTransactions ?? 0;
    let hasExistingTiingo = options?.hasExistingTiingoSnapshot ?? false;
    let lockChain = Promise.resolve();

    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      fxProviderModeHistory: {
        findFirst: jest.fn(({ where }: { where: Record<string, unknown> }) => {
          const effLte = (where.effectiveAt as { lte?: Date } | undefined)?.lte;
          const match = rows
            .filter(
              (r) =>
                r.pair === where.pair &&
                (!effLte || r.effectiveAt.getTime() <= effLte.getTime()),
            )
            .sort(
              (a, b) =>
                b.effectiveAt.getTime() - a.effectiveAt.getTime() ||
                b.recordedAt.getTime() - a.recordedAt.getTime(),
            )[0];
          return Promise.resolve(
            match
              ? {
                  tiingoEnabled: match.tiingoEnabled,
                  effectiveAt: match.effectiveAt,
                  recordedAt: match.recordedAt,
                }
              : null,
          );
        }),
        create: jest.fn(({ data }: { data: Omit<ModeRow, 'id'> }) => {
          const created = { id: String(rows.length + 1), ...data };
          rows.push(created);
          return Promise.resolve({ id: created.id });
        }),
      },
      fxRateSnapshot: {
        findFirst: jest.fn(() =>
          Promise.resolve(hasExistingTiingo ? { id: 'tiingo-existing-1' } : null),
        ),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        async (fn: (client: typeof tx) => Promise<unknown>) => {
          // Serialize transactions the same way pg_advisory_xact_lock does.
          const run = lockChain.then(async () => {
            if (remainingFailures > 0) {
              remainingFailures -= 1;
              const error = Object.assign(new Error('db unavailable'), {
                code: 'P1001',
              });
              throw error;
            }
            return fn(tx);
          });
          lockChain = run.then(
            () => undefined,
            () => undefined,
          );
          return run;
        },
      ),
      fxProviderModeHistory: tx.fxProviderModeHistory,
      fxRateSnapshot: tx.fxRateSnapshot,
    };
    return {
      prisma,
      tx,
      rows,
      setHasExistingTiingo: (v: boolean) => {
        hasExistingTiingo = v;
      },
      setRemainingFailures: (n: number) => {
        remainingFailures = n;
      },
    };
  }

  const originalEnv = process.env;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-26T10:00:00.000Z'));
    process.env = { ...originalEnv };
    delete process.env.TIINGO_FX_ENABLED;
    usdKrwCollectionStatus.reset();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.restoreAllMocks();
    usdKrwCollectionStatus.reset();
  });

  it('returns null gracefully when client has no mode-history delegate', async () => {
    expect(await findUsdKrwTiingoModeAt({} as never, new Date())).toBeNull();
  });

  it('records only real mode transitions and skips pre-Tiingo false when no Tiingo data exists', async () => {
    const f = createFixture({ hasExistingTiingoSnapshot: false });
    const t0 = new Date('2026-12-20T00:00:00Z');
    const t1 = new Date('2026-12-22T00:00:00Z');
    const t2 = new Date('2026-12-22T01:00:00Z');
    const t3 = new Date('2026-12-23T00:00:00Z');
    const t4 = new Date('2026-12-24T00:00:00Z');

    expect(await recordUsdKrwProviderMode(f.prisma as never, false, t0)).toBe(
      false,
    );
    expect(f.rows).toHaveLength(0);

    expect(await recordUsdKrwProviderMode(f.prisma as never, true, t1)).toBe(
      true,
    );
    expect(await recordUsdKrwProviderMode(f.prisma as never, true, t2)).toBe(
      false,
    );
    expect(await recordUsdKrwProviderMode(f.prisma as never, false, t3)).toBe(
      true,
    );
    expect(await recordUsdKrwProviderMode(f.prisma as never, false, t3)).toBe(
      false,
    );
    expect(await recordUsdKrwProviderMode(f.prisma as never, true, t4)).toBe(
      true,
    );

    expect(
      f.rows.map((r) => [r.pair, r.tiingoEnabled, r.effectiveAt.toISOString()]),
    ).toEqual([
      [USD_KRW_MODE_PAIR, true, t1.toISOString()],
      [USD_KRW_MODE_PAIR, false, t3.toISOString()],
      [USD_KRW_MODE_PAIR, true, t4.toISOString()],
    ]);

    expect(await findUsdKrwTiingoModeAt(f.prisma as never, t0)).toBeNull();
    expect(await findUsdKrwTiingoModeAt(f.prisma as never, t2)).toBe(true);
    expect(await findUsdKrwTiingoModeAt(f.prisma as never, t3)).toBe(false);
    expect(await findUsdKrwTiingoModeAt(f.prisma as never, t4)).toBe(true);
  });

  it('records initial disabled state when history is empty but Tiingo snapshots already exist (without fabricating past history)', async () => {
    const f = createFixture({ hasExistingTiingoSnapshot: true });
    const tBefore = new Date('2026-12-25T12:00:00Z');
    const tDisable = new Date('2026-12-26T10:00:00Z');

    const result = await syncUsdKrwProviderMode(f.prisma as never, false, {
      effectiveAt: tDisable,
      recordedAt: tDisable,
    });
    expect(result).toMatchObject({
      action: 'inserted',
      recordedEnabled: false,
    });
    expect(f.rows).toHaveLength(1);
    expect(f.rows[0]).toMatchObject({
      tiingoEnabled: false,
      effectiveAt: tDisable,
      recordedAt: tDisable,
      note: 'TIINGO_FX_ENABLED=false (existing Tiingo data present)',
    });
    // Past instant before baseline stays null (data-driven inference), NOT fabricated!
    expect(await findUsdKrwTiingoModeAt(f.prisma as never, tBefore)).toBeNull();
    // Instant at or after baseline resolves definitively to false!
    expect(await findUsdKrwTiingoModeAt(f.prisma as never, tDisable)).toBe(
      false,
    );
  });

  it('marks instants inside a delayed-write gap [effectiveAt, recordedAt) as unverified instead of retroactively confirming', async () => {
    const f = createFixture();
    f.rows.push({
      id: 'initial',
      pair: USD_KRW_MODE_PAIR,
      tiingoEnabled: true,
      effectiveAt: new Date('2026-12-21T00:00:00Z'),
      recordedAt: new Date('2026-12-21T00:00:00Z'),
      note: 'TIINGO_FX_ENABLED=true',
    });
    f.rows.push({
      id: 'delayed',
      pair: USD_KRW_MODE_PAIR,
      tiingoEnabled: false,
      effectiveAt: new Date('2026-12-22T00:00:00Z'),
      recordedAt: new Date('2026-12-22T00:05:00Z'),
      note: 'delayed',
    });

    // Before delayed gap: confirmed prior mode (true).
    expect(
      await findUsdKrwTiingoModeAt(
        f.prisma as never,
        new Date('2026-12-21T23:59:59Z'),
      ),
    ).toBe(true);
    // Inside [effectiveAt, recordedAt): unverified (fail closed!).
    expect(
      await findUsdKrwTiingoModeAt(
        f.prisma as never,
        new Date('2026-12-22T00:02:00Z'),
      ),
    ).toBe('unverified');
    // At or after recordedAt: confirmed new mode (false).
    expect(
      await findUsdKrwTiingoModeAt(
        f.prisma as never,
        new Date('2026-12-22T00:05:00Z'),
      ),
    ).toBe(false);
  });

  it('prevents duplicate rows under concurrent multi-instance startup and yields when superseded during rolling deploy', async () => {
    const f = createFixture();
    const startAt = new Date('2026-12-26T10:00:00Z');

    // 4 instances boot simultaneously with TIINGO_FX_ENABLED=true -> exactly 1 row!
    const concurrent = await Promise.all(
      Array.from({ length: 4 }, () =>
        syncUsdKrwProviderMode(f.prisma as never, true, {
          effectiveAt: startAt,
          recordedAt: startAt,
          instanceStartedAt: startAt,
        }),
      ),
    );
    expect(f.rows).toHaveLength(1);
    expect(concurrent.filter((r) => r.action === 'inserted')).toHaveLength(1);
    expect(concurrent.filter((r) => r.action === 'unchanged')).toHaveLength(3);

    // Older instance (started at 09:59:50 with false) retries after newer instance wrote true at 10:00:00 -> superseded!
    const staleRetry = await syncUsdKrwProviderMode(f.prisma as never, false, {
      effectiveAt: new Date('2026-12-26T09:59:50Z'),
      recordedAt: new Date('2026-12-26T10:00:05Z'),
      instanceStartedAt: new Date('2026-12-26T09:59:50Z'),
    });
    expect(staleRetry).toMatchObject({
      action: 'superseded',
      recordedEnabled: true,
    });
    expect(f.rows).toHaveLength(1);
  });

  it('retries transient startup DB failures with backoff, exposes unverified window while failing, and records separated effectiveAt/recordedAt on recovery', async () => {
    process.env.TIINGO_FX_ENABLED = 'true';
    const f = createFixture({ failTransactions: 2 });
    const service = new UsdKrwModeHistoryService(f.prisma as never);

    try {
      await service.onModuleInit();
      expect(usdKrwCollectionStatus.read().modeHistory).toMatchObject({
        state: 'retrying',
        configuredEnabled: true,
        consecutiveFailures: 1,
        lastFailureCode: 'P1001',
        failedSince: '2026-12-26T10:00:00.000Z',
      });

      // Past instants before failedSince remain unaffected; at/after failedSince fail closed!
      expect(
        await findUsdKrwTiingoModeAt(
          f.prisma as never,
          new Date('2026-12-26T09:59:59.000Z'),
        ),
      ).toBeNull();
      expect(
        await findUsdKrwTiingoModeAt(
          f.prisma as never,
          new Date('2026-12-26T10:00:02.000Z'),
        ),
      ).toBe('unverified');

      // 1st retry at +5s still fails (failure #2).
      await jest.advanceTimersByTimeAsync(USD_KRW_MODE_HISTORY_RETRY_INITIAL_MS);
      expect(usdKrwCollectionStatus.read().modeHistory).toMatchObject({
        state: 'retrying',
        consecutiveFailures: 2,
      });

      // 2nd retry at +10s succeeds -> writes effectiveAt=10:00:00, recordedAt=10:00:15!
      await jest.advanceTimersByTimeAsync(
        USD_KRW_MODE_HISTORY_RETRY_INITIAL_MS * 2,
      );
      expect(usdKrwCollectionStatus.read().modeHistory).toMatchObject({
        state: 'synced',
        lastRecordedAction: 'inserted',
        lastRecordedEnabled: true,
        failedSince: null,
        consecutiveFailures: 0,
        nextRetryAt: null,
      });
      expect(f.rows).toHaveLength(1);
      expect(f.rows[0].effectiveAt.toISOString()).toBe(
        '2026-12-26T10:00:00.000Z',
      );
      expect(f.rows[0].recordedAt.toISOString()).toBe(
        '2026-12-26T10:00:15.000Z',
      );

      // Even after recovery, the unrecorded gap [10:00:00, 10:00:15) stays unverified in DB!
      expect(
        await findUsdKrwTiingoModeAt(
          f.prisma as never,
          new Date('2026-12-26T10:00:07.000Z'),
        ),
      ).toBe('unverified');
      // At/after recordedAt: confirmed true!
      expect(
        await findUsdKrwTiingoModeAt(
          f.prisma as never,
          new Date('2026-12-26T10:00:15.000Z'),
        ),
      ).toBe(true);
    } finally {
      await service.onModuleDestroy();
    }
  });

  it('escalates persistent failures to failed state and stops cleanly on module destroy', async () => {
    process.env.TIINGO_FX_ENABLED = 'true';
    const f = createFixture({ failTransactions: 10 });
    const service = new UsdKrwModeHistoryService(f.prisma as never);

    try {
      await service.onModuleInit(); // failure 1
      await jest.advanceTimersByTimeAsync(USD_KRW_MODE_HISTORY_RETRY_INITIAL_MS); // failure 2
      await jest.advanceTimersByTimeAsync(
        USD_KRW_MODE_HISTORY_RETRY_INITIAL_MS * 2,
      ); // failure 3 -> failed!

      expect(usdKrwCollectionStatus.read().modeHistory).toMatchObject({
        state: 'failed',
        consecutiveFailures: USD_KRW_MODE_HISTORY_PERSISTENT_FAILURE_THRESHOLD,
        lastFailureCode: 'P1001',
      });
    } finally {
      await service.onModuleDestroy();
    }

    const callsAfterDestroy = f.prisma.$transaction.mock.calls.length;
    await jest.advanceTimersByTimeAsync(120_000);
    expect(f.prisma.$transaction.mock.calls.length).toBe(callsAfterDestroy);
  });
});
