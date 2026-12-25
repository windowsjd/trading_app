import { publicSeasonWhere } from '../seasons/season-availability.policy';
jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: {
    Decimal: jest.requireActual('@prisma/client/runtime/client').Decimal,
  },
  OpsJobName: {
    provider_fx_ingest: 'provider_fx_ingest',
    provider_binance_ingest: 'provider_binance_ingest',
    provider_kis_ingest: 'provider_kis_ingest',
    daily_portfolio_snapshot: 'daily_portfolio_snapshot',
    season_ranking_generation: 'season_ranking_generation',
    season_lifecycle_transition: 'season_lifecycle_transition',
    season_settlement: 'season_settlement',
    reward_marker: 'reward_marker',
    market_candle_retention: 'market_candle_retention',
    market_candle_sync: 'market_candle_sync',
    market_candle_reconciliation: 'market_candle_reconciliation',
    market_candle_long_sync: 'market_candle_long_sync',
    futures_candle_sync: 'futures_candle_sync',
    limit_order_matcher: 'limit_order_matcher',
    limit_order_candle_reconciliation: 'limit_order_candle_reconciliation',
    limit_order_matching: 'limit_order_matching',
  },
  OpsJobRunStatus: {
    running: 'running',
    succeeded: 'succeeded',
    failed: 'failed',
    skipped: 'skipped',
    locked: 'locked',
  },
  OpsJobTrigger: {
    scheduler: 'scheduler',
    operator: 'operator',
    manual_script: 'manual_script',
    test: 'test',
  },
  SeasonStatus: { active: 'active' },
  ParticipantStatus: { active: 'active' },
  TradingAccountMode: { general: 'general', beginner: 'beginner' },
  TradingAccountStatus: { active: 'active', suspended: 'suspended' },
  AssetType: {
    domestic_stock: 'domestic_stock',
    us_stock: 'us_stock',
    crypto: 'crypto',
  },
  MarketCandleSyncMode: {
    initial: 'initial',
    incremental: 'incremental',
    repair: 'repair',
  },
}));

jest.mock('../assets/market-candle-long-sync.service', () => ({
  MarketCandleLongSyncService: class MarketCandleLongSyncService {},
  LongCandleSyncInputError: class LongCandleSyncInputError extends Error {},
  MARKET_CANDLE_LONG_SYNC_LOCK_KEY: 'market_candle_long_sync',
  FUTURES_CANDLE_SYNC_LOCK_KEY: 'futures_candle_sync',
}));
jest.mock('../assets/market-candle-sync.service', () => ({
  MarketCandleSyncService: class MarketCandleSyncService {},
}));
jest.mock('../assets/krx-central-candle.service', () => ({
  KrxCentralCandleService: class KrxCentralCandleService {},
}));
jest.mock('../assets/krx-checkpoint-compaction.service', () => ({
  KrxCheckpointCompactionService: class KrxCheckpointCompactionService {},
}));
jest.mock('../assets/market-candle-reconciliation.service', () => ({
  MarketCandleReconciliationService: class MarketCandleReconciliationService {},
}));
jest.mock('../orders/limit-order-matching.service', () => ({
  LimitOrderMatchingService: class LimitOrderMatchingService {},
}));

jest.mock('../batch/daily-portfolio-snapshot-job.service', () => ({
  DailyPortfolioSnapshotJobService: class DailyPortfolioSnapshotJobService {},
}));
jest.mock('../batch/general-daily-snapshot-job.service', () => ({
  GeneralDailySnapshotJobService: class GeneralDailySnapshotJobService {},
}));
jest.mock('../batch/season-lifecycle-transition-job.service', () => ({
  SeasonLifecycleTransitionJobService: class SeasonLifecycleTransitionJobService {},
}));
jest.mock('../batch/season-settlement-job.service', () => ({
  SeasonSettlementJobService: class SeasonSettlementJobService {},
}));
jest.mock('../ranking/ranking-refresh.service', () => ({
  RankingRefreshService: class RankingRefreshService {},
}));
jest.mock('../assets/market-candle-retention.service', () => ({
  MarketCandleRetentionService: class MarketCandleRetentionService {},
}));
jest.mock('../providers/binance/binance-price.ingestion.service', () => ({
  BinancePriceIngestionService: class BinancePriceIngestionService {},
}));
jest.mock('../providers/kis/kis-rest-current-price.ingestion.service', () => ({
  KisRestCurrentPriceIngestionService: class KisRestCurrentPriceIngestionService {},
}));
jest.mock('../providers/kis/kis-websocket.client', () => ({
  KisWebSocketClient: class KisWebSocketClient {},
}));
jest.mock('../providers/exchange-rate/exchange-rate.ingestion.service', () => ({
  ExchangeRateIngestionService: class ExchangeRateIngestionService {},
}));
jest.mock(
  '../providers/korea-exim/korea-exim-exchange.ingestion.service',
  () => ({
    KoreaEximExchangeIngestionService: class KoreaEximExchangeIngestionService {},
  }),
);

import {
  OpsJobName,
  OpsJobRunStatus,
  OpsJobTrigger,
} from '../generated/prisma/client';
import { OpsJobRunnerService } from './ops-job-runner.service';
import { createLimitMatchingDiagnostics } from '../orders/limit-order-matching-diagnostics';
import { assertOpsFailure } from '../../scripts/lib/diagnostic-quality';

