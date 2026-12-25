import { publicSeasonWhere } from '../seasons/season-availability.policy';
import {
  HttpException,
  HttpStatus,
  Injectable,
  Optional,
} from '@nestjs/common';
import {
  OpsJobName,
  OpsJobRun,
  OpsJobTrigger,
  ParticipantStatus,
  SeasonStatus,
  TradingAccountMode,
  TradingAccountStatus,
} from '../generated/prisma/client';
import { DailyPortfolioSnapshotJobService } from '../batch/daily-portfolio-snapshot-job.service';
import { GeneralDailySnapshotJobService } from '../batch/general-daily-snapshot-job.service';
import { GENERAL_DAILY_SNAPSHOT_JOB_NAME } from '../batch/general-daily-snapshot-job.types';
import { DAILY_PORTFOLIO_SNAPSHOT_JOB_NAME } from '../batch/daily-portfolio-snapshot-job.types';
import { randomUUID } from 'node:crypto';
import { SeasonLifecycleTransitionJobService } from '../batch/season-lifecycle-transition-job.service';
import { SeasonSettlementJobService } from '../batch/season-settlement-job.service';
import { SEASON_SETTLEMENT_JOB_NAME } from '../batch/season-settlement-job.types';
import { BinancePriceIngestionService } from '../providers/binance/binance-price.ingestion.service';
import { projectOpsFailure } from './ops-failure';
import { ExchangeRateIngestionService } from '../providers/exchange-rate/exchange-rate.ingestion.service';
import { KisRestCurrentPriceIngestionService } from '../providers/kis/kis-rest-current-price.ingestion.service';
import { KisWebSocketClient } from '../providers/kis/kis-websocket.client';
import { tiingoFxEnabled } from '../providers/usd-krw-provider.config';
import { KoreaEximExchangeIngestionService } from '../providers/korea-exim/korea-exim-exchange.ingestion.service';
import {
  ProviderTargetResolverService,
  type ProviderTargetSource,
  type ProviderTargets,
} from '../providers/provider-target-resolver.service';
import { RankingRefreshService } from '../ranking/ranking-refresh.service';
import { formatKstRankingDate } from '../ranking/ranking-date.policy';
import { PrismaService } from '../prisma/prisma.service';
import {
  getOpsSchedulerConfig,
  getSchedulerBusinessDate,
  type KisPriceIngestionMode,
} from './ops-config';
import { OpsJobLockService } from './ops-job-lock.service';
import { KrxCentralCandleService } from '../assets/krx-central-candle.service';
import { KrxCheckpointCompactionService } from '../assets/krx-checkpoint-compaction.service';
import type { KrxCentralPhase } from '../assets/krx-candle-collection.policy';
import { OpsJobRunService, SerializedOpsJobRun } from './ops-job-run.service';
import { MarketCandleRetentionService } from '../assets/market-candle-retention.service';
import { readMarketCandleRetentionConfig } from '../assets/market-candle-retention.config';
import { MarketCandleSyncService } from '../assets/market-candle-sync.service';
import { createApiError } from '../common/api-error';
import {
  FUTURES_CANDLE_SYNC_LOCK_KEY,
  LongCandleSyncInputError,
  MARKET_CANDLE_LONG_SYNC_LOCK_KEY,
  MarketCandleLongSyncService,
  type LongCandleKrxOptions,
  type LongCandleSyncInput,
  type LongCandleSyncSummary,
} from '../assets/market-candle-long-sync.service';
import {
  MARKET_CANDLE_SYNC_FEEDS,
  MarketCandleSyncInputError,
  type MarketCandleFeed,
  type MarketCandleSyncSummary,
} from '../assets/market-candle-sync.types';
import { AssetType, MarketCandleSyncMode } from '../generated/prisma/client';
import {
  MarketCandleReconciliationService,
  type MarketCandleReconciliationInput,
  type ReconciliationMarket,
} from '../assets/market-candle-reconciliation.service';
import { resolveStockMarketSessionState } from '../orders/market-calendar.policy';
import { LimitOrderMatchingService } from '../orders/limit-order-matching.service';
import { classifyFailureCause } from '../common/safe-failure-cause';

export type LimitOrderMatchingOpsJobInput = OpsJobRunnerInput & {
  now?: string | null;
  batchSize?: number;
};

export type OpsJobRunnerResponse =
  | {
      success: true;
      data: {
        run: SerializedOpsJobRun;
        locked: boolean;
        skipped: boolean;
      };
    }
  | {
      success: false;
      error: {
        code: string;
        message: string;
      };
      data: {
        run: SerializedOpsJobRun;
      };
    };

export type OpsJobRunnerInput = {
  trigger?: OpsJobTrigger;
  requestedBy?: string | null;
  dryRun?: boolean;
  idempotencyKey?: string | null;
  metadataJson?: unknown;
  lockTtlSeconds?: number;
  maxAttempts?: number;
  maxSnapshots?: number;
  targetSource?: ProviderTargetSource;
  kisPriceIngestionMode?: KisPriceIngestionMode;
  now?: string | null;
};

export type DailySnapshotOpsJobInput = OpsJobRunnerInput & {
  seasonId?: string | null;
  snapshotDate?: string | null;
  snapshotTimezone?: string;
};

export type TimedOpsJobInput = OpsJobRunnerInput & {
  now?: string | null;
  createEquitySnapshots?: boolean;
};

export type MarketCandleRetentionOpsJobInput = OpsJobRunnerInput & {
  now?: string | null;
  retentionDays?: number;
  batchSize?: number;
};

export type MarketCandleSyncOpsJobInput = OpsJobRunnerInput & {
  now?: string | null;
  assetIds?: string[];
  assetTypes?: string[];
  targets?: string[];
  mode?: string;
  from?: string | null;
  to?: string | null;
  resume?: boolean;
  continueOnError?: boolean;
  maxAssets?: number;
};

export type KrxCentralCandleOpsJobInput = OpsJobRunnerInput & {
  phase: KrxCentralPhase;
  now?: string;
};

/** Lock of the central KRX candle phases; the regular sync keeps its own. */
export const KRX_CENTRAL_CANDLE_LOCK_KEY = 'market_candle_sync:krx_central';
export const KRX_CHECKPOINT_COMPACTION_LOCK_KEY =
  'market_candle_sync:krx_compaction';
export const MARKET_CANDLE_SYNC_LOCK_KEY = 'market_candle_sync:manual';

export type MarketCandleLongSyncOpsJobInput = OpsJobRunnerInput & {
  now?: string | null;
  mode?: string;
  /** Subset of spot, krx, us (default spot and krx). */
  markets?: string[];
  assetIds?: string[];
  days?: number;
  sessions?: number;
  krx?: LongCandleKrxOptions;
};

export type FuturesCandleSyncOpsJobInput = OpsJobRunnerInput & {
  now?: string | null;
  mode?: string;
  instrumentIds?: string[];
  includeInactiveFutures?: boolean;
  days?: number;
};

export type MarketCandleReconciliationOpsJobInput = OpsJobRunnerInput & {
  now?: string | null;
  assetIds?: string[];
  assetTypes?: string[];
  market?: string;
  from?: string | null;
  to?: string | null;
  targets?: string[];
  maxAssets?: number;
  maxPages?: number;
  continueOnError?: boolean;
};

type ParsedMarketCandleSyncInput = {
  assetIds?: string[];
  assetTypes?: AssetType[];
  targets?: MarketCandleFeed[];
  mode?: MarketCandleSyncMode;
  from?: Date;
  to?: Date;
  resume?: boolean;
  continueOnError?: boolean;
  maxAssets?: number;
  now?: Date;
};