describe('OpsJobRunnerService', () => {
  const startedAt = new Date('2026-06-08T00:00:00.000Z');
  const serializedRun = (
    overrides: Partial<{
      id: string;
      jobName: OpsJobName;
      status: OpsJobRunStatus;
      resultJson: unknown;
    }> = {},
  ) => ({
    id: overrides.id ?? 'run-1',
    jobName: overrides.jobName ?? OpsJobName.daily_portfolio_snapshot,
    status: overrides.status ?? OpsJobRunStatus.succeeded,
    trigger: OpsJobTrigger.test,
    requestedBy: null,
    startedAt: startedAt.toISOString(),
    finishedAt: startedAt.toISOString(),
    durationMs: 0,
    lockKey: null,
    idempotencyKey: null,
    dryRun: true,
    attempt: 1,
    maxAttempts: 1,
    errorCode: null,
    errorMessage: null,
    resultJson: overrides.resultJson ?? null,
    metadataJson: null,
    createdAt: startedAt.toISOString(),
    updatedAt: startedAt.toISOString(),
  });

  const createService = (
    options: { krxCentral?: object; krxCompaction?: object } = {},
  ) => {
    const dailyPortfolioSnapshotJobService = {
      run: jest.fn(),
    };
    const generalDailySnapshotJobService = { run: jest.fn() };
    const seasonLifecycleTransitionJobService = {
      run: jest.fn(),
    };
    const seasonSettlementJobService = {
      run: jest.fn(),
    };
    const rankingRefreshService = {
      refreshCurrentRankingsForActiveSeasons: jest.fn(),
    };
    const exchangeRateIngestionService = {
      ingestUsdKrw: jest.fn(),
    };
    const koreaEximExchangeIngestionService = {
      ingestUsdKrw: jest.fn(),
    };
    const binancePriceIngestionService = {
      ingestPrices: jest.fn(),
    };
    const kisRestCurrentPriceIngestionService = {
      ingestCurrentPrices: jest.fn(),
    };
    const kisWebSocketClient = {
      runTradePriceIngestion: jest.fn(),
    };
    const providerTargetResolver = {
      resolveProviderTargets: jest.fn().mockResolvedValue({
        targetSource: 'merged',
        activeAssetCount: 3,
        binanceSymbols: ['BTCUSDT', 'ETHUSDT'],
        kisDomesticSymbols: ['005930'],
        kisUsSymbols: ['AAPL'],
        unsupportedAssets: [],
      }),
    };
    const marketCandleRetentionService = {
      run: jest.fn(),
    };
    const marketCandleSyncService = {
      syncAssets: jest.fn(),
      syncAsset: jest.fn(),
    };
    const marketCandleReconciliationService = {
      reconcile: jest.fn(),
    };
    const limitOrderMatchingService = { matchDueLimitOrders: jest.fn() };
    const marketCandleLongSyncService = {
      syncSpot: jest.fn(),
      syncKrx: jest.fn(),
      syncUs: jest.fn(),
      syncFutures: jest.fn(),
    };
    const prisma = {
      tradingAccount: {
        findFirst: jest.fn().mockResolvedValue({ id: 'account-1' }),
      },
      seasonParticipant: {
        findFirst: jest.fn().mockResolvedValue({ id: 'sp-1' }),
      },
      season: {
        findMany: jest.fn(),
      },
    };
    const lockService = {
      acquireLock: jest.fn(),
      extendLock: jest.fn().mockResolvedValue(true),
      releaseLock: jest.fn(),
    };
    const runService = {
      recordSkipped: jest.fn(),
      recordLocked: jest.fn(),
      createRunning: jest.fn(),
      recordSucceeded: jest.fn(),
      recordFailed: jest.fn(),
      serializeRun: jest.fn((run) => run.serialized ?? serializedRun()),
    };

    return {
      dailyPortfolioSnapshotJobService,
      generalDailySnapshotJobService,
      lockService,
      runService,
      seasonLifecycleTransitionJobService,
      seasonSettlementJobService,
      rankingRefreshService,
      exchangeRateIngestionService,
      koreaEximExchangeIngestionService,
      binancePriceIngestionService,
      kisRestCurrentPriceIngestionService,
      kisWebSocketClient,
      providerTargetResolver,
      marketCandleRetentionService,
      marketCandleSyncService,
      marketCandleReconciliationService,
      limitOrderMatchingService,
      prisma,
      service: new OpsJobRunnerService(
        dailyPortfolioSnapshotJobService as never,
        seasonLifecycleTransitionJobService as never,
        seasonSettlementJobService as never,
        rankingRefreshService as never,
        exchangeRateIngestionService as never,
        koreaEximExchangeIngestionService as never,
        binancePriceIngestionService as never,
        kisRestCurrentPriceIngestionService as never,
        kisWebSocketClient as never,
        providerTargetResolver as never,
        marketCandleRetentionService as never,
        marketCandleSyncService as never,
        prisma as never,
        lockService as never,
        runService as never,
        generalDailySnapshotJobService as never,
        marketCandleReconciliationService as never,
        limitOrderMatchingService as never,
        marketCandleLongSyncService as never,
        options.krxCentral as never,
        options.krxCompaction as never,
      ),
      marketCandleLongSyncService,
    };
  };

  describe('central KRX candle jobs (3b)', () => {
    const lockAcquired = (
      f: ReturnType<typeof createService>,
      lockKey: string,
    ) => {
      f.lockService.acquireLock.mockResolvedValue({
        acquired: true,
        lockKey,
        ownerId: 'owner',
      });
      f.runService.createRunning.mockResolvedValue({ id: 'krx', startedAt });
      f.runService.recordSucceeded.mockResolvedValue({
        serialized: serializedRun(),
      });
    };
    const firstCallArg = (fn: jest.Mock): unknown =>
      (fn.mock.calls as unknown[][])[0][0];
    const central = (enabled = true) => ({
      isEnabled: () => enabled,
      runIntradayTick: jest.fn().mockResolvedValue({ phase: 'intraday' }),
      runRepair: jest.fn().mockResolvedValue({ phase: 'repair' }),
      runDaily: jest.fn().mockResolvedValue({ phase: 'daily' }),
    });

    it.each([
      ['intraday', 'runIntradayTick'],
      ['repair', 'runRepair'],
      ['daily', 'runDaily'],
    ] as const)(
      'runs the %s phase under the central lock key with its scheduled instant',
      async (phase, method) => {
        const krxCentral = central();
        const f = createService({ krxCentral });
        lockAcquired(f, 'market_candle_sync:krx_central');
        const result = await f.service.runKrxCentralCandleJob({
          phase,
          now: startedAt.toISOString(),
          trigger: OpsJobTrigger.scheduler,
          requestedBy: 'scheduler',
        });
        expect(result.success).toBe(true);
        expect(firstCallArg(f.lockService.acquireLock)).toMatchObject({
          jobName: OpsJobName.market_candle_sync,
          lockKey: 'market_candle_sync:krx_central',
        });
        expect(firstCallArg(f.runService.createRunning)).toMatchObject({
          jobName: OpsJobName.market_candle_sync,
          lockKey: 'market_candle_sync:krx_central',
          metadataJson: {
            krxCentralPhase: phase,
            scheduledAt: startedAt.toISOString(),
          },
        });
        const calls = (
          ['runIntradayTick', 'runRepair', 'runDaily'] as const
        ).map((name) => krxCentral[name].mock.calls.length);
        expect(calls).toEqual(
          (['runIntradayTick', 'runRepair', 'runDaily'] as const).map((name) =>
            name === method ? 1 : 0,
          ),
        );
        const input = firstCallArg(krxCentral[method]) as { now: Date };
        expect(input.now.toISOString()).toBe(startedAt.toISOString());
      },
    );

    it('records a skipped run without taking a lock while the collection is disabled', async () => {
      const krxCentral = central(false);
      const f = createService({
        krxCentral,
        krxCompaction: { run: jest.fn() },
      });
      f.runService.recordSkipped.mockResolvedValue({
        serialized: serializedRun({ status: OpsJobRunStatus.skipped }),
      });
      await f.service.runKrxCentralCandleJob({ phase: 'intraday' });
      await f.service.runKrxCheckpointCompactionJob({});
      expect(f.lockService.acquireLock).not.toHaveBeenCalled();
      expect(krxCentral.runIntradayTick).not.toHaveBeenCalled();
      const reasons = (
        f.runService.recordSkipped.mock.calls as unknown[][]
      ).map(
        (call) =>
          (call[0] as { resultJson: { reason: string } }).resultJson.reason,
      );
      expect(reasons).toEqual(['NOT_IMPLEMENTED', 'NOT_IMPLEMENTED']);
    });

    it('compacts checkpoints under its own lock key, separate from the phases', async () => {
      const summary = { assets: 3, rowsDeleted: 10 };
      const krxCompaction = { run: jest.fn().mockResolvedValue(summary) };
      const f = createService({ krxCentral: central(), krxCompaction });
      lockAcquired(f, 'market_candle_sync:krx_compaction');
      const result = await f.service.runKrxCheckpointCompactionJob({
        now: startedAt.toISOString(),
        trigger: OpsJobTrigger.scheduler,
      });
      expect(result.success).toBe(true);
      expect(firstCallArg(f.lockService.acquireLock)).toMatchObject({
        lockKey: 'market_candle_sync:krx_compaction',
      });
      expect(krxCompaction.run).toHaveBeenCalledTimes(1);
      const input = firstCallArg(krxCompaction.run) as {
        now: Date;
        dryRun?: boolean;
      };
      expect(input.now.toISOString()).toBe(startedAt.toISOString());
      expect(input.dryRun === undefined).toBe(true);
      expect(f.runService.recordSucceeded).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'krx' }),
        { resultJson: summary },
      );
    });
  });

  it('forwards the complete bounded limit matcher summary to Ops persistence', async () => {
    const f = createService();
    const run = { id: 'limit-run', startedAt };
    f.lockService.acquireLock.mockResolvedValue({
      acquired: true,
      lockKey: 'limit_order_matching:current',
      ownerId: 'owner',
    });
    f.runService.createRunning.mockResolvedValue(run);
    f.runService.recordSucceeded.mockResolvedValue({
      serialized: serializedRun(),
    });
    const diagnostics = createLimitMatchingDiagnostics();
    diagnostics.planning.noPlan = 3;
    diagnostics.planning.pathA.limit_not_crossed = 3;
    diagnostics.planning.pathB.no_limit_touch = 3;
    diagnostics.execution.skipReasons.fx_evidence_unavailable = 1;
    diagnostics.execution.errorReasons.ORDER_RESERVATION_INCONSISTENT = 1;
    const summary = {
      assetsScanned: 1,
      candidatesScanned: 5,
      ordersConsidered: 2,
      filledPathA: 0,
      filledPathB: 0,
      skipped: 1,
      errors: 1,
      scanExhausted: false,
      batchExhausted: false,
      diagnostics,
    };
    f.limitOrderMatchingService.matchDueLimitOrders.mockResolvedValue(summary);
    const result = await f.service.runLimitOrderMatchingJob({
      now: startedAt.toISOString(),
    });
    expect(result.success).toBe(true);
    expect(f.runService.recordSucceeded).toHaveBeenCalledWith(run, {
      resultJson: summary,
    });
    expect(f.runService.createRunning).toHaveBeenCalledWith(
      expect.objectContaining({ jobName: OpsJobName.limit_order_matching }),
    );
    expect(
      f.limitOrderMatchingService.matchDueLimitOrders,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ isLockOwned: expect.any(Function) }),
    );
  });

  it('projects unexpected Provider job failures to Ops without returning raw text or an HTTP diagnostic', async () => {
    const f = createService();
    const run = { id: 'provider-run', startedAt };
    f.lockService.acquireLock.mockResolvedValue({
      acquired: true,
      lockKey: 'provider_binance_ingest:prices',
      ownerId: 'owner',
    });
    f.runService.createRunning.mockResolvedValue(run);
    f.runService.recordFailed.mockImplementation((_run, input) =>
      Promise.resolve({
        serialized: serializedRun({
          status: OpsJobRunStatus.failed,
          resultJson: input.resultJson,
        }),
      }),
    );
    f.binancePriceIngestionService.ingestPrices.mockRejectedValue(
      Object.assign(
        new Error(
          'postgres://fake:fake@db.invalid/db Authorization Bearer fake-token https://provider.invalid/body 987654.12345678',
        ),
        { code: 'P1001' },
      ),
    );
    const response = await f.service.runProviderBinanceIngestJob({
      trigger: OpsJobTrigger.scheduler,
    });
    assertOpsFailure(
      response,
      'OPS_JOB_FAILED',
      'backend/src/ops/ops-job-runner.service.ts#runProviderBinanceIngestJob',
    );
    expect(response).toMatchObject({
      success: false,
      error: {
        code: 'OPS_JOB_FAILED',
        message: 'Background operation failed.',
      },
    });
    expect(f.runService.recordFailed).toHaveBeenCalledWith(
      run,
      expect.objectContaining({
        errorCode: 'OPS_JOB_FAILED',
        errorMessage: 'Background operation failed.',
        resultJson: {
          failure: {
            code: 'P1001',
            message: 'Background operation failed.',
            safeCause: {
              code: 'P1001',
              category: 'db_connection_failed',
              errorType: 'Error',
            },
          },
        },
      }),
    );
    expect(
      JSON.stringify([response, f.runService.recordFailed.mock.calls]),
    ).not.toMatch(/db.invalid|fake-token|provider.invalid|987654|diagnostic/);
  });

  it('persists only safe cause metadata when a limit matcher cycle query fails', async () => {
    const f = createService();
    const run = { id: 'limit-run', startedAt };
    f.lockService.acquireLock.mockResolvedValue({
      acquired: true,
      lockKey: 'limit_order_matching:current',
      ownerId: 'owner',
    });
    f.runService.createRunning.mockResolvedValue(run);
    f.runService.recordFailed.mockResolvedValue({
      serialized: serializedRun({ status: OpsJobRunStatus.failed }),
    });
    f.limitOrderMatchingService.matchDueLimitOrders.mockRejectedValue(
      Object.assign(new Error('RAW_POISON SELECT price wallet 987654'), {
        code: 'P1001',
      }),
    );
    const result = await f.service.runLimitOrderMatchingJob();
    expect(result.success).toBe(false);
    expect(f.runService.recordFailed).toHaveBeenCalledWith(run, {
      errorCode: 'OPS_JOB_FAILED',
      errorMessage: 'Limit-order matching failed.',
      resultJson: {
        phase: 'cycle',
        cause: {
          category: 'db_connection_failed',
          errorType: 'Error',
          code: 'P1001',
        },
      },
    });
    expect(
      JSON.stringify([result, f.runService.recordFailed.mock.calls]),
    ).not.toMatch(/RAW_POISON|SELECT price|987654/);
    expect(f.runService.recordSucceeded).not.toHaveBeenCalled();
  });

  describe('scheduled daily history', () => {
    const originalEnv = { ...process.env };
    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-07T15:00:00.000Z'));
      process.env.SCHEDULER_TIMEZONE = 'Asia/Seoul';
    });
    afterEach(() => {
      jest.useRealTimers();
      process.env = { ...originalEnv };
    });

    function setup() {
      const fixture = createService();
      fixture.prisma.season.findMany.mockResolvedValue([
        { id: 'season-1' },
        { id: 'season-2' },
      ]);
      fixture.lockService.acquireLock.mockImplementation(({ lockKey }) =>
        Promise.resolve({ acquired: true, lockKey, ownerId: 'owner' }),
      );
      fixture.runService.createRunning.mockResolvedValue({
        id: 'run-1',
        startedAt,
      });
      fixture.runService.recordSucceeded.mockResolvedValue({
        serialized: serializedRun(),
      });
      fixture.runService.recordFailed.mockResolvedValue({
        serialized: serializedRun({ status: OpsJobRunStatus.failed }),
      });
      const batch = (summary: unknown) => ({
        success: true,
        data: {
          run: {
            id: 'batch-1',
            status: 'succeeded',
            resultPayloadJson: summary,
          },
          deduplicated: false,
          skipped: false,
        },
      });
      fixture.dailyPortfolioSnapshotJobService.run.mockResolvedValue(
        batch({ participants: { failed: 0 } }),
      );
      fixture.generalDailySnapshotJobService.run.mockResolvedValue(
        batch({ accounts: { failed: 0 } }),
      );
      return { ...fixture, batch };
    }

    it('selects all currently active seasons and separately runs general under existing Ops locks', async () => {
      const f = setup();
      await f.service.runScheduledDailySnapshotJobs({
        trigger: OpsJobTrigger.scheduler,
      });
      expect(f.prisma.season.findMany).toHaveBeenCalledWith({
        where: {
          status: 'active',
          ...publicSeasonWhere(expect.any(Date) as Date),
          startAt: { lte: new Date() },
          endAt: { gt: new Date() },
        },
        orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      });
      expect(f.generalDailySnapshotJobService.run).toHaveBeenCalledWith(
        expect.objectContaining({
          snapshotDate: '2026-06-08',
          snapshotTimezone: 'Asia/Seoul',
          dryRun: false,
        }),
      );
      for (const seasonId of ['season-1', 'season-2']) {
        expect(f.dailyPortfolioSnapshotJobService.run).toHaveBeenCalledWith(
          expect.objectContaining({
            seasonId,
            snapshotDate: '2026-06-08',
            snapshotTimezone: 'Asia/Seoul',
          }),
        );
      }
      expect(f.lockService.acquireLock).toHaveBeenCalledWith(
        expect.objectContaining({
          jobName: OpsJobName.daily_portfolio_snapshot,
          lockKey: 'daily_portfolio_snapshot:general:2026-06-08',
        }),
      );
      expect(f.lockService.releaseLock).toHaveBeenCalledTimes(3);
      expect(
        f.rankingRefreshService.refreshCurrentRankingsForActiveSeasons,
      ).not.toHaveBeenCalled();
      expect(f.seasonSettlementJobService.run).not.toHaveBeenCalled();
    });

    it('keeps general independent of a missing or expired optional season filter', async () => {
      const f = setup();
      f.prisma.season.findMany.mockResolvedValue([]);
      await f.service.runScheduledDailySnapshotJobs({
        seasonId: 'expired-season',
      });
      expect(f.prisma.season.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'expired-season',
            status: 'active',
          }),
        }),
      );
      expect(f.generalDailySnapshotJobService.run).toHaveBeenCalledTimes(1);
      expect(f.dailyPortfolioSnapshotJobService.run).not.toHaveBeenCalled();
    });

    it('only reads preflight for ten completed ticks, without writers, locks, or Ops/Batch audits', async () => {
      const f = setup();
      f.prisma.tradingAccount.findFirst.mockResolvedValue(null);
      f.prisma.seasonParticipant.findFirst.mockResolvedValue(null);
      const general = jest.spyOn(f.service, 'runGeneralDailySnapshotJob');
      const season = jest.spyOn(f.service, 'runDailyPortfolioSnapshotJob');
      // Real writer entrypoints ensure no BatchService entry is hidden by a
      // mocked writer when a completed scope is dispatched accidentally.
      const batchService = { runJob: jest.fn() };
      const { GeneralDailySnapshotJobService } = jest.requireActual(
        '../batch/general-daily-snapshot-job.service',
      );
      const { DailyPortfolioSnapshotJobService } = jest.requireActual(
        '../batch/daily-portfolio-snapshot-job.service',
      );
      const generalWriter = new GeneralDailySnapshotJobService(
        batchService,
        f.prisma,
        {},
      );
      const seasonWriter = new DailyPortfolioSnapshotJobService(
        batchService,
        f.prisma,
        {},
      );
      f.generalDailySnapshotJobService.run.mockImplementation((input) =>
        generalWriter.run(input),
      );
      f.dailyPortfolioSnapshotJobService.run.mockImplementation((input) =>
        seasonWriter.run(input),
      );

      for (let tick = 0; tick < 10; tick += 1) {
        expect(await f.service.runScheduledDailySnapshotJobs({})).toEqual([]);
        jest.advanceTimersByTime(60_000);
      }

      expect(general).not.toHaveBeenCalled();
      expect(season).not.toHaveBeenCalled();
      expect(f.generalDailySnapshotJobService.run).not.toHaveBeenCalled();
      expect(f.dailyPortfolioSnapshotJobService.run).not.toHaveBeenCalled();
      expect(batchService.runJob).not.toHaveBeenCalled();
      expect(f.lockService.acquireLock).not.toHaveBeenCalled();
      for (const write of [
        'createRunning',
        'recordLocked',
        'recordSkipped',
        'recordFailed',
        'recordSucceeded',
      ] as const) {
        expect(f.runService[write]).not.toHaveBeenCalled();
      }
      expect(f.prisma.tradingAccount.findFirst).toHaveBeenCalledTimes(10);
      expect(f.prisma.season.findMany).toHaveBeenCalledTimes(10);
      expect(f.prisma.seasonParticipant.findFirst).toHaveBeenCalledTimes(20);
      expect(f.prisma.tradingAccount.findFirst).toHaveBeenCalledWith({
        where: {
          mode: { in: ['general', 'beginner'] },
          status: { in: ['active', 'suspended'] },
          dailyPortfolioSnapshots: {
            none: { snapshotDate: new Date('2026-06-08T00:00:00.000Z') },
          },
        },
        select: { id: true },
      });
      for (const seasonId of ['season-1', 'season-2']) {
        expect(f.prisma.seasonParticipant.findFirst).toHaveBeenCalledWith({
          where: {
            seasonId,
            participantStatus: 'active',
            tradingAccount: {
              dailyPortfolioSnapshots: {
                none: { snapshotDate: new Date('2026-06-08T00:00:00.000Z') },
              },
            },
          },
          select: { id: true },
        });
      }
    });

    it('runs missing general exactly once while completed seasons create no jobs', async () => {
      const f = setup();
      f.prisma.seasonParticipant.findFirst.mockResolvedValue(null);
      const general = jest.spyOn(f.service, 'runGeneralDailySnapshotJob');
      const season = jest.spyOn(f.service, 'runDailyPortfolioSnapshotJob');
      await f.service.runScheduledDailySnapshotJobs({});
      expect(general).toHaveBeenCalledTimes(1);
      expect(f.generalDailySnapshotJobService.run).toHaveBeenCalledTimes(1);
      expect(season).not.toHaveBeenCalled();
      expect(f.dailyPortfolioSnapshotJobService.run).not.toHaveBeenCalled();
      expect(f.runService.createRunning).toHaveBeenCalledTimes(1);
    });

    it('runs only the season with a missing participant', async () => {
      const f = setup();
      f.prisma.tradingAccount.findFirst.mockResolvedValue(null);
      f.prisma.seasonParticipant.findFirst.mockResolvedValueOnce(null);
      await f.service.runScheduledDailySnapshotJobs({});
      expect(f.generalDailySnapshotJobService.run).not.toHaveBeenCalled();
      expect(f.dailyPortfolioSnapshotJobService.run).toHaveBeenCalledTimes(1);
      expect(f.dailyPortfolioSnapshotJobService.run).toHaveBeenCalledWith(
        expect.objectContaining({ seasonId: 'season-2' }),
      );
      expect(f.runService.createRunning).toHaveBeenCalledTimes(1);
    });

    it.each(['general', 'season'])(
      'detects a late %s target after a completed tick and starts a fresh attempt',
      async (scope) => {
        const f = setup();
        f.prisma.tradingAccount.findFirst.mockResolvedValue(null);
        f.prisma.seasonParticipant.findFirst.mockResolvedValue(null);
        const addMissing = () => {
          if (scope === 'general') {
            f.prisma.tradingAccount.findFirst.mockResolvedValueOnce({
              id: 'late-account',
            });
          } else {
            f.prisma.seasonParticipant.findFirst.mockResolvedValueOnce({
              id: 'late-participant',
            });
          }
        };
        addMissing();
        await f.service.runScheduledDailySnapshotJobs({});
        expect(await f.service.runScheduledDailySnapshotJobs({})).toEqual([]);
        addMissing();
        await f.service.runScheduledDailySnapshotJobs({});
        const writer =
          scope === 'general'
            ? f.generalDailySnapshotJobService
            : f.dailyPortfolioSnapshotJobService;
        const other =
          scope === 'general'
            ? f.dailyPortfolioSnapshotJobService
            : f.generalDailySnapshotJobService;
        expect(writer.run).toHaveBeenCalledTimes(2);
        expect(other.run).not.toHaveBeenCalled();
        expect(
          new Set(writer.run.mock.calls.map(([input]) => input.idempotencyKey))
            .size,
        ).toBe(2);
        expect(f.runService.createRunning).toHaveBeenCalledTimes(2);
      },
    );

    it('retries missing rows after partial failures with new batch keys and keeps other scopes running', async () => {
      const f = setup();
      f.generalDailySnapshotJobService.run.mockResolvedValueOnce(
        f.batch({ accounts: { failed: 1 }, errors: ['unavailable'] }),
      );
      f.dailyPortfolioSnapshotJobService.run.mockResolvedValueOnce(
        f.batch({ participants: { failed: 1 } }),
      );
      const first = await f.service.runScheduledDailySnapshotJobs({});
      expect(first.map((r) => r.success)).toEqual([false, false, true]);
      // A succeeded, B is still missing in season-1; season-2 is complete.
      f.prisma.seasonParticipant.findFirst
        .mockResolvedValueOnce({ id: 'participant-B' })
        .mockResolvedValueOnce(null);
      const second = await f.service.runScheduledDailySnapshotJobs({});
      expect(second).toHaveLength(2);
      expect(second.every((r) => r.success)).toBe(true);
      const keys = f.generalDailySnapshotJobService.run.mock.calls.map(
        ([input]) => input.idempotencyKey,
      );
      expect(new Set(keys).size).toBe(2);
      const seasonKeys = f.dailyPortfolioSnapshotJobService.run.mock.calls.map(
        ([input]) => input.idempotencyKey,
      );
      expect(new Set(seasonKeys).size).toBe(3);
      expect(f.dailyPortfolioSnapshotJobService.run).toHaveBeenLastCalledWith(
        expect.objectContaining({ seasonId: 'season-1' }),
      );
      f.prisma.tradingAccount.findFirst.mockResolvedValue(null);
      f.prisma.seasonParticipant.findFirst.mockResolvedValue(null);
      expect(await f.service.runScheduledDailySnapshotJobs({})).toEqual([]);
      expect(f.runService.createRunning).toHaveBeenCalledTimes(5);
      expect(f.runService.recordFailed).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          errorCode: 'DAILY_SNAPSHOT_PARTIAL_FAILURE',
        }),
      );
    });

    it('retries a thrown batch failure on the next tick', async () => {
      const f = setup();
      f.generalDailySnapshotJobService.run.mockRejectedValueOnce(
        new Error('temporary DB failure'),
      );
      await f.service.runScheduledDailySnapshotJobs({});
      await f.service.runScheduledDailySnapshotJobs({});
      expect(f.generalDailySnapshotJobService.run).toHaveBeenCalledTimes(2);
      expect(f.dailyPortfolioSnapshotJobService.run).toHaveBeenCalledTimes(4);
    });
  });

  it('runs market candle reconciliation through the market lock and Ops audit path', async () => {
    const {
      service,
      lockService,
      runService,
      marketCandleReconciliationService,
    } = createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'market_candle_reconciliation:crypto',
      ownerId: 'owner-reconciliation',
      expiresAt: new Date('2026-07-13T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({ id: 'run-1', startedAt });
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.market_candle_reconciliation,
      }),
    });
    marketCandleReconciliationService.reconcile.mockResolvedValueOnce({
      dryRun: false,
      market: 'CRYPTO',
      assetsChecked: 1,
      missingRows: 0,
      correctedRows: 1,
      unchangedRows: 0,
      failedAssets: 0,
      results: [],
      startedAt,
      finishedAt: startedAt,
    });

    await expect(
      service.runMarketCandleReconciliationJob({
        market: 'crypto',
        targets: ['5m'],
        requestedBy: 'scheduler',
      }),
    ).resolves.toMatchObject({ success: true });
    expect(lockService.acquireLock).toHaveBeenCalledWith(
      expect.objectContaining({
        jobName: OpsJobName.market_candle_reconciliation,
        lockKey: 'market_candle_reconciliation:crypto',
      }),
    );
    expect(marketCandleReconciliationService.reconcile).toHaveBeenCalledWith(
      expect.objectContaining({
        market: 'CRYPTO',
        targets: ['5m'],
        dryRun: false,
      }),
    );
  });

  it('keeps reconciliation dry-run provider/write free inside the service plan', async () => {
    const {
      service,
      lockService,
      runService,
      marketCandleReconciliationService,
    } = createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'market_candle_reconciliation:krx',
      ownerId: 'owner-reconciliation',
      expiresAt: new Date('2026-07-13T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({ id: 'run-1', startedAt });
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.market_candle_reconciliation,
      }),
    });
    marketCandleReconciliationService.reconcile.mockResolvedValueOnce({
      dryRun: true,
      market: 'KRX',
      assetsChecked: 2,
      missingRows: 0,
      correctedRows: 0,
      unchangedRows: 0,
      failedAssets: 0,
      results: [],
      startedAt,
      finishedAt: startedAt,
    });
    await service.runMarketCandleReconciliationJob({
      market: 'KRX',
      dryRun: true,
    });
    expect(marketCandleReconciliationService.reconcile).toHaveBeenCalledTimes(
      1,
    );
    expect(marketCandleReconciliationService.reconcile).toHaveBeenCalledWith(
      expect.objectContaining({ dryRun: true, market: 'KRX' }),
    );
  });

  it('rejects unbounded or partial reconciliation ranges before starting an Ops run', async () => {
    const { service, runService } = createService();
    await expect(
      service.runMarketCandleReconciliationJob({
        market: 'CRYPTO',
        from: '2026-07-13T00:00:00.000Z',
        maxPages: 0,
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(runService.createRunning).not.toHaveBeenCalled();
  });

  it('runs provider FX ingestion through locked provider services', async () => {
    const {
      exchangeRateIngestionService,
      koreaEximExchangeIngestionService,
      lockService,
      runService,
      service,
    } = createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'provider_fx_ingest:usd_krw',
      ownerId: 'owner-fx',
      expiresAt: new Date('2026-06-08T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'run-fx',
      startedAt,
    });
    koreaEximExchangeIngestionService.ingestUsdKrw.mockResolvedValueOnce({
      success: true,
      provider: 'korea_exim_exchange_rate',
      dryRun: false,
      created: 1,
      skipped: 0,
      wouldCreate: 0,
    });
    exchangeRateIngestionService.ingestUsdKrw.mockResolvedValueOnce({
      success: true,
      provider: 'exchange_rate_api',
      dryRun: false,
      created: 0,
      skipped: 1,
      wouldCreate: 0,
    });
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.provider_fx_ingest,
      }),
    });

    const response = await service.runProviderFxIngestJob({
      trigger: OpsJobTrigger.test,
      requestedBy: 'scheduler',
    });

    expect(response).toMatchObject({
      success: true,
      data: {
        locked: false,
        skipped: false,
      },
    });
    expect(koreaEximExchangeIngestionService.ingestUsdKrw).toHaveBeenCalledWith(
      {
        dryRun: false,
        requestedBy: 'scheduler',
      },
    );
    expect(exchangeRateIngestionService.ingestUsdKrw).toHaveBeenCalledWith({
      dryRun: false,
      requestedBy: 'scheduler',
    });
    expect(runService.recordSucceeded).toHaveBeenCalledWith(
      {
        id: 'run-fx',
        startedAt,
      },
      expect.objectContaining({
        resultJson: expect.objectContaining({
          state: 'completed',
          created: 1,
          skipped: 1,
        }),
      }),
    );
    expect(lockService.releaseLock).toHaveBeenCalledWith({
      lockKey: 'provider_fx_ingest:usd_krw',
      ownerId: 'owner-fx',
    });
  });

  it.each([true, false])(
    'with Tiingo FX, only keeps the daily backup notice stored (success=%s)',
    async (success) => {
      process.env.TIINGO_FX_ENABLED = 'true';
      try {
        const f = createService();
        const ensureDailyNotice = jest.fn().mockResolvedValue({
          success,
          provider: 'korea_exim_exchange_rate',
          created: 0,
          skipped: 1,
          wouldCreate: 0,
        });
        Object.assign(f.koreaEximExchangeIngestionService, {
          ensureDailyNotice,
        });
        f.lockService.acquireLock.mockResolvedValue({
          acquired: true,
          lockKey: 'provider_fx_ingest:usd_krw',
          ownerId: 'owner-fx',
        });
        f.runService.createRunning.mockResolvedValue({
          id: 'run-fx',
          startedAt,
        });
        f.runService.recordSucceeded.mockResolvedValue({
          serialized: serializedRun(),
        });
        f.runService.recordFailed.mockResolvedValue({
          serialized: serializedRun({ status: OpsJobRunStatus.failed }),
        });
        const response = await f.service.runProviderFxIngestJob({
          trigger: OpsJobTrigger.scheduler,
        });
        expect(response.success).toBe(success);
        expect(ensureDailyNotice).toHaveBeenCalledTimes(1);
        expect(
          f.koreaEximExchangeIngestionService.ingestUsdKrw,
        ).not.toHaveBeenCalled();
        expect(
          f.exchangeRateIngestionService.ingestUsdKrw,
        ).not.toHaveBeenCalled();
      } finally {
        delete process.env.TIINGO_FX_ENABLED;
      }
    },
  );

  it.each([
    [true, false],
    [false, true],
    [false, false],
  ])(
    'preserves combined FX provider success (EXIM=%s, ExchangeRate=%s)',
    async (eximSuccess, exchangeSuccess) => {
      const f = createService();
      f.lockService.acquireLock.mockResolvedValue({
        acquired: true,
        lockKey: 'provider_fx_ingest:usd_krw',
        ownerId: 'owner-fx',
      });
      f.runService.createRunning.mockResolvedValue({ id: 'run-fx', startedAt });
      f.runService.recordSucceeded.mockResolvedValue({
        serialized: serializedRun(),
      });
      f.runService.recordFailed.mockResolvedValue({
        serialized: serializedRun({ status: OpsJobRunStatus.failed }),
      });
      const result = (success: boolean) => ({
        success,
        created: success ? 1 : 0,
        skipped: 0,
        wouldCreate: 0,
      });
      f.koreaEximExchangeIngestionService.ingestUsdKrw.mockResolvedValue(
        result(eximSuccess),
      );
      f.exchangeRateIngestionService.ingestUsdKrw.mockResolvedValue(
        result(exchangeSuccess),
      );
      const response = await f.service.runProviderFxIngestJob({
        trigger: OpsJobTrigger.scheduler,
      });
      expect(
        f.koreaEximExchangeIngestionService.ingestUsdKrw,
      ).toHaveBeenCalledTimes(1);
      expect(f.exchangeRateIngestionService.ingestUsdKrw).toHaveBeenCalledTimes(
        1,
      );
      expect(response.success).toBe(eximSuccess || exchangeSuccess);
      if (eximSuccess || exchangeSuccess) {
        expect(f.runService.recordSucceeded).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            resultJson: expect.objectContaining({ state: 'completed' }),
          }),
        );
      } else {
        expect(f.runService.recordFailed).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ errorCode: 'PROVIDER_FX_INGEST_FAILED' }),
        );
      }
      expect(f.lockService.releaseLock).toHaveBeenCalledTimes(1);
    },
  );

  const longSummary = (
    market: string,
    failed = 0,
    stopReason: string | null = null,
  ) => ({
    market,
    mode: 'incremental',
    dryRun: false,
    window: { from: null, to: null, unit: 'days', size: 2 },
    startedAt: '2026-10-13T08:00:00.000Z',
    finishedAt: '2026-10-13T08:00:01.000Z',
    series: [],
    totals: {
      series: 1,
      rowsWritten: 2,
      providerCalls: 1,
      held: 1,
      pending: 0,
      failed,
      notStarted: 0,
    },
    stopReason,
    // Mirrors MarketCandleLongSyncService's run verdict.
    runFailed: failed > 0 || stopReason === 'canceled',
  });

  it('runs the long-range 4h job under its shared lock and keeps held KRX sessions a data outcome', async () => {
    const f = createService();
    f.lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'market_candle_long_sync',
      ownerId: 'owner',
      expiresAt: new Date('2026-10-13T08:10:00.000Z'),
    });
    f.runService.createRunning.mockResolvedValueOnce({
      id: 'long-run',
      startedAt,
    });
    f.runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.market_candle_long_sync,
      }),
    });
    f.marketCandleLongSyncService.syncSpot.mockResolvedValueOnce(
      longSummary('spot'),
    );
    f.marketCandleLongSyncService.syncKrx.mockResolvedValueOnce(
      longSummary('krx'),
    );

    await f.service.runMarketCandleLongSyncJob({
      trigger: OpsJobTrigger.test,
      now: '2026-10-13T08:00:00.000Z',
    });

    expect(f.lockService.acquireLock).toHaveBeenCalledWith(
      expect.objectContaining({ lockKey: 'market_candle_long_sync' }),
    );
    expect(f.marketCandleLongSyncService.syncSpot).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'incremental', dryRun: false }),
    );
    expect(f.marketCandleLongSyncService.syncFutures).not.toHaveBeenCalled();
    const [, recorded] = f.runService.recordSucceeded.mock
      .calls[0] as unknown as [
      unknown,
      { resultJson: Record<string, { market: string }> },
    ];
    expect(Object.keys(recorded.resultJson)).toEqual(['spot', 'krx']);
    expect(recorded.resultJson.krx.market).toBe('krx');
  });

  it('records the futures candle job as failed when an instrument failed', async () => {
    const f = createService();
    f.lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'futures_candle_sync',
      ownerId: 'owner',
      expiresAt: new Date('2026-10-13T08:10:00.000Z'),
    });
    f.runService.createRunning.mockResolvedValueOnce({
      id: 'futures-run',
      startedAt,
    });
    f.runService.recordFailed.mockResolvedValueOnce({
      serialized: serializedRun({ jobName: OpsJobName.futures_candle_sync }),
    });
    f.marketCandleLongSyncService.syncFutures.mockResolvedValueOnce(
      longSummary('futures', 1),
    );

    await f.service
      .runFuturesCandleSyncJob({ trigger: OpsJobTrigger.test })
      .catch(() => undefined);

    expect(f.marketCandleLongSyncService.syncSpot).not.toHaveBeenCalled();
    expect(f.runService.recordFailed).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorCode: 'FUTURES_CANDLE_SYNC_FAILED' }),
    );
  });

  it('records the long-range job as failed when a market run was canceled with no failed series', async () => {
    const f = createService();
    f.lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'market_candle_long_sync',
      ownerId: 'owner',
      expiresAt: new Date('2026-10-13T08:10:00.000Z'),
    });
    f.runService.createRunning.mockResolvedValueOnce({
      id: 'long-run',
      startedAt,
    });
    f.runService.recordFailed.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.market_candle_long_sync,
      }),
    });
    f.marketCandleLongSyncService.syncSpot.mockResolvedValueOnce(
      longSummary('spot'),
    );
    f.marketCandleLongSyncService.syncKrx.mockResolvedValueOnce(
      longSummary('krx', 0, 'canceled'),
    );

    const response = await f.service.runMarketCandleLongSyncJob({
      trigger: OpsJobTrigger.test,
      now: '2026-10-13T08:00:00.000Z',
    });

    expect(response.success).toBe(false);
    expect(f.runService.recordSucceeded).not.toHaveBeenCalled();
    const [, failure] = f.runService.recordFailed.mock.calls[0] as unknown as [
      unknown,
      { errorCode: string },
    ];
    expect(failure.errorCode).toBe('MARKET_CANDLE_LONG_SYNC_FAILED');
    expect(f.lockService.releaseLock).toHaveBeenCalledTimes(1);
  });

  it('keeps the long-range job succeeded on a planned call-cap stop', async () => {
    const f = createService();
    f.lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'market_candle_long_sync',
      ownerId: 'owner',
      expiresAt: new Date('2026-10-13T08:10:00.000Z'),
    });
    f.runService.createRunning.mockResolvedValueOnce({
      id: 'long-run',
      startedAt,
    });
    f.runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.market_candle_long_sync,
      }),
    });
    f.marketCandleLongSyncService.syncKrx.mockResolvedValueOnce(
      longSummary('krx', 0, 'call_cap'),
    );

    await f.service.runMarketCandleLongSyncJob({
      trigger: OpsJobTrigger.test,
      markets: ['krx'],
    });

    expect(f.runService.recordSucceeded).toHaveBeenCalledTimes(1);
    expect(f.runService.recordFailed).not.toHaveBeenCalled();
  });

  it('runs the US long-range market (stored Tiingo 5m → 4h) under the same lock when listed', async () => {
    const f = createService();
    f.lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'market_candle_long_sync',
      ownerId: 'owner',
      expiresAt: new Date('2026-10-17T08:10:00.000Z'),
    });
    f.runService.createRunning.mockResolvedValueOnce({
      id: 'long-run',
      startedAt,
    });
    f.runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.market_candle_long_sync,
      }),
    });
    f.marketCandleLongSyncService.syncUs.mockResolvedValueOnce(
      longSummary('us'),
    );

    await f.service.runMarketCandleLongSyncJob({
      trigger: OpsJobTrigger.test,
      markets: ['us'],
    });

    expect(f.marketCandleLongSyncService.syncUs).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'incremental' }),
    );
    expect(f.marketCandleLongSyncService.syncKrx).not.toHaveBeenCalled();
    expect(f.runService.recordSucceeded).toHaveBeenCalledTimes(1);
  });

  it('rejects an unknown long-range market before any provider work', async () => {
    const f = createService();
    // `us` is a market since 2026-10-17 (stored Tiingo 5m → 4h); futures
    // has its own job, and an unknown name is never guessed.
    for (const market of ['futures', 'nyse'])
      await expect(
        f.service.runMarketCandleLongSyncJob({ markets: [market] }),
      ).rejects.toBeDefined();
    expect(f.lockService.acquireLock).not.toHaveBeenCalled();
    expect(f.marketCandleLongSyncService.syncKrx).not.toHaveBeenCalled();
  });

  it('runs retention through the shared lock/run path and records its result', async () => {
    const { lockService, runService, marketCandleRetentionService, service } =
      createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'market_candle_retention:5m',
      ownerId: 'retention-owner',
      expiresAt: new Date('2026-07-11T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'retention-run',
      startedAt,
    });
    marketCandleRetentionService.run.mockResolvedValueOnce({
      cutoff: new Date('2026-06-06T00:00:00.000Z'),
      retentionDays: 45,
      deletedCount: 12,
      batchCount: 2,
      fourHour: {
        cutoff: new Date('2026-01-12T00:00:00.000Z'),
        retentionDays: 180,
        deletedCount: 4,
        batchCount: 1,
      },
      futuresFourHour: null,
      startedAt: new Date('2026-07-11T00:00:00.000Z'),
      finishedAt: new Date('2026-07-11T00:00:01.000Z'),
    });
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.market_candle_retention,
      }),
    });

    await service.runMarketCandleRetentionJob({
      trigger: OpsJobTrigger.test,
      now: '2026-07-11T00:00:00.000Z',
    });
    expect(marketCandleRetentionService.run).toHaveBeenCalledWith(
      expect.objectContaining({ retentionDays: 45, batchSize: 5000 }),
    );
    expect(runService.recordSucceeded).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        resultJson: expect.objectContaining({
          cutoff: '2026-06-06T00:00:00.000Z',
          deletedCount: 12,
          batchCount: 2,
          fourHour: {
            cutoff: '2026-01-12T00:00:00.000Z',
            retentionDays: 180,
            deletedCount: 4,
            batchCount: 1,
          },
          futuresFourHour: null,
        }),
      }),
    );
    expect(lockService.releaseLock).toHaveBeenCalledWith({
      lockKey: 'market_candle_retention:5m',
      ownerId: 'retention-owner',
    });
  });

  it('does not call retention storage during a dry run', async () => {
    const { lockService, runService, marketCandleRetentionService, service } =
      createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'market_candle_retention:5m',
      ownerId: 'dry-owner',
      expiresAt: new Date('2026-07-11T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'dry-run',
      startedAt,
    });
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.market_candle_retention,
      }),
    });
    await service.runMarketCandleRetentionJob({
      dryRun: true,
      now: '2026-07-11T00:00:00.000Z',
    });
    expect(marketCandleRetentionService.run).not.toHaveBeenCalled();
    expect(runService.recordSucceeded).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        resultJson: expect.objectContaining({ dryRun: true, deletedCount: 0 }),
      }),
    );
  });

  it('releases the retention lock when creating the Ops run record fails', async () => {
    const { lockService, runService, service } = createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'market_candle_retention:5m',
      ownerId: 'orphan-prevention-owner',
      expiresAt: new Date('2026-07-11T00:10:00.000Z'),
    });
    runService.createRunning.mockRejectedValueOnce(new Error('run DB failed'));
    await expect(service.runMarketCandleRetentionJob()).rejects.toThrow(
      'run DB failed',
    );
    expect(lockService.releaseLock).toHaveBeenCalledWith({
      lockKey: 'market_candle_retention:5m',
      ownerId: 'orphan-prevention-owner',
    });
  });

  it('runs market candle sync through the shared lock/run path with parsed inputs', async () => {
    const { lockService, runService, marketCandleSyncService, service } =
      createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'market_candle_sync:manual',
      ownerId: 'sync-owner',
      expiresAt: new Date('2026-07-11T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'sync-run',
      startedAt,
    });
    marketCandleSyncService.syncAssets.mockResolvedValueOnce({
      mode: 'incremental',
      dryRun: false,
      requestedAssets: 1,
      processedAssets: 1,
      skippedAssets: [],
      assets: [],
      totalFeeds: 3,
      completedFeeds: 3,
      failedFeeds: 0,
      startedAt: new Date('2026-07-11T00:00:00.000Z'),
      finishedAt: new Date('2026-07-11T00:00:05.000Z'),
    });
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({ jobName: OpsJobName.market_candle_sync }),
    });

    const response = await service.runMarketCandleSyncJob({
      trigger: OpsJobTrigger.test,
      assetTypes: ['crypto'],
      targets: ['5m', '1d'],
      mode: 'incremental',
      from: '2026-06-01T00:00:00.000Z',
      resume: true,
      continueOnError: true,
      maxAssets: 5,
    });
    expect(response.success).toBe(true);
    expect(marketCandleSyncService.syncAssets).toHaveBeenCalledWith(
      expect.objectContaining({
        assetTypes: ['crypto'],
        targets: ['5m', '1d'],
        mode: 'incremental',
        from: new Date('2026-06-01T00:00:00.000Z'),
        resume: true,
        continueOnError: true,
        maxAssets: 5,
        dryRun: false,
      }),
    );
    expect(runService.recordSucceeded).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        resultJson: expect.objectContaining({
          totalFeeds: 3,
          failedFeeds: 0,
          startedAt: '2026-07-11T00:00:00.000Z',
        }),
      }),
    );
    expect(lockService.releaseLock).toHaveBeenCalledWith({
      lockKey: 'market_candle_sync:manual',
      ownerId: 'sync-owner',
    });
  });

  it('records a failed sync run when any feed failed', async () => {
    const { lockService, runService, marketCandleSyncService, service } =
      createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'market_candle_sync:manual',
      ownerId: 'sync-owner',
      expiresAt: new Date('2026-07-11T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'sync-run',
      startedAt,
    });
    marketCandleSyncService.syncAssets.mockResolvedValueOnce({
      mode: 'incremental',
      dryRun: false,
      requestedAssets: 1,
      processedAssets: 1,
      skippedAssets: [],
      assets: [],
      totalFeeds: 3,
      completedFeeds: 2,
      failedFeeds: 1,
      startedAt: new Date(),
      finishedAt: new Date(),
    });
    runService.recordFailed.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.market_candle_sync,
        status: OpsJobRunStatus.failed,
      }),
    });

    const response = await service.runMarketCandleSyncJob({});
    expect(response.success).toBe(false);
    if (!response.success) {
      expect(response.error.code).toBe('MARKET_CANDLE_SYNC_FAILED');
    }
    expect(runService.recordFailed).toHaveBeenCalled();
    expect(lockService.releaseLock).toHaveBeenCalled();
  });

  it('plans a market candle sync dry run without executing the real sync', async () => {
    const { lockService, runService, marketCandleSyncService, service } =
      createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'market_candle_sync:manual',
      ownerId: 'dry-owner',
      expiresAt: new Date('2026-07-11T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'dry-run',
      startedAt,
    });
    marketCandleSyncService.syncAssets.mockResolvedValueOnce({
      mode: 'incremental',
      dryRun: true,
      requestedAssets: 2,
      processedAssets: 2,
      skippedAssets: [],
      assets: [],
      totalFeeds: 6,
      completedFeeds: 0,
      failedFeeds: 0,
      startedAt: new Date(),
      finishedAt: new Date(),
    });
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({ jobName: OpsJobName.market_candle_sync }),
    });

    await service.runMarketCandleSyncJob({ dryRun: true });
    // Exactly one call, and it is the dryRun planning call.
    expect(marketCandleSyncService.syncAssets).toHaveBeenCalledTimes(1);
    expect(marketCandleSyncService.syncAssets).toHaveBeenCalledWith(
      expect.objectContaining({ dryRun: true }),
    );
    expect(runService.recordSucceeded).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        resultJson: expect.objectContaining({ dryRun: true }),
      }),
    );
  });

  it('rejects invalid market candle sync inputs before touching the lock', async () => {
    const { lockService, marketCandleSyncService, service } = createService();
    await expect(
      service.runMarketCandleSyncJob({ targets: ['1m'] }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        error: expect.objectContaining({
          code: 'MARKET_CANDLE_SYNC_INVALID_INPUT',
        }),
      }),
    });
    await expect(
      service.runMarketCandleSyncJob({ mode: 'bogus' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        error: expect.objectContaining({
          code: 'MARKET_CANDLE_SYNC_INVALID_INPUT',
        }),
      }),
    });
    await expect(
      service.runMarketCandleSyncJob({ from: 'not-a-date' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        error: expect.objectContaining({
          code: 'MARKET_CANDLE_SYNC_INVALID_INPUT',
        }),
      }),
    });
    expect(lockService.acquireLock).not.toHaveBeenCalled();
    expect(marketCandleSyncService.syncAssets).not.toHaveBeenCalled();
  });

  it('runs provider Binance ingestion through the locked provider service', async () => {
    const { binancePriceIngestionService, lockService, runService, service } =
      createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'provider_binance_ingest:prices',
      ownerId: 'owner-binance',
      expiresAt: new Date('2026-06-08T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'run-binance',
      startedAt,
    });
    binancePriceIngestionService.ingestPrices.mockResolvedValueOnce({
      success: true,
      provider: 'binance',
      dryRun: false,
      created: 2,
      skipped: 0,
      wouldCreate: 0,
      failed: 0,
    });
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.provider_binance_ingest,
      }),
    });

    const response = await service.runProviderBinanceIngestJob({
      trigger: OpsJobTrigger.test,
      requestedBy: 'scheduler',
    });

    expect(response).toMatchObject({
      success: true,
      data: {
        locked: false,
        skipped: false,
      },
    });
    expect(binancePriceIngestionService.ingestPrices).toHaveBeenCalledWith({
      isLockOwned: expect.any(Function),
      dryRun: false,
      requestedBy: 'scheduler',
      symbols: ['BTCUSDT', 'ETHUSDT'],
    });
    expect(runService.recordSucceeded).toHaveBeenCalledWith(
      {
        id: 'run-binance',
        startedAt,
      },
      expect.objectContaining({
        resultJson: expect.objectContaining({
          state: 'completed',
          created: 2,
          failed: 0,
          targetSummary: expect.objectContaining({
            targetSource: 'merged',
            binanceSymbolCount: 2,
          }),
        }),
      }),
    );
    expect(lockService.releaseLock).toHaveBeenCalledWith({
      lockKey: 'provider_binance_ingest:prices',
      ownerId: 'owner-binance',
    });
  });

  it('records provider Binance job as succeeded with no_targets when no symbols resolve', async () => {
    const {
      binancePriceIngestionService,
      lockService,
      providerTargetResolver,
      runService,
      service,
    } = createService();
    providerTargetResolver.resolveProviderTargets.mockResolvedValueOnce({
      targetSource: 'active_assets',
      activeAssetCount: 0,
      binanceSymbols: [],
      kisDomesticSymbols: [],
      kisUsSymbols: [],
      unsupportedAssets: [],
    });
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'provider_binance_ingest:prices',
      ownerId: 'owner-binance',
      expiresAt: new Date('2026-06-08T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'run-binance',
      startedAt,
    });
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.provider_binance_ingest,
      }),
    });

    const response = await service.runProviderBinanceIngestJob({
      trigger: OpsJobTrigger.test,
      targetSource: 'active_assets',
    });

    expect(response.success).toBe(true);
    expect(binancePriceIngestionService.ingestPrices).not.toHaveBeenCalled();
    expect(runService.recordSucceeded).toHaveBeenCalledWith(
      {
        id: 'run-binance',
        startedAt,
      },
      expect.objectContaining({
        resultJson: expect.objectContaining({
          state: 'no_targets',
          reason: 'NO_PROVIDER_TARGET',
          targetSummary: expect.objectContaining({
            targetSource: 'active_assets',
            binanceSymbolCount: 0,
          }),
        }),
      }),
    );
  });

  it('runs provider KIS REST current price ingestion with maxSnapshots through the locked provider service', async () => {
    const {
      kisRestCurrentPriceIngestionService,
      lockService,
      runService,
      service,
    } = createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'provider_kis_ingest:rest_current_price',
      ownerId: 'owner-kis',
      expiresAt: new Date('2026-06-08T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'run-kis',
      startedAt,
    });
    kisRestCurrentPriceIngestionService.ingestCurrentPrices.mockResolvedValueOnce(
      {
        success: true,
        provider: 'kis',
        ingestion: 'rest_current_price',
        dryRun: false,
        received: 3,
        created: 2,
        skipped: 1,
        wouldCreate: 0,
        failed: 0,
        snapshots: [],
      },
    );
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.provider_kis_ingest,
      }),
    });

    const response = await service.runProviderKisRestCurrentPriceIngestJob({
      trigger: OpsJobTrigger.test,
      requestedBy: 'scheduler',
      maxSnapshots: 10,
      now: '2026-07-20T03:00:00.000Z',
    });

    expect(response).toMatchObject({
      success: true,
      data: {
        locked: false,
        skipped: false,
      },
    });
    expect(
      kisRestCurrentPriceIngestionService.ingestCurrentPrices,
    ).toHaveBeenCalledWith({
      isLockOwned: expect.any(Function),
      dryRun: false,
      requestedBy: 'scheduler',
      domesticSymbols: [],
      usSymbols: [],
      maxSnapshots: 10,
    });
    expect(runService.recordSucceeded).toHaveBeenCalledWith(
      {
        id: 'run-kis',
        startedAt,
      },
      expect.objectContaining({
        resultJson: expect.objectContaining({
          state: 'completed',
          created: 2,
          failed: 0,
          targetSummary: expect.objectContaining({
            kisDomesticSymbolCount: 1,
            kisUsSymbolCount: 1,
          }),
        }),
      }),
    );
    expect(lockService.releaseLock).toHaveBeenCalledWith({
      lockKey: 'provider_kis_ingest:rest_current_price',
      ownerId: 'owner-kis',
    });
  });

  it('runs provider KIS WebSocket trade ingestion by default through the locked provider service', async () => {
    const {
      kisRestCurrentPriceIngestionService,
      kisWebSocketClient,
      lockService,
      runService,
      service,
    } = createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'provider_kis_ingest:websocket_trade',
      ownerId: 'owner-kis-ws',
      expiresAt: new Date('2026-06-08T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'run-kis-ws',
      startedAt,
    });
    kisWebSocketClient.runTradePriceIngestion.mockResolvedValueOnce({
      success: true,
      provider: 'kis',
      dryRun: false,
      durationMs: 30000,
      subscriptions: {
        requested: 2,
        sent: 2,
        skipped: [],
      },
      receivedFrames: 5,
      acknowledged: 2,
      created: 2,
      skipped: 1,
      wouldCreate: 0,
      failed: 0,
      snapshots: [],
    });
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.provider_kis_ingest,
      }),
    });

    const response = await service.runProviderKisIngestJob({
      trigger: OpsJobTrigger.test,
      requestedBy: 'scheduler',
      maxSnapshots: 10,
      now: '2026-07-20T03:00:00.000Z',
    });

    expect(response).toMatchObject({
      success: true,
      data: {
        locked: false,
        skipped: false,
      },
    });
    expect(
      kisRestCurrentPriceIngestionService.ingestCurrentPrices,
    ).not.toHaveBeenCalled();
    expect(kisWebSocketClient.runTradePriceIngestion).toHaveBeenCalledWith({
      dryRun: false,
      requestedBy: 'scheduler',
      domesticSymbols: [],
      usSymbols: [],
      maxSnapshots: 10,
      isLockOwned: expect.any(Function),
    });
    expect(runService.recordSucceeded).toHaveBeenCalledWith(
      {
        id: 'run-kis-ws',
        startedAt,
      },
      expect.objectContaining({
        resultJson: expect.objectContaining({
          state: 'completed',
          ingestionMode: 'websocket_trade',
          subscriptions: expect.objectContaining({
            sent: 2,
          }),
          receivedFrames: 5,
          created: 2,
          failed: 0,
          targetSummary: expect.objectContaining({
            kisDomesticSymbolCount: 1,
            kisUsSymbolCount: 1,
          }),
        }),
      }),
    );
    expect(lockService.releaseLock).toHaveBeenCalledWith({
      lockKey: 'provider_kis_ingest:websocket_trade',
      ownerId: 'owner-kis-ws',
    });
  });

  it('keeps provider KIS REST current price available through explicit ingestion mode', async () => {
    const {
      kisRestCurrentPriceIngestionService,
      kisWebSocketClient,
      lockService,
      runService,
      service,
    } = createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'provider_kis_ingest:rest_current_price',
      ownerId: 'owner-kis-rest',
      expiresAt: new Date('2026-06-08T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'run-kis-rest',
      startedAt,
    });
    kisRestCurrentPriceIngestionService.ingestCurrentPrices.mockResolvedValueOnce(
      {
        success: true,
        provider: 'kis',
        ingestion: 'rest_current_price',
        dryRun: false,
        received: 1,
        created: 1,
        skipped: 0,
        wouldCreate: 0,
        failed: 0,
        snapshots: [],
      },
    );
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.provider_kis_ingest,
      }),
    });

    await service.runProviderKisIngestJob({
      trigger: OpsJobTrigger.test,
      requestedBy: 'scheduler',
      kisPriceIngestionMode: 'rest_current_price',
      now: '2026-07-20T14:00:00.000Z',
    });

    expect(kisWebSocketClient.runTradePriceIngestion).not.toHaveBeenCalled();
    expect(
      kisRestCurrentPriceIngestionService.ingestCurrentPrices,
    ).toHaveBeenCalledWith({
      isLockOwned: expect.any(Function),
      dryRun: false,
      requestedBy: 'scheduler',
      domesticSymbols: [],
      usSymbols: ['AAPL'],
      maxSnapshots: undefined,
    });
  });

  it('records both closed stock markets as expected no-data without calling KIS', async () => {
    const {
      kisRestCurrentPriceIngestionService,
      lockService,
      runService,
      service,
    } = createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'provider_kis_ingest:rest_current_price',
      ownerId: 'owner-kis-closed',
      expiresAt: new Date('2026-07-19T12:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'run-kis-closed',
      startedAt,
    });
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({ jobName: OpsJobName.provider_kis_ingest }),
    });

    await service.runProviderKisRestCurrentPriceIngestJob({
      trigger: OpsJobTrigger.test,
      now: '2026-07-19T12:00:00.000Z',
    });

    expect(
      kisRestCurrentPriceIngestionService.ingestCurrentPrices,
    ).not.toHaveBeenCalled();
    expect(runService.recordSucceeded).toHaveBeenCalledWith(
      { id: 'run-kis-closed', startedAt },
      expect.objectContaining({
        resultJson: expect.objectContaining({
          state: 'no_data',
          reason: 'MARKET_CLOSED_EXPECTED_NO_DATA',
        }),
      }),
    );
  });

  it('records provider KIS WebSocket failures with provider error details', async () => {
    const { kisWebSocketClient, lockService, runService, service } =
      createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'provider_kis_ingest:websocket_trade',
      ownerId: 'owner-kis-ws',
      expiresAt: new Date('2026-06-08T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'run-kis-ws',
      startedAt,
    });
    kisWebSocketClient.runTradePriceIngestion.mockResolvedValueOnce({
      success: false,
      provider: 'kis',
      dryRun: false,
      durationMs: 30000,
      subscriptions: {
        requested: 0,
        sent: 0,
        skipped: [],
      },
      receivedFrames: 0,
      acknowledged: 0,
      created: 0,
      skipped: 0,
      wouldCreate: 0,
      failed: 1,
      snapshots: [],
      errorCode: 'KIS_WS_BASE_URL_MISSING',
      errorMessage: 'KIS_WS_BASE_URL is required for KIS WebSocket ingestion.',
    });
    runService.recordFailed.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.provider_kis_ingest,
        status: OpsJobRunStatus.failed,
      }),
    });

    const response = await service.runProviderKisWebSocketTradeIngestJob({
      trigger: OpsJobTrigger.test,
      requestedBy: 'scheduler',
      now: '2026-07-20T03:00:00.000Z',
    });

    expect(response).toMatchObject({
      success: false,
      error: {
        code: 'PROVIDER_KIS_INGEST_FAILED',
      },
    });
    expect(runService.recordFailed).toHaveBeenCalledWith(
      {
        id: 'run-kis-ws',
        startedAt,
      },
      expect.objectContaining({
        errorCode: 'PROVIDER_KIS_INGEST_FAILED',
        errorMessage: 'Provider KIS WebSocket trade ingestion failed.',
        resultJson: expect.objectContaining({
          state: 'failed',
          ingestionMode: 'websocket_trade',
          errorCode: 'KIS_WS_BASE_URL_MISSING',
          failed: 1,
        }),
      }),
    );
  });

  it('records provider KIS failures as failed ops job runs', async () => {
    const {
      kisRestCurrentPriceIngestionService,
      lockService,
      runService,
      service,
    } = createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'provider_kis_ingest:rest_current_price',
      ownerId: 'owner-kis',
      expiresAt: new Date('2026-06-08T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'run-kis',
      startedAt,
    });
    kisRestCurrentPriceIngestionService.ingestCurrentPrices.mockResolvedValueOnce(
      {
        success: false,
        provider: 'kis',
        ingestion: 'rest_current_price',
        dryRun: false,
        received: 0,
        created: 0,
        skipped: 0,
        wouldCreate: 0,
        failed: 1,
        snapshots: [],
        errorCode: 'PROVIDER_DISABLED',
        errorMessage: 'KIS provider is disabled.',
      },
    );
    runService.recordFailed.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.provider_kis_ingest,
        status: OpsJobRunStatus.failed,
      }),
    });

    const response = await service.runProviderKisRestCurrentPriceIngestJob({
      trigger: OpsJobTrigger.test,
      now: '2026-07-20T03:00:00.000Z',
    });

    expect(response).toMatchObject({
      success: false,
      error: {
        code: 'PROVIDER_KIS_INGEST_FAILED',
      },
      data: {
        run: {
          status: OpsJobRunStatus.failed,
        },
      },
    });
    expect(runService.recordFailed).toHaveBeenCalledWith(
      {
        id: 'run-kis',
        startedAt,
      },
      expect.objectContaining({
        errorCode: 'PROVIDER_KIS_INGEST_FAILED',
        errorMessage: 'Provider KIS REST current price ingestion failed.',
        resultJson: expect.objectContaining({
          state: 'failed',
          failed: 1,
        }),
      }),
    );
    expect(lockService.releaseLock).toHaveBeenCalledWith({
      lockKey: 'provider_kis_ingest:rest_current_price',
      ownerId: 'owner-kis',
    });
  });

  it('keeps reward_marker as skipped/NOT_IMPLEMENTED instead of fake success', async () => {
    const { dailyPortfolioSnapshotJobService, runService, service } =
      createService();
    runService.recordSkipped.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.reward_marker,
        status: OpsJobRunStatus.skipped,
        resultJson: {
          reason: 'NOT_IMPLEMENTED',
        },
      }),
    });

    const response = await service.runRewardMarkerJob({
      trigger: OpsJobTrigger.test,
      dryRun: true,
    });

    expect(response).toMatchObject({
      success: true,
      data: {
        skipped: true,
        run: {
          status: OpsJobRunStatus.skipped,
          resultJson: {
            reason: 'NOT_IMPLEMENTED',
          },
        },
      },
    });
    expect(runService.recordSkipped).toHaveBeenCalledWith(
      expect.objectContaining({
        jobName: OpsJobName.reward_marker,
        dryRun: true,
        resultJson: expect.objectContaining({
          reason: 'NOT_IMPLEMENTED',
        }),
      }),
    );
    expect(runService.createRunning).not.toHaveBeenCalled();
    expect(dailyPortfolioSnapshotJobService.run).not.toHaveBeenCalled();
  });

  it('runs daily snapshot through the existing batch service and releases lock', async () => {
    const {
      dailyPortfolioSnapshotJobService,
      lockService,
      runService,
      service,
    } = createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'daily_portfolio_snapshot:season-1:2026-06-08',
      ownerId: 'owner-1',
      expiresAt: new Date('2026-06-08T00:10:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'run-1',
      startedAt,
    });
    dailyPortfolioSnapshotJobService.run.mockResolvedValueOnce({
      success: true,
      data: {
        run: {
          id: 'batch-run-1',
          status: 'succeeded',
          dryRun: true,
          resultPayloadJson: {
            sourceSummary: {
              providerApiUsed: true,
            },
          },
        },
        deduplicated: false,
        skipped: false,
      },
    });
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun(),
    });

    const response = await service.runDailyPortfolioSnapshotJob({
      trigger: OpsJobTrigger.test,
      seasonId: 'season-1',
      snapshotDate: '2026-06-08',
      dryRun: true,
      lockTtlSeconds: 600,
    });

    expect(response).toMatchObject({
      success: true,
      data: {
        locked: false,
        skipped: false,
      },
    });
    expect(dailyPortfolioSnapshotJobService.run).toHaveBeenCalledWith({
      isLockOwned: expect.any(Function),
      seasonId: 'season-1',
      snapshotDate: '2026-06-08',
      dryRun: true,
      requestedBy: undefined,
    });
    expect(runService.recordSucceeded).toHaveBeenCalledWith(
      {
        id: 'run-1',
        startedAt,
      },
      {
        resultJson: expect.objectContaining({
          batchRunId: 'batch-run-1',
          resultPayloadJson: {
            sourceSummary: {
              providerApiUsed: true,
            },
          },
        }),
      },
    );
    expect(lockService.releaseLock).toHaveBeenCalledWith({
      lockKey: 'daily_portfolio_snapshot:season-1:2026-06-08',
      ownerId: 'owner-1',
    });
  });

  it('records locked run when daily snapshot lock is active', async () => {
    const {
      dailyPortfolioSnapshotJobService,
      lockService,
      runService,
      service,
    } = createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: false,
      lockKey: 'daily_portfolio_snapshot:season-1:2026-06-08',
      ownerId: null,
      activeOwnerId: 'owner-active',
      expiresAt: new Date('2026-06-08T00:10:00.000Z'),
    });
    runService.recordLocked.mockResolvedValueOnce({
      serialized: serializedRun({
        status: OpsJobRunStatus.locked,
      }),
    });

    const response = await service.runDailyPortfolioSnapshotJob({
      trigger: OpsJobTrigger.test,
      seasonId: 'season-1',
      snapshotDate: '2026-06-08',
      dryRun: true,
    });

    expect(response).toMatchObject({
      success: true,
      data: {
        locked: true,
        skipped: true,
      },
    });
    expect(dailyPortfolioSnapshotJobService.run).not.toHaveBeenCalled();
    expect(runService.recordLocked).toHaveBeenCalledWith(
      expect.objectContaining({
        resultJson: expect.objectContaining({
          reason: 'LOCKED',
          activeOwnerId: 'owner-active',
        }),
      }),
    );
  });

  it('runs current ranking refresh with explicit scheduled equity snapshot flag', async () => {
    const { lockService, rankingRefreshService, runService, service } =
      createService();
    lockService.acquireLock.mockResolvedValueOnce({
      acquired: true,
      lockKey: 'season_ranking_generation:current',
      ownerId: 'owner-ranking',
      expiresAt: new Date('2026-06-08T00:11:00.000Z'),
    });
    runService.createRunning.mockResolvedValueOnce({
      id: 'run-ranking',
      startedAt,
    });
    rankingRefreshService.refreshCurrentRankingsForActiveSeasons.mockResolvedValueOnce(
      {
        seasonsProcessed: 1,
      },
    );
    runService.recordSucceeded.mockResolvedValueOnce({
      serialized: serializedRun({
        jobName: OpsJobName.season_ranking_generation,
      }),
    });

    await service.runSeasonRankingGenerationJob({
      trigger: OpsJobTrigger.scheduler,
      now: '2026-06-08T00:05:00.000Z',
      createEquitySnapshots: true,
    });

    expect(
      rankingRefreshService.refreshCurrentRankingsForActiveSeasons,
    ).toHaveBeenCalledWith(new Date('2026-06-08T00:05:00.000Z'), {
      isLockOwned: expect.any(Function),
      createEquitySnapshots: true,
    });
    expect(lockService.releaseLock).toHaveBeenCalledWith({
      lockKey: 'season_ranking_generation:current',
      ownerId: 'owner-ranking',
    });
  });

  it('settles each ended season under the Korea date of its end instant', async () => {
    const f = createService();
    f.lockService.acquireLock.mockResolvedValue({
      acquired: true,
      lockKey: 'season_settlement:ended',
      ownerId: 'owner',
    });
    f.runService.createRunning.mockResolvedValue({ id: 'run-1', startedAt });
    f.runService.recordSucceeded.mockResolvedValue({
      serialized: serializedRun({ jobName: OpsJobName.season_settlement }),
    });
    f.prisma.season.findMany.mockResolvedValue([
      // KST 2026-10-14 01:00 — the UTC date would still be 2026-10-13.
      { id: 'season-a', endAt: new Date('2026-10-13T16:00:00.000Z') },
      // KST 2026-10-13 23:59:59 — the last second of that Korea date.
      { id: 'season-b', endAt: new Date('2026-10-13T14:59:59.000Z') },
    ]);
    f.seasonSettlementJobService.run.mockResolvedValue({
      data: { run: { id: 'batch-1', status: 'succeeded' } },
    });

    const result = await f.service.runSeasonSettlementJob({
      now: '2026-10-14T00:00:00.000Z',
    });

    expect(result.success).toBe(true);
    expect(f.seasonSettlementJobService.run).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        seasonId: 'season-a',
        settlementDate: '2026-10-14',
        idempotencyKey:
          'season-settlement:season-a:2026-10-14:2026-10-14T00:00:00.000Z',
      }),
    );
    expect(f.seasonSettlementJobService.run).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        seasonId: 'season-b',
        settlementDate: '2026-10-13',
      }),
    );
  });

  describe('lease ownership', () => {
    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(new Date('2026-09-23T12:00:00.000Z'));
    });
    afterEach(() => jest.useRealTimers());

    it.each(['false', 'reject'] as const)(
      'stops limit-order work after renewal %s and records lock loss',
      async (failure) => {
        const f = createService();
        f.lockService.acquireLock.mockResolvedValue({
          acquired: true,
          lockKey: 'limit_order_matching:current',
          ownerId: 'old-owner',
          expiresAt: new Date(Date.now() + 1000),
        });
        f.runService.createRunning.mockResolvedValue({
          id: 'run-1',
          startedAt: new Date(),
        });
        f.runService.recordFailed.mockResolvedValue({
          serialized: serializedRun({ status: OpsJobRunStatus.failed }),
        });
        f.lockService.extendLock.mockImplementation(() =>
          failure === 'false'
            ? Promise.resolve(false)
            : Promise.reject(new Error('synthetic renewal DB failure')),
        );
        let started!: () => void;
        let resume!: () => void;
        const entered = new Promise<void>((resolve) => {
          started = resolve;
        });
        const barrier = new Promise<void>((resolve) => {
          resume = resolve;
        });
        const units: string[] = [];
        f.limitOrderMatchingService.matchDueLimitOrders.mockImplementation(
          async ({ isLockOwned }: { isLockOwned: () => boolean }) => {
            units.push('first');
            started();
            await barrier;
            if (isLockOwned()) units.push('second');
            return { candidatesScanned: units.length };
          },
        );
        const pending = f.service.runLimitOrderMatchingJob({
          lockTtlSeconds: 1,
        });
        await entered;
        await jest.advanceTimersByTimeAsync(350);
        resume();
        const result = await pending;
        expect(result).toMatchObject({
          success: false,
          error: { code: 'OPS_JOB_LOCK_LOST' },
        });
        expect(units).toEqual(['first']);
        expect(f.runService.recordSucceeded).not.toHaveBeenCalled();
        expect(f.runService.recordFailed).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ errorCode: 'OPS_JOB_LOCK_LOST' }),
        );
        expect(f.lockService.releaseLock).toHaveBeenCalledWith({
          lockKey: 'limit_order_matching:current',
          ownerId: 'old-owner',
        });
        expect(jest.getTimerCount()).toBe(0);
      },
    );

    it('does not start the second FX provider after a short lease expires', async () => {
      const f = createService();
      f.lockService.acquireLock.mockResolvedValue({
        acquired: true,
        lockKey: 'provider_fx_ingest:usd_krw',
        ownerId: 'old-owner',
        expiresAt: new Date(Date.now() + 1000),
      });
      f.runService.createRunning.mockResolvedValue({
        id: 'run-1',
        startedAt: new Date(),
      });
      f.runService.recordFailed.mockResolvedValue({
        serialized: serializedRun({ status: OpsJobRunStatus.failed }),
      });
      f.koreaEximExchangeIngestionService.ingestUsdKrw.mockImplementation(
        async () => {
          await jest.advanceTimersByTimeAsync(1100);
          return { success: true, created: 1, skipped: 0, wouldCreate: 0 };
        },
      );
      expect(
        await f.service.runProviderFxIngestJob({ lockTtlSeconds: 1 }),
      ).toMatchObject({
        success: false,
        error: { code: 'OPS_JOB_LOCK_LOST' },
      });
      expect(
        f.exchangeRateIngestionService.ingestUsdKrw,
      ).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    });

    it('does not report success when a renewal fails during run finalization', async () => {
      const f = createService();
      f.lockService.acquireLock.mockResolvedValue({
        acquired: true,
        lockKey: 'limit_order_matching:current',
        ownerId: 'old-owner',
        expiresAt: new Date(Date.now() + 1000),
      });
      f.runService.createRunning.mockResolvedValue({
        id: 'run-1',
        startedAt: new Date(),
      });
      f.runService.recordFailed.mockResolvedValue({
        serialized: serializedRun({ status: OpsJobRunStatus.failed }),
      });
      f.limitOrderMatchingService.matchDueLimitOrders.mockResolvedValue({
        candidatesScanned: 1,
      });
      let finishSuccess!: () => void;
      let enteredSuccess!: () => void;
      const successStarted = new Promise<void>((resolve) => {
        enteredSuccess = resolve;
      });
      const successBarrier = new Promise<void>((resolve) => {
        finishSuccess = resolve;
      });
      f.runService.recordSucceeded.mockImplementation(async () => {
        enteredSuccess();
        await successBarrier;
        return { serialized: serializedRun() };
      });
      let finishRenewal!: (extended: boolean) => void;
      let enteredRenewal!: () => void;
      const renewalStarted = new Promise<void>((resolve) => {
        enteredRenewal = resolve;
      });
      const renewalBarrier = new Promise<boolean>((resolve) => {
        finishRenewal = resolve;
      });
      f.lockService.extendLock.mockImplementation(() => {
        enteredRenewal();
        return renewalBarrier;
      });

      const pending = f.service.runLimitOrderMatchingJob({ lockTtlSeconds: 1 });
      await successStarted;
      await jest.advanceTimersByTimeAsync(350);
      await renewalStarted;
      finishSuccess();
      await Promise.resolve();
      finishRenewal(false);
      expect(await pending).toMatchObject({
        success: false,
        error: { code: 'OPS_JOB_LOCK_LOST' },
      });
      expect(f.runService.recordFailed).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ errorCode: 'OPS_JOB_LOCK_LOST' }),
      );
      expect(jest.getTimerCount()).toBe(0);
    });

    it('finishes an in-flight settlement then refuses the next season', async () => {
      const f = createService();
      f.lockService.acquireLock.mockResolvedValue({
        acquired: true,
        lockKey: 'season_settlement:ended',
        ownerId: 'old-owner',
        expiresAt: new Date(Date.now() + 1000),
      });
      f.runService.createRunning.mockResolvedValue({
        id: 'run-1',
        startedAt: new Date(),
      });
      f.runService.recordFailed.mockResolvedValue({
        serialized: serializedRun({ status: OpsJobRunStatus.failed }),
      });
      f.lockService.extendLock.mockResolvedValue(false);
      f.prisma.season.findMany.mockResolvedValue([
        { id: 'season-a', endAt: new Date('2026-09-22T00:00:00Z') },
        { id: 'season-b', endAt: new Date('2026-09-22T01:00:00Z') },
      ]);
      let started!: () => void;
      let resume!: () => void;
      const entered = new Promise<void>((resolve) => {
        started = resolve;
      });
      const barrier = new Promise<void>((resolve) => {
        resume = resolve;
      });
      f.seasonSettlementJobService.run.mockImplementation(async () => {
        started();
        await barrier;
        return { data: { run: { id: 'batch-a', status: 'succeeded' } } };
      });
      const pending = f.service.runSeasonSettlementJob({ lockTtlSeconds: 1 });
      await entered;
      await jest.advanceTimersByTimeAsync(350);
      resume();
      const result = await pending;
      expect(result).toMatchObject({
        success: false,
        error: { code: 'OPS_JOB_LOCK_LOST' },
      });
      expect(f.seasonSettlementJobService.run).toHaveBeenCalledTimes(1);
      expect(f.seasonSettlementJobService.run).toHaveBeenCalledWith(
        expect.objectContaining({ seasonId: 'season-a' }),
      );
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});