@Injectable()
export class OpsJobRunnerService {
  constructor(
    private readonly dailyPortfolioSnapshotJobService: DailyPortfolioSnapshotJobService,
    private readonly seasonLifecycleTransitionJobService: SeasonLifecycleTransitionJobService,
    private readonly seasonSettlementJobService: SeasonSettlementJobService,
    private readonly rankingRefreshService: RankingRefreshService,
    private readonly exchangeRateIngestionService: ExchangeRateIngestionService,
    private readonly koreaEximExchangeIngestionService: KoreaEximExchangeIngestionService,
    private readonly binancePriceIngestionService: BinancePriceIngestionService,
    private readonly kisRestCurrentPriceIngestionService: KisRestCurrentPriceIngestionService,
    private readonly kisWebSocketClient: KisWebSocketClient,
    private readonly providerTargetResolver: ProviderTargetResolverService,
    private readonly marketCandleRetentionService: MarketCandleRetentionService,
    private readonly marketCandleSyncService: MarketCandleSyncService,
    private readonly prisma: PrismaService,
    private readonly lockService: OpsJobLockService,
    private readonly runService: OpsJobRunService,
    private readonly generalDailySnapshotJobService: GeneralDailySnapshotJobService,
    @Optional()
    private readonly marketCandleReconciliationService?: MarketCandleReconciliationService,
    @Optional()
    private readonly limitOrderMatchingService?: LimitOrderMatchingService,
    @Optional()
    private readonly marketCandleLongSyncService?: MarketCandleLongSyncService,
    @Optional()
    private readonly krxCentralCandleService?: KrxCentralCandleService,
    @Optional()
    private readonly krxCheckpointCompactionService?: KrxCheckpointCompactionService,
  ) {}

  /** Daily KRX checkpoint compaction (design v2.1 §4.4) under its own lock. */
  async runKrxCheckpointCompactionJob(
    input: OpsJobRunnerInput,
  ): Promise<OpsJobRunnerResponse> {
    const service = this.krxCheckpointCompactionService;
    if (!service || !this.krxCentralCandleService?.isEnabled()) {
      return this.recordNotImplemented(
        OpsJobName.market_candle_sync,
        input,
        'KRX checkpoint compaction runs only with central KRX collection.',
      );
    }
    const now = this.parseOptionalDate(input.now) ?? new Date();
    const dryRunResult =
      input.dryRun === true
        ? await service.run({ now, dryRun: true })
        : undefined;
    return this.runLockedOpsJob(
      OpsJobName.market_candle_sync,
      { ...input, metadataJson: { krxCompaction: true } },
      KRX_CHECKPOINT_COMPACTION_LOCK_KEY,
      (context) => service.run({ now, signal: context.signal }),
      { renewLock: true, dryRunResult },
    );
  }

  /**
   * One central KRX candle phase (design v2.1 §3, stage 3b) under its own
   * Ops lock and run record. Recorded under `market_candle_sync` (no new job
   * enum value) with the KRX_CENTRAL lock key; the regular interval sync
   * only looks at runs of its own lock key, so its cadence is unchanged.
   * Per-asset shortfalls are outcomes in the result (G4-I evidence and
   * alerts), not job failures.
   */
  async runKrxCentralCandleJob(
    input: KrxCentralCandleOpsJobInput,
  ): Promise<OpsJobRunnerResponse> {
    const service = this.krxCentralCandleService;
    if (!service?.isEnabled()) {
      return this.recordNotImplemented(
        OpsJobName.market_candle_sync,
        input,
        'Central KRX candle collection is disabled.',
      );
    }
    const now = this.parseOptionalDate(input.now) ?? new Date();
    return this.runLockedOpsJob(
      OpsJobName.market_candle_sync,
      {
        ...input,
        metadataJson: {
          krxCentralPhase: input.phase,
          scheduledAt: now.toISOString(),
        },
      },
      KRX_CENTRAL_CANDLE_LOCK_KEY,
      (context) =>
        input.phase === 'intraday'
          ? service.runIntradayTick({ now, signal: context.signal })
          : input.phase === 'repair'
            ? service.runRepair({ now, signal: context.signal })
            : service.runDaily({ now, signal: context.signal }),
      { renewLock: true },
    );
  }

  /**
   * One limit-order matching cycle (paths A/B) under the shared OpsJobLock, so
   * only one instance matches at a time. The scheduler pre-gates dispatch on
   * whether any fillable order exists, so this writes an audit row only when
   * there is real work — never on idle ticks.
   */
  runLimitOrderMatchingJob(input: LimitOrderMatchingOpsJobInput = {}) {
    const service = this.limitOrderMatchingService;
    if (!service) {
      throw new Error('Limit-order matching service is unavailable.');
    }
    const now = this.parseOptionalDate(input.now) ?? new Date();
    return this.runLockedOpsJob(
      OpsJobName.limit_order_matching,
      input,
      'limit_order_matching:current',
      async (context) => {
        try {
          return await service.matchDueLimitOrders({
            now,
            batchSize: input.batchSize,
            isLockOwned: context.isLockOwned,
          });
        } catch (error) {
          // Query/evidence failures still fail the cycle. Project only safe
          // cause metadata before the generic runner persists a failure.
          throw new HttpException(
            {
              success: false,
              error: {
                code: 'OPS_JOB_FAILED',
                message: 'Limit-order matching failed.',
              },
              data: {
                resultPayloadJson: {
                  phase: 'cycle',
                  cause: classifyFailureCause(error),
                },
              },
            },
            500,
          );
        }
      },
      { renewLock: true },
    );
  }

  runProviderFxIngestJob(input: OpsJobRunnerInput = {}) {
    return this.runLockedOpsJob(
      OpsJobName.provider_fx_ingest,
      input,
      'provider_fx_ingest:usd_krw',
      async (context) => {
        // With Tiingo FX (its own collector) this job only keeps the daily
        // backup notice stored: usually no request at all.
        const tiingoFx = tiingoFxEnabled();
        const koreaExim = tiingoFx
          ? await this.koreaEximExchangeIngestionService.ensureDailyNotice()
          : await this.koreaEximExchangeIngestionService.ingestUsdKrw({
              dryRun: false,
              requestedBy: input.requestedBy ?? undefined,
            });
        if (!context.isLockOwned()) {
          throw new Error('Ops job lock ownership was lost.');
        }
        if (tiingoFx) {
          const { created, skipped, wouldCreate } = koreaExim;
          const result = {
            state: koreaExim.success ? 'completed' : 'failed',
            providers: [koreaExim],
            created,
            skipped,
            wouldCreate,
          };
          if (!koreaExim.success)
            this.throwProviderJobFailed(
              'PROVIDER_FX_INGEST_FAILED',
              'Provider FX ingestion failed.',
              result,
            );
          return result;
        }
        const exchangeRate =
          await this.exchangeRateIngestionService.ingestUsdKrw({
            dryRun: false,
            requestedBy: input.requestedBy ?? undefined,
          });

        const result = {
          state:
            koreaExim.success || exchangeRate.success ? 'completed' : 'failed',
          providers: [koreaExim, exchangeRate],
          created: koreaExim.created + exchangeRate.created,
          skipped: koreaExim.skipped + exchangeRate.skipped,
          wouldCreate: koreaExim.wouldCreate + exchangeRate.wouldCreate,
        };

        if (result.state === 'failed') {
          this.throwProviderJobFailed(
            'PROVIDER_FX_INGEST_FAILED',
            'Provider FX ingestion failed.',
            result,
          );
        }

        return result;
      },
    );
  }

  runProviderBinanceIngestJob(input: OpsJobRunnerInput = {}) {
    return this.runLockedOpsJob(
      OpsJobName.provider_binance_ingest,
      input,
      'provider_binance_ingest:prices',
      async (context) => {
        const targets =
          await this.providerTargetResolver.resolveProviderTargets({
            targetSource: input.targetSource,
          });
        if (targets.binanceSymbols.length === 0) {
          return {
            state: 'no_targets',
            provider: 'binance',
            targetSummary: this.buildTargetSummary(targets),
            created: 0,
            skipped: 0,
            wouldCreate: 0,
            failed: 0,
            reason: 'NO_PROVIDER_TARGET',
          };
        }

        const result = await this.binancePriceIngestionService.ingestPrices({
          dryRun: false,
          requestedBy: input.requestedBy ?? undefined,
          symbols: targets.binanceSymbols,
          isLockOwned: context.isLockOwned,
        });

        const response = {
          state: result.success ? 'completed' : 'failed',
          provider: result,
          targetSummary: this.buildTargetSummary(targets),
          created: result.created,
          skipped: result.skipped,
          wouldCreate: result.wouldCreate,
          failed: result.failed,
        };

        if (response.state === 'failed') {
          this.throwProviderJobFailed(
            'PROVIDER_BINANCE_INGEST_FAILED',
            'Provider Binance ingestion failed.',
            response,
          );
        }

        return response;
      },
      { renewLock: true },
    );
  }

  runProviderKisIngestJob(input: OpsJobRunnerInput = {}) {
    const mode =
      input.kisPriceIngestionMode ??
      getOpsSchedulerConfig().providerKisPriceIngestionMode;

    return mode === 'rest_current_price'
      ? this.runProviderKisRestCurrentPriceIngestJob(input)
      : this.runProviderKisWebSocketTradeIngestJob(input);
  }

  runProviderKisRestCurrentPriceIngestJob(input: OpsJobRunnerInput = {}) {
    return this.runLockedOpsJob(
      OpsJobName.provider_kis_ingest,
      input,
      'provider_kis_ingest:rest_current_price',
      async (context) => {
        const targets =
          await this.providerTargetResolver.resolveProviderTargets({
            targetSource: input.targetSource,
          });
        const marketPlan = this.buildKisMarketCollectionPlan(
          targets,
          this.parseOptionalDate(input.now) ?? new Date(),
        );
        if (
          marketPlan.targets.kisDomesticSymbols.length === 0 &&
          marketPlan.targets.kisUsSymbols.length === 0
        ) {
          const noConfiguredTargets =
            targets.kisDomesticSymbols.length === 0 &&
            targets.kisUsSymbols.length === 0;
          return {
            state: noConfiguredTargets
              ? 'no_targets'
              : marketPlan.calendarUnavailable
                ? 'degraded'
                : 'no_data',
            provider: 'kis',
            targetSummary: this.buildTargetSummary(targets),
            created: 0,
            skipped: 0,
            wouldCreate: 0,
            failed: 0,
            reason: noConfiguredTargets
              ? 'NO_PROVIDER_TARGET'
              : marketPlan.calendarUnavailable
                ? 'MARKET_CALENDAR_COVERAGE_MISSING'
                : 'MARKET_CLOSED_EXPECTED_NO_DATA',
          };
        }

        const result =
          await this.kisRestCurrentPriceIngestionService.ingestCurrentPrices({
            dryRun: false,
            requestedBy: input.requestedBy ?? undefined,
            domesticSymbols: [],
            usSymbols: marketPlan.targets.kisUsSymbols,
            maxSnapshots: input.maxSnapshots,
            isLockOwned: context.isLockOwned,
          });

        const response = {
          state: result.success ? 'completed' : 'failed',
          provider: result,
          targetSummary: this.buildTargetSummary(targets),
          created: result.created,
          skipped: result.skipped,
          wouldCreate: result.wouldCreate,
          failed: result.failed,
        };

        if (response.state === 'failed') {
          this.throwProviderJobFailed(
            'PROVIDER_KIS_INGEST_FAILED',
            'Provider KIS REST current price ingestion failed.',
            response,
          );
        }

        return response;
      },
      { renewLock: true },
    );
  }

  runProviderKisWebSocketTradeIngestJob(input: OpsJobRunnerInput = {}) {
    return this.runLockedOpsJob(
      OpsJobName.provider_kis_ingest,
      input,
      'provider_kis_ingest:websocket_trade',
      async (context) => {
        const targets =
          await this.providerTargetResolver.resolveProviderTargets({
            targetSource: input.targetSource,
          });
        const marketPlan = this.buildKisMarketCollectionPlan(
          targets,
          this.parseOptionalDate(input.now) ?? new Date(),
        );
        if (
          marketPlan.targets.kisDomesticSymbols.length === 0 &&
          marketPlan.targets.kisUsSymbols.length === 0
        ) {
          const noConfiguredTargets =
            targets.kisDomesticSymbols.length === 0 &&
            targets.kisUsSymbols.length === 0;
          return {
            state: noConfiguredTargets
              ? 'no_targets'
              : marketPlan.calendarUnavailable
                ? 'degraded'
                : 'no_data',
            provider: 'kis',
            ingestionMode: 'websocket_trade',
            targetSummary: this.buildTargetSummary(targets),
            created: 0,
            skipped: 0,
            wouldCreate: 0,
            failed: 0,
            reason: noConfiguredTargets
              ? 'NO_PROVIDER_TARGET'
              : marketPlan.calendarUnavailable
                ? 'MARKET_CALENDAR_COVERAGE_MISSING'
                : 'MARKET_CLOSED_EXPECTED_NO_DATA',
          };
        }

        const result = await this.kisWebSocketClient.runTradePriceIngestion({
          dryRun: false,
          requestedBy: input.requestedBy ?? undefined,
          domesticSymbols: [],
          usSymbols: marketPlan.targets.kisUsSymbols,
          maxSnapshots: input.maxSnapshots,
          isLockOwned: context.isLockOwned,
        });

        const response = {
          state: result.success
            ? result.receivedFrames === 0
              ? 'no_data'
              : 'completed'
            : 'failed',
          provider: result,
          ingestionMode: 'websocket_trade',
          targetSummary: this.buildTargetSummary(targets),
          subscriptions: result.subscriptions,
          receivedFrames: result.receivedFrames,
          acknowledged: result.acknowledged,
          created: result.created,
          skipped: result.skipped,
          wouldCreate: result.wouldCreate,
          failed: result.failed,
          reason:
            result.success && result.receivedFrames === 0
              ? 'NO_WEBSOCKET_FRAMES_RECEIVED'
              : undefined,
          errorCode: result.errorCode,
          errorMessage: result.errorMessage,
        };

        if (response.state === 'failed') {
          this.throwProviderJobFailed(
            'PROVIDER_KIS_INGEST_FAILED',
            'Provider KIS WebSocket trade ingestion failed.',
            response,
          );
        }

        return response;
      },
      { renewLock: true },
    );
  }

  runSeasonRankingGenerationJob(input: TimedOpsJobInput = {}) {
    const now = this.parseOptionalDate(input.now) ?? new Date();

    return this.runLockedOpsJob(
      OpsJobName.season_ranking_generation,
      input,
      'season_ranking_generation:current',
      async (context) =>
        this.rankingRefreshService.refreshCurrentRankingsForActiveSeasons(now, {
          createEquitySnapshots: input.createEquitySnapshots === true,
          isLockOwned: context.isLockOwned,
        }),
      { renewLock: true },
    );
  }

  runSeasonLifecycleTransitionJob(input: TimedOpsJobInput = {}) {
    const now = this.parseOptionalDate(input.now) ?? new Date();

    return this.runLockedOpsJob(
      OpsJobName.season_lifecycle_transition,
      input,
      'season_lifecycle_transition:current',
      async (context) =>
        this.seasonLifecycleTransitionJobService.run({
          isLockOwned: context.isLockOwned,
          now: now.toISOString(),
          dryRun: input.dryRun === true,
          requestedBy: input.requestedBy ?? undefined,
          idempotencyKey:
            input.idempotencyKey ??
            `season-lifecycle-transition:${now.toISOString()}`,
        }),
      { renewLock: true },
    );
  }

  runSeasonSettlementJob(input: TimedOpsJobInput = {}) {
    const now = this.parseOptionalDate(input.now) ?? new Date();

    return this.runLockedOpsJob(
      OpsJobName.season_settlement,
      input,
      'season_settlement:ended',
      async (context) => {
        const seasons = await this.prisma.season.findMany({
          where: {
            ...publicSeasonWhere(),
            status: SeasonStatus.ended,
          },
          orderBy: [{ endAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            endAt: true,
          },
        });
        const settled: Array<{
          seasonId: string;
          settlementDate: string;
          batchRunId: string;
          batchStatus: string;
        }> = [];

        for (const season of seasons) {
          if (!context.isLockOwned()) {
            throw new Error('Ops job lock ownership was lost.');
          }
          // Final ranking date = Korea date of the (unchanged, UTC) end instant.
          const settlementDate = formatKstRankingDate(season.endAt);
          const batchResponse = await this.seasonSettlementJobService.run({
            seasonId: season.id,
            settlementDate,
            dryRun: input.dryRun === true,
            requestedBy: input.requestedBy ?? undefined,
            idempotencyKey: `${SEASON_SETTLEMENT_JOB_NAME}:${season.id}:${settlementDate}:${now.toISOString()}`,
          });
          settled.push({
            seasonId: season.id,
            settlementDate,
            batchRunId: batchResponse.data.run.id,
            batchStatus: batchResponse.data.run.status,
          });
        }

        return {
          seasonsProcessed: seasons.length,
          settled,
        };
      },
      { renewLock: true },
    );
  }

  runRewardMarkerJob(input: OpsJobRunnerInput = {}) {
    return this.recordNotImplemented(
      OpsJobName.reward_marker,
      input,
      'Scheduler-driven reward marker automation is not implemented in this gate.',
    );
  }

  runMarketCandleRetentionJob(input: MarketCandleRetentionOpsJobInput = {}) {
    const now = this.parseOptionalDate(input.now) ?? new Date();
    const config = readMarketCandleRetentionConfig();
    const validated = readMarketCandleRetentionConfig({
      MARKET_CANDLE_5M_RETENTION_DAYS: String(
        input.retentionDays ?? config.retentionDays,
      ),
      MARKET_CANDLE_RETENTION_BATCH_SIZE: String(
        input.batchSize ?? config.batchSize,
      ),
    });
    const retentionDays = validated.retentionDays;
    const batchSize = validated.batchSize;
    const cutoff = new Date(
      now.getTime() - retentionDays * 24 * 60 * 60 * 1000,
    );
    return this.runLockedOpsJob(
      OpsJobName.market_candle_retention,
      input,
      'market_candle_retention:5m',
      async (context) => {
        const result = await this.marketCandleRetentionService.run({
          now,
          retentionDays,
          batchSize,
          isLockOwned: context.isLockOwned,
        });
        const prune = (value: {
          cutoff: Date;
          retentionDays: number;
          deletedCount: number;
          batchCount: number;
        }) => ({
          cutoff: value.cutoff.toISOString(),
          retentionDays: value.retentionDays,
          deletedCount: value.deletedCount,
          batchCount: value.batchCount,
        });
        return {
          cutoff: result.cutoff.toISOString(),
          retentionDays: result.retentionDays,
          deletedCount: result.deletedCount,
          batchCount: result.batchCount,
          // Long-range 4h history: separate 180-day cutoff.
          fourHour: prune(result.fourHour),
          futuresFourHour: result.futuresFourHour
            ? prune(result.futuresFourHour)
            : null,
          startedAt: result.startedAt.toISOString(),
          finishedAt: result.finishedAt.toISOString(),
        };
      },
      {
        renewLock: true,
        dryRunResult: {
          cutoff: cutoff.toISOString(),
          retentionDays,
          deletedCount: 0,
          batchCount: 0,
          dryRun: true,
        },
      },
    );
  }

  /**
   * Manual/operator execution path for checkpointed candle sync
   * (initial/incremental/repair of the persisted 5m/1d/1w feeds). No
   * scheduler triggers this job in this phase. The job-level Ops DB lock
   * serializes whole runs; per-asset/feed mutual exclusion is enforced
   * inside MarketCandleSyncService with Redis backfill locks.
   */
  async runMarketCandleSyncJob(
    input: MarketCandleSyncOpsJobInput = {},
  ): Promise<OpsJobRunnerResponse> {
    let syncInput: ParsedMarketCandleSyncInput = {};
    let dryRunResult: Record<string, unknown> | undefined;
    try {
      syncInput = this.parseMarketCandleSyncInput(input);
      // runLockedOpsJob short-circuits dryRun before the handler, so the plan
      // (no provider calls, no candle/checkpoint writes) is computed here.
      if (input.dryRun === true) {
        dryRunResult = this.serializeMarketCandleSyncSummary(
          await this.marketCandleSyncService.syncAssets({
            ...syncInput,
            dryRun: true,
          }),
        );
      }
    } catch (error) {
      if (error instanceof MarketCandleSyncInputError) {
        throw new HttpException(
          {
            success: false,
            error: {
              code: 'MARKET_CANDLE_SYNC_INVALID_INPUT',
              message: error.message,
            },
          },
          HttpStatus.BAD_REQUEST,
        );
      }
      throw error;
    }

    return this.runLockedOpsJob(
      OpsJobName.market_candle_sync,
      input,
      MARKET_CANDLE_SYNC_LOCK_KEY,
      async (context) => {
        const summary = await this.marketCandleSyncService.syncAssets({
          ...syncInput,
          dryRun: false,
          signal: context.signal,
        });
        const serialized = this.serializeMarketCandleSyncSummary(summary);
        if (summary.failedFeeds > 0) {
          this.throwProviderJobFailed(
            'MARKET_CANDLE_SYNC_FAILED',
            'Market candle sync finished with failed feeds.',
            serialized,
          );
        }
        return serialized;
      },
      { renewLock: true, dryRunResult },
    );
  }

  /**
   * Long-range COMPLETED 4h upkeep for Spot (Binance native 4h) and KRX
   * (KOSCOM 10-minute history verified against the dated daily bar). The
   * scheduler runs mode=incremental; the operator backfill command shares the
   * same job lock so the two never overlap. Held KRX sessions (unverifiable
   * dates) and planned stops are outcomes recorded in the result, not
   * failures; a series lock not acquired or lost, a provider/storage failure
   * or a canceled run fails it (`runFailed`), even after a partial write.
   */
  async runMarketCandleLongSyncJob(
    input: MarketCandleLongSyncOpsJobInput = {},
  ): Promise<OpsJobRunnerResponse> {
    const service = this.requireLongCandleSync();
    let parsed: {
      markets: ('spot' | 'krx' | 'us')[];
      sync: LongCandleSyncInput;
    };
    let dryRunResult: Record<string, LongCandleSyncSummary> | undefined;
    try {
      parsed = this.parseLongSyncInput(input);
      if (input.dryRun === true) {
        dryRunResult = await this.runLongSyncMarkets(service, parsed.markets, {
          ...parsed.sync,
          dryRun: true,
        });
      }
    } catch (error) {
      throw this.longSyncInputError(error);
    }
    return this.runLockedOpsJob(
      OpsJobName.market_candle_long_sync,
      input,
      MARKET_CANDLE_LONG_SYNC_LOCK_KEY,
      async (context) => {
        const results = await this.runLongSyncMarkets(service, parsed.markets, {
          ...parsed.sync,
          dryRun: false,
          signal: context.signal,
        });
        const failed = Object.values(results).some(
          (summary) => summary.runFailed,
        );
        if (failed) {
          this.throwProviderJobFailed(
            'MARKET_CANDLE_LONG_SYNC_FAILED',
            'Long-range 4h candle sync finished with failed series.',
            results,
          );
        }
        return results;
      },
      { renewLock: true, dryRunResult },
    );
  }

  /**
   * Binance USDⓈ-M contract 4h upkeep per FuturesInstrument, including the
   * open (provisional) bucket. Writes only futures_market_candles; Futures
   * Last/Mark collection and every futures price source stay untouched.
   */
  async runFuturesCandleSyncJob(
    input: FuturesCandleSyncOpsJobInput = {},
  ): Promise<OpsJobRunnerResponse> {
    const service = this.requireLongCandleSync();
    let sync: LongCandleSyncInput;
    let dryRunResult: LongCandleSyncSummary | undefined;
    try {
      sync = {
        mode: this.parseLongSyncMode(input.mode),
        now: this.parseOptionalDate(input.now) ?? new Date(),
        instrumentIds: input.instrumentIds,
        includeInactiveFutures: input.includeInactiveFutures === true,
        days: input.days,
      };
      if (input.dryRun === true) {
        dryRunResult = await service.syncFutures({ ...sync, dryRun: true });
      }
    } catch (error) {
      throw this.longSyncInputError(error);
    }
    return this.runLockedOpsJob(
      OpsJobName.futures_candle_sync,
      input,
      FUTURES_CANDLE_SYNC_LOCK_KEY,
      async (context) => {
        const summary = await service.syncFutures({
          ...sync,
          dryRun: false,
          signal: context.signal,
        });
        if (summary.runFailed) {
          this.throwProviderJobFailed(
            'FUTURES_CANDLE_SYNC_FAILED',
            'Futures 4h candle sync finished with failed instruments.',
            summary,
          );
        }
        return summary;
      },
      { renewLock: true, dryRunResult },
    );
  }

  private async runLongSyncMarkets(
    service: MarketCandleLongSyncService,
    markets: readonly ('spot' | 'krx' | 'us')[],
    sync: LongCandleSyncInput,
  ): Promise<Record<string, LongCandleSyncSummary>> {
    const results: Record<string, LongCandleSyncSummary> = {};
    for (const market of markets) {
      results[market] =
        market === 'spot'
          ? await service.syncSpot(sync)
          : market === 'krx'
            ? await service.syncKrx(sync)
            : await service.syncUs(sync);
    }
    return results;
  }

  private parseLongSyncInput(input: MarketCandleLongSyncOpsJobInput): {
    markets: ('spot' | 'krx' | 'us')[];
    sync: LongCandleSyncInput;
  } {
    const markets = [...new Set(input.markets ?? ['spot', 'krx'])];
    if (
      markets.length === 0 ||
      markets.some(
        (market) => market !== 'spot' && market !== 'krx' && market !== 'us',
      )
    ) {
      // @diagnosticSurface internal: Operator/scheduler input validation; mapped below to MARKET_CANDLE_LONG_SYNC_INVALID_INPUT.
      throw new LongCandleSyncInputError(
        'markets must be a subset of spot, krx, us.',
      );
    }
    return {
      markets: markets as ('spot' | 'krx' | 'us')[],
      sync: {
        mode: this.parseLongSyncMode(input.mode),
        now: this.parseOptionalDate(input.now) ?? new Date(),
        assetIds: input.assetIds,
        days: input.days,
        sessions: input.sessions,
        krx: input.krx,
      },
    };
  }

  private parseLongSyncMode(value: string | undefined) {
    const mode = value ?? 'incremental';
    if (mode !== 'incremental' && mode !== 'backfill') {
      // @diagnosticSurface internal: Operator/scheduler input validation; mapped below to MARKET_CANDLE_LONG_SYNC_INVALID_INPUT.
      throw new LongCandleSyncInputError(
        'mode must be incremental or backfill.',
      );
    }
    return mode;
  }

  private longSyncInputError(error: unknown): unknown {
    if (error instanceof LongCandleSyncInputError) {
      return createApiError(
        'MARKET_CANDLE_LONG_SYNC_INVALID_INPUT',
        error.message,
        HttpStatus.BAD_REQUEST,
      );
    }
    return error;
  }

  private requireLongCandleSync(): MarketCandleLongSyncService {
    if (!this.marketCandleLongSyncService) {
      // @diagnosticSurface internal: Only reachable when the Ops module is built without AssetsModule; callers record the fixed job failure.
      throw new Error('Long-range candle sync service is unavailable.');
    }
    return this.marketCandleLongSyncService;
  }

  async runMarketCandleReconciliationJob(
    input: MarketCandleReconciliationOpsJobInput = {},
  ): Promise<OpsJobRunnerResponse> {
    if (!this.marketCandleReconciliationService) {
      throw new Error('Market candle reconciliation service is unavailable.');
    }
    const parsed = this.parseMarketCandleReconciliationInput(input);
    const market = parsed.market ?? 'ALL';
    const jobInput: OpsJobRunnerInput = {
      ...input,
      metadataJson:
        input.metadataJson ?? ({ reconciliationMarket: market } as const),
    };
    const dryRunResult =
      input.dryRun === true
        ? serializeJson(
            await this.marketCandleReconciliationService.reconcile({
              ...parsed,
              dryRun: true,
            }),
          )
        : undefined;
    return this.runLockedOpsJob(
      OpsJobName.market_candle_reconciliation,
      jobInput,
      `market_candle_reconciliation:${market.toLowerCase()}`,
      async (context) => {
        const summary = await this.marketCandleReconciliationService?.reconcile(
          {
            ...parsed,
            dryRun: false,
            isLockOwned: context.isLockOwned,
            signal: context.signal,
          },
        );
        if (!summary) throw new Error('Reconciliation service disappeared.');
        const serialized = serializeJson(summary);
        if (summary.failedAssets > 0) {
          this.throwProviderJobFailed(
            'MARKET_CANDLE_RECONCILIATION_FAILED',
            'Market candle reconciliation finished with failed assets.',
            serialized,
          );
        }
        return serialized;
      },
      { renewLock: true, dryRunResult },
    );
  }

  private parseMarketCandleReconciliationInput(
    input: MarketCandleReconciliationOpsJobInput,
  ): MarketCandleReconciliationInput {
    const market = input.market?.trim().toUpperCase();
    if (
      market &&
      !(['KRX', 'US', 'CRYPTO', 'ALL'] as const).includes(
        market as ReconciliationMarket,
      )
    ) {
      throw new HttpException(
        {
          success: false,
          error: {
            code: 'MARKET_CANDLE_RECONCILIATION_INVALID_INPUT',
            message: 'market must be KRX, US, CRYPTO, or ALL.',
          },
        },
        HttpStatus.BAD_REQUEST,
      );
    }
    const parseDate = (value: string | null | undefined, name: string) => {
      if (!value?.trim()) return undefined;
      const parsed = new Date(value);
      if (Number.isNaN(parsed.getTime())) {
        throw new HttpException(
          {
            success: false,
            error: {
              code: 'MARKET_CANDLE_RECONCILIATION_INVALID_INPUT',
              message: `${name} must be an ISO-8601 datetime.`,
            },
          },
          HttpStatus.BAD_REQUEST,
        );
      }
      return parsed;
    };
    const targets = input.targets?.map((target) => {
      if (!(MARKET_CANDLE_SYNC_FEEDS as readonly string[]).includes(target)) {
        throw new HttpException(
          {
            success: false,
            error: {
              code: 'MARKET_CANDLE_RECONCILIATION_INVALID_INPUT',
              message: `targets entries must be one of ${MARKET_CANDLE_SYNC_FEEDS.join(', ')}.`,
            },
          },
          HttpStatus.BAD_REQUEST,
        );
      }
      return target as MarketCandleFeed;
    });
    if (targets?.length === 0) {
      throw reconciliationInputError('targets must not be empty.');
    }
    const assetTypes = input.assetTypes?.map((assetType) => {
      if (!Object.values(AssetType).includes(assetType as AssetType)) {
        throw new HttpException(
          {
            success: false,
            error: {
              code: 'MARKET_CANDLE_RECONCILIATION_INVALID_INPUT',
              message: `assetTypes entries must be one of ${Object.values(AssetType).join(', ')}.`,
            },
          },
          HttpStatus.BAD_REQUEST,
        );
      }
      return assetType as AssetType;
    });
    const assetIds = input.assetIds?.map((assetId, index) => {
      const value = typeof assetId === 'string' ? assetId.trim() : '';
      if (!value) {
        throw reconciliationInputError(
          `assetIds[${index}] must be a non-empty string.`,
        );
      }
      return value;
    });
    const from = parseDate(input.from, 'from');
    const to = parseDate(input.to, 'to');
    if ((from && !to) || (!from && to) || (from && to && from >= to)) {
      throw reconciliationInputError(
        'from and to must be supplied together with from earlier than to.',
      );
    }
    const maxAssets = positiveInteger(input.maxAssets, 'maxAssets');
    const maxPages = positiveInteger(input.maxPages, 'maxPages');
    return {
      assetIds,
      assetTypes,
      market: (market as ReconciliationMarket | undefined) ?? undefined,
      from,
      to,
      targets,
      maxAssets,
      maxPages,
      continueOnError: input.continueOnError,
      now: parseDate(input.now, 'now'),
    };
  }

  private parseMarketCandleSyncInput(
    input: MarketCandleSyncOpsJobInput,
  ): ParsedMarketCandleSyncInput {
    const assetIds = input.assetIds?.map((assetId, index) => {
      const trimmed = typeof assetId === 'string' ? assetId.trim() : '';
      if (trimmed === '') {
        throw new MarketCandleSyncInputError(
          `assetIds[${index}] must be a non-empty string.`,
        );
      }
      return trimmed;
    });
    const assetTypes = input.assetTypes?.map((assetType) => {
      if (!Object.values(AssetType).includes(assetType as AssetType)) {
        throw new MarketCandleSyncInputError(
          `assetTypes entries must be one of ${Object.values(AssetType).join(', ')}.`,
        );
      }
      return assetType as AssetType;
    });
    const mode =
      input.mode === undefined
        ? undefined
        : Object.values(MarketCandleSyncMode).includes(
              input.mode as MarketCandleSyncMode,
            )
          ? (input.mode as MarketCandleSyncMode)
          : (() => {
              throw new MarketCandleSyncInputError(
                'mode must be initial, incremental, or repair.',
              );
            })();
    const parseDate = (value: string | null | undefined, name: string) => {
      const text = this.optionalString(value);
      if (!text) return undefined;
      const date = new Date(text);
      if (Number.isNaN(date.getTime())) {
        throw new MarketCandleSyncInputError(
          `${name} must be an ISO-8601 datetime.`,
        );
      }
      return date;
    };
    const targets = input.targets?.map((target) => {
      if (!(MARKET_CANDLE_SYNC_FEEDS as readonly string[]).includes(target)) {
        throw new MarketCandleSyncInputError(
          `targets entries must be one of ${MARKET_CANDLE_SYNC_FEEDS.join(', ')}.`,
        );
      }
      return target as MarketCandleFeed;
    });
    return {
      assetIds,
      assetTypes,
      targets,
      mode,
      from: parseDate(input.from, 'from'),
      to: parseDate(input.to, 'to'),
      resume: input.resume,
      continueOnError: input.continueOnError,
      maxAssets: input.maxAssets,
      now: parseDate(input.now, 'now'),
    };
  }

  private serializeMarketCandleSyncSummary(summary: MarketCandleSyncSummary) {
    // Dates serialize to ISO strings; the summary contains only counters,
    // codes, ids, and dates — never credentials or raw provider payloads.
    return JSON.parse(JSON.stringify(summary)) as Record<string, unknown>;
  }

  async runScheduledDailySnapshotJobs(
    input: DailySnapshotOpsJobInput,
  ): Promise<OpsJobRunnerResponse[]> {
    const timezone = getOpsSchedulerConfig().timezone;
    // Use dispatch time, not the tick time before potentially slow ingestion.
    const now = new Date();
    const snapshotDate = getSchedulerBusinessDate(now, timezone);
    const snapshotDateValue = new Date(`${snapshotDate}T00:00:00.000Z`);
    const scheduledInput = {
      ...input,
      snapshotDate,
      snapshotTimezone: timezone,
    };
    // General history must not depend on the existence of a season.
    const results: OpsJobRunnerResponse[] = [];
    // Relation absence is evaluated by the DB; return at most one ID, never
    // load all accounts/participants just to discover that today is complete.
    const missingGeneral = await this.prisma.tradingAccount.findFirst({
      where: {
        mode: { in: [TradingAccountMode.general, TradingAccountMode.beginner] },
        status: {
          in: [TradingAccountStatus.active, TradingAccountStatus.suspended],
        },
        dailyPortfolioSnapshots: { none: { snapshotDate: snapshotDateValue } },
      },
      select: { id: true },
    });
    if (missingGeneral) {
      results.push(
        await this.runGeneralDailySnapshotJob({
          ...scheduledInput,
          idempotencyKey: `${GENERAL_DAILY_SNAPSHOT_JOB_NAME}:${snapshotDate}:${randomUUID()}`,
        }),
      );
    }
    const seasonId = this.optionalString(input.seasonId);
    const seasons = await this.prisma.season.findMany({
      where: {
        ...publicSeasonWhere(),
        ...(seasonId ? { id: seasonId } : {}),
        status: SeasonStatus.active,
        startAt: { lte: now },
        endAt: { gt: now },
      },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    for (const season of seasons) {
      const missingParticipant = await this.prisma.seasonParticipant.findFirst({
        where: {
          seasonId: season.id,
          participantStatus: ParticipantStatus.active,
          tradingAccount: {
            dailyPortfolioSnapshots: {
              none: { snapshotDate: snapshotDateValue },
            },
          },
        },
        select: { id: true },
      });
      if (!missingParticipant) continue;
      results.push(
        await this.runDailyPortfolioSnapshotJob({
          ...scheduledInput,
          seasonId: season.id,
          idempotencyKey: `${DAILY_PORTFOLIO_SNAPSHOT_JOB_NAME}:${season.id}:${snapshotDate}:${randomUUID()}`,
        }),
      );
    }
    return results;
  }

  runGeneralDailySnapshotJob(input: DailySnapshotOpsJobInput) {
    const snapshotDate = this.optionalString(input.snapshotDate);
    return this.runLockedOpsJob(
      OpsJobName.daily_portfolio_snapshot,
      input,
      `daily_portfolio_snapshot:general:${snapshotDate ?? 'missing-date'}`,
      async (context) => {
        const response = await this.generalDailySnapshotJobService.run({
          isLockOwned: context.isLockOwned,
          snapshotDate: snapshotDate ?? undefined,
          snapshotTimezone: input.snapshotTimezone,
          requestedBy: input.requestedBy ?? undefined,
          idempotencyKey: input.idempotencyKey ?? undefined,
          dryRun: false,
        });
        this.assertDailySnapshotBatchComplete(
          response.data.run.resultPayloadJson,
        );
        return response.data;
      },
      { renewLock: true },
    );
  }

  private assertDailySnapshotBatchComplete(result: unknown) {
    if (!result || typeof result !== 'object') return;
    const summary =
      'accounts' in result
        ? result.accounts
        : 'participants' in result
          ? result.participants
          : null;
    if (
      summary &&
      typeof summary === 'object' &&
      'failed' in summary &&
      typeof summary.failed === 'number' &&
      summary.failed > 0
    ) {
      throw new HttpException(
        {
          success: false,
          error: {
            code: 'DAILY_SNAPSHOT_PARTIAL_FAILURE',
            message:
              'Some daily snapshots could not be generated; the next scheduled tick retries missing rows.',
          },
          data: { resultPayloadJson: result },
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  async runDailyPortfolioSnapshotJob(
    input: DailySnapshotOpsJobInput,
  ): Promise<OpsJobRunnerResponse> {
    const jobName = OpsJobName.daily_portfolio_snapshot;
    const trigger = input.trigger ?? OpsJobTrigger.manual_script;
    const dryRun = input.dryRun === true;
    const seasonId = this.optionalString(input.seasonId);
    const snapshotDate = this.optionalString(input.snapshotDate);

    if (!seasonId || !snapshotDate) {
      const skipped = await this.runService.recordSkipped({
        jobName,
        trigger,
        requestedBy: input.requestedBy,
        dryRun,
        idempotencyKey: input.idempotencyKey,
        maxAttempts: input.maxAttempts ?? this.defaultMaxAttempts(),
        metadataJson: input.metadataJson,
        resultJson: {
          reason: 'NOT_CONFIGURED',
          message:
            'seasonId and snapshotDate are required for daily snapshot ops job.',
        },
      });

      return this.successResponse(skipped, { skipped: true });
    }

    const lockKey = this.buildDailySnapshotLockKey(seasonId, snapshotDate);
    const acquiredAtMs = Date.now();
    const lock = await this.lockService.acquireLock({
      jobName,
      lockKey,
      ttlSeconds: input.lockTtlSeconds ?? this.defaultLockTtlSeconds(),
    });

    if (!lock.acquired) {
      const locked = await this.runService.recordLocked({
        jobName,
        trigger,
        requestedBy: input.requestedBy,
        lockKey,
        dryRun,
        idempotencyKey: input.idempotencyKey,
        maxAttempts: input.maxAttempts ?? this.defaultMaxAttempts(),
        metadataJson: input.metadataJson,
        resultJson: {
          reason: 'LOCKED',
          activeOwnerId: lock.activeOwnerId,
          expiresAt: lock.expiresAt?.toISOString() ?? null,
        },
      });

      return this.successResponse(locked, { locked: true, skipped: true });
    }

    let run: OpsJobRun;
    try {
      run = await this.runService.createRunning({
        jobName,
        trigger,
        requestedBy: input.requestedBy,
        lockKey,
        dryRun,
        idempotencyKey: input.idempotencyKey,
        maxAttempts: input.maxAttempts ?? this.defaultMaxAttempts(),
        metadataJson: input.metadataJson,
      });
    } catch (error) {
      await this.lockService.releaseLock({
        lockKey,
        ownerId: lock.ownerId,
      });
      throw error;
    }

    const lease = this.startLockLease({
      lockKey,
      ownerId: lock.ownerId,
      ttlSeconds: input.lockTtlSeconds ?? this.defaultLockTtlSeconds(),
      acquiredAtMs,
      renew: true,
    });

    try {
      if (!lease.isLockOwned())
        throw new Error('Ops job lock ownership was lost.');
      const batchResponse = await this.dailyPortfolioSnapshotJobService.run({
        isLockOwned: lease.isLockOwned,
        seasonId,
        snapshotDate,
        dryRun,
        requestedBy: input.requestedBy ?? undefined,
        ...(input.idempotencyKey
          ? { idempotencyKey: input.idempotencyKey }
          : {}),
        ...(input.snapshotTimezone
          ? { snapshotTimezone: input.snapshotTimezone }
          : {}),
      });
      this.assertDailySnapshotBatchComplete(
        batchResponse.data.run.resultPayloadJson,
      );
      if (!(await lease.settle()))
        throw new Error('Ops job lock ownership was lost.');
      const succeeded = await this.runService.recordSucceeded(run, {
        resultJson: {
          batchRunId: batchResponse.data.run.id,
          batchStatus: batchResponse.data.run.status,
          dryRun: batchResponse.data.run.dryRun,
          resultPayloadJson: batchResponse.data.run.resultPayloadJson,
          deduplicated: batchResponse.data.deduplicated,
          skipped: batchResponse.data.skipped,
        },
      });

      await lease.stop();
      if (!lease.isLockOwned())
        throw new Error('Ops job lock ownership was lost.');
      return this.successResponse(succeeded);
    } catch (error) {
      const failure = lease.isLockOwned()
        ? this.extractFailure(error)
        : this.lockLossFailure(jobName);
      const failed = await this.runService.recordFailed(run, {
        errorCode: failure.code,
        errorMessage: failure.message,
        resultJson: failure.resultJson,
      });

      return {
        success: false,
        error: {
          code: failure.code,
          message: failure.message,
        },
        data: {
          run: this.runService.serializeRun(failed),
        },
      };
    } finally {
      await lease.stop();
      await this.lockService.releaseLock({
        lockKey,
        ownerId: lock.ownerId,
      });
    }
  }

  buildDailySnapshotLockKey(seasonId: string, snapshotDate: string) {
    return `daily_portfolio_snapshot:${seasonId}:${snapshotDate}`;
  }

  private startLockLease(input: {
    lockKey: string;
    ownerId: string;
    ttlSeconds: number;
    acquiredAtMs: number;
    renew: boolean;
  }) {
    const ttlSeconds = Number.isSafeInteger(input.ttlSeconds)
      ? Math.max(1, input.ttlSeconds)
      : 1;
    const ttlMs = ttlSeconds * 1000;
    let deadlineMs = input.acquiredAtMs + ttlMs;
    let owned = true;
    let renewalPromise: Promise<void> | null = null;
    const controller = new AbortController();
    const lose = () => {
      owned = false;
      controller.abort();
    };
    const isLockOwned = () => {
      if (Date.now() >= deadlineMs) lose();
      return owned;
    };
    const timer = input.renew
      ? setInterval(
          () => {
            if (renewalPromise || !isLockOwned()) return;
            const startedAtMs = Date.now();
            renewalPromise = this.lockService
              .extendLock({
                lockKey: input.lockKey,
                ownerId: input.ownerId,
                ttlSeconds,
              })
              .then((extended) => {
                // A late response cannot revive a lease whose previous deadline
                // passed while the DB request was in flight.
                if (!extended || !isLockOwned()) lose();
                else deadlineMs = startedAtMs + ttlMs;
              })
              .catch(lose)
              .finally(() => {
                renewalPromise = null;
              });
          },
          Math.max(100, Math.floor(ttlMs / 3)),
        )
      : null;
    return {
      isLockOwned,
      signal: controller.signal,
      async settle() {
        if (renewalPromise) await renewalPromise;
        return isLockOwned();
      },
      async stop() {
        if (timer) clearInterval(timer);
        if (renewalPromise) await renewalPromise;
      },
    };
  }

  private lockLossFailure(jobName: OpsJobName) {
    return {
      code: 'OPS_JOB_LOCK_LOST',
      message: `${jobName} lock ownership was lost.`,
      resultJson: undefined,
    };
  }

  private async runLockedOpsJob(
    jobName: OpsJobName,
    input: OpsJobRunnerInput,
    lockKey: string,
    handler: (context: {
      isLockOwned: () => boolean;
      signal: AbortSignal;
    }) => Promise<unknown>,
    options: { renewLock?: boolean; dryRunResult?: unknown } = {},
  ): Promise<OpsJobRunnerResponse> {
    const trigger = input.trigger ?? OpsJobTrigger.manual_script;
    const dryRun = input.dryRun === true;
    const acquiredAtMs = Date.now();
    const lock = await this.lockService.acquireLock({
      jobName,
      lockKey,
      ttlSeconds: input.lockTtlSeconds ?? this.defaultLockTtlSeconds(),
    });

    if (!lock.acquired) {
      const locked = await this.runService.recordLocked({
        jobName,
        trigger,
        requestedBy: input.requestedBy,
        lockKey,
        dryRun,
        idempotencyKey: input.idempotencyKey,
        maxAttempts: input.maxAttempts ?? this.defaultMaxAttempts(),
        metadataJson: input.metadataJson,
        resultJson: {
          reason: 'LOCKED',
          activeOwnerId: lock.activeOwnerId,
          expiresAt: lock.expiresAt?.toISOString() ?? null,
        },
      });

      return this.successResponse(locked, { locked: true, skipped: true });
    }

    let run: OpsJobRun;
    try {
      run = await this.runService.createRunning({
        jobName,
        trigger,
        requestedBy: input.requestedBy,
        lockKey,
        dryRun,
        idempotencyKey: input.idempotencyKey,
        maxAttempts: input.maxAttempts ?? this.defaultMaxAttempts(),
        metadataJson: input.metadataJson,
      });
    } catch (error) {
      await this.lockService.releaseLock({
        lockKey,
        ownerId: lock.ownerId,
      });
      throw error;
    }

    const lease = this.startLockLease({
      lockKey,
      ownerId: lock.ownerId,
      ttlSeconds: input.lockTtlSeconds ?? this.defaultLockTtlSeconds(),
      acquiredAtMs,
      renew: options.renewLock === true,
    });

    try {
      if (!lease.isLockOwned())
        throw new Error('Ops job lock ownership was lost.');
      const resultJson = dryRun
        ? (options.dryRunResult ?? {
            dryRun: true,
            message: `${jobName} would run when dryRun is false.`,
          })
        : await handler({
            isLockOwned: lease.isLockOwned,
            signal: lease.signal,
          });
      if (!(await lease.settle()))
        throw new Error('Ops job lock ownership was lost.');
      const succeeded = await this.runService.recordSucceeded(run, {
        resultJson,
      });
      await lease.stop();
      if (!lease.isLockOwned())
        throw new Error('Ops job lock ownership was lost.');

      return this.successResponse(succeeded);
    } catch (error) {
      const failure = lease.isLockOwned()
        ? this.extractFailure(error)
        : this.lockLossFailure(jobName);
      const failed = await this.runService.recordFailed(run, {
        errorCode: failure.code,
        errorMessage: failure.message,
        resultJson: failure.resultJson,
      });

      return {
        success: false,
        error: {
          code: failure.code,
          message: failure.message,
        },
        data: {
          run: this.runService.serializeRun(failed),
        },
      };
    } finally {
      await lease.stop();
      await this.lockService.releaseLock({
        lockKey,
        ownerId: lock.ownerId,
      });
    }
  }

  private async recordNotImplemented(
    jobName: OpsJobName,
    input: OpsJobRunnerInput,
    message: string,
  ): Promise<OpsJobRunnerResponse> {
    const skipped = await this.runService.recordSkipped({
      jobName,
      trigger: input.trigger ?? OpsJobTrigger.manual_script,
      requestedBy: input.requestedBy,
      dryRun: input.dryRun === true,
      idempotencyKey: input.idempotencyKey,
      maxAttempts: input.maxAttempts ?? this.defaultMaxAttempts(),
      metadataJson: input.metadataJson,
      resultJson: {
        reason: 'NOT_IMPLEMENTED',
        message,
      },
    });

    return this.successResponse(skipped, { skipped: true });
  }

  private throwProviderJobFailed(
    code: string,
    message: string,
    resultPayloadJson: unknown,
  ): never {
    throw new HttpException(
      {
        success: false,
        error: {
          code,
          message,
        },
        data: {
          resultPayloadJson,
        },
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  private buildTargetSummary(targets: ProviderTargets) {
    return {
      targetSource: targets.targetSource,
      activeAssetCount: targets.activeAssetCount,
      binanceSymbolCount: targets.binanceSymbols.length,
      kisDomesticSymbolCount: targets.kisDomesticSymbols.length,
      kisUsSymbolCount: targets.kisUsSymbols.length,
      unsupportedAssets: targets.unsupportedAssets,
    };
  }

  private buildKisMarketCollectionPlan(
    targets: ProviderTargets,
    now: Date,
  ): {
    targets: ProviderTargets;
    calendarUnavailable: boolean;
  } {
    const krxState = resolveStockMarketSessionState(
      { assetType: 'domestic_stock' as AssetType, market: 'KRX' },
      now,
    );
    const usState = resolveStockMarketSessionState(
      { assetType: 'us_stock' as AssetType, market: 'NAS' },
      now,
    );
    const normalizeState = (
      state: ReturnType<typeof resolveStockMarketSessionState>,
    ): 'open' | 'closed' | 'calendar_unavailable' =>
      state?.state ?? 'calendar_unavailable';
    const krxDecision = normalizeState(krxState);
    const usDecision = normalizeState(usState);

    return {
      targets: {
        ...targets,
        kisDomesticSymbols:
          krxDecision === 'open' ? targets.kisDomesticSymbols : [],
        kisUsSymbols: usDecision === 'open' ? targets.kisUsSymbols : [],
      },
      calendarUnavailable:
        (targets.kisDomesticSymbols.length > 0 &&
          krxDecision === 'calendar_unavailable') ||
        (targets.kisUsSymbols.length > 0 &&
          usDecision === 'calendar_unavailable'),
    };
  }

  private successResponse(
    run: OpsJobRun,
    flags: { locked?: boolean; skipped?: boolean } = {},
  ): OpsJobRunnerResponse {
    return {
      success: true,
      data: {
        run: this.runService.serializeRun(run),
        locked: flags.locked === true,
        skipped: flags.skipped === true,
      },
    };
  }

  private extractFailure(error: unknown): {
    code: string;
    message: string;
    resultJson?: unknown;
  } {
    const projected = projectOpsFailure(error);
    if (error instanceof HttpException) {
      const response = error.getResponse();
      return {
        ...projected,
        resultJson: this.extractHttpResultPayload(response) ?? {
          failure: projected,
        },
      };
    }
    return {
      ...projected,
      code: 'OPS_JOB_FAILED',
      resultJson: { failure: projected },
    };
  }

  private extractHttpResultPayload(response: string | object): unknown {
    if (
      typeof response !== 'object' ||
      response === null ||
      !('data' in response) ||
      typeof response.data !== 'object' ||
      response.data === null ||
      !('resultPayloadJson' in response.data)
    ) {
      return undefined;
    }

    return response.data.resultPayloadJson;
  }

  private optionalString(value: string | null | undefined) {
    if (value === null || value === undefined) {
      return null;
    }

    const normalized = value.trim();
    return normalized === '' ? null : normalized;
  }

  private defaultLockTtlSeconds() {
    return getOpsSchedulerConfig().lockTtlSeconds;
  }

  private defaultMaxAttempts() {
    return getOpsSchedulerConfig().maxAttempts;
  }

  private parseOptionalDate(value: string | null | undefined) {
    const text = this.optionalString(value);
    if (!text) {
      return undefined;
    }

    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }
}

function serializeJson(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function positiveInteger(
  value: number | undefined,
  name: string,
): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw reconciliationInputError(`${name} must be a positive integer.`);
  }
  return value;
}

function reconciliationInputError(message: string): HttpException {
  return new HttpException(
    {
      success: false,
      error: {
        code: 'MARKET_CANDLE_RECONCILIATION_INVALID_INPUT',
        message,
      },
    },
    HttpStatus.BAD_REQUEST,
  );
}
