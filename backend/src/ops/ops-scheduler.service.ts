import { KOREA_EXIM_DAILY_RETRY_MS } from '../providers/korea-exim/korea-exim-exchange.ingestion.service';
import { tiingoFxEnabled } from '../providers/usd-krw-provider.config';
import { readLiveCandleConfig } from '../assets/live-candle.config';
import { KoscomIngestionService } from '../providers/koscom/koscom-ingestion.service';
import {
  KoscomConfigService,
  koscomConfigWarnings,
} from '../providers/koscom/koscom.config';
import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import {
  AssetType,
  OpsJobName,
  OpsJobRunStatus,
  OpsJobTrigger,
} from '../generated/prisma/client';
import {
  getOpsSchedulerConfig,
  getSchedulerBusinessDate,
  getSchedulerLocalDateTime,
  OpsSchedulerConfig,
} from './ops-config';
import {
  KRX_CHECKPOINT_COMPACTION_LOCK_KEY,
  MARKET_CANDLE_SYNC_LOCK_KEY,
  OpsJobRunnerResponse,
  OpsJobRunnerInput,
  OpsJobRunnerService,
} from './ops-job-runner.service';
import { KrxCentralCandleService } from '../assets/krx-central-candle.service';
import {
  nextKrxCentralRun,
  type KrxCentralPhase,
} from '../assets/krx-candle-collection.policy';
import { OpsJobRunService } from './ops-job-run.service';
import { MarketSnapshotHealthService } from '../providers/market-snapshot-health.service';
import { ProviderConfigService } from '../providers/provider-config.service';
import { collectProviderSecretsFromEnv } from '../providers/provider-secret-redaction';
import {
  MarketCandleReconciliationService,
  type ReconciliationMarket,
} from '../assets/market-candle-reconciliation.service';
import {
  findLatestCompletedMarketSession,
  isLastMarketSessionOfWeek,
  resolveStockMarketSessionState,
  type MarketSessionWindow,
} from '../orders/market-calendar.policy';
import { LimitOrderMatchingService } from '../orders/limit-order-matching.service';
import { classifyFailureCause } from '../common/safe-failure-cause';

@Injectable()
export class OpsSchedulerService implements OnModuleInit, OnModuleDestroy {
  private koscomInterval: NodeJS.Timeout | null = null;
  private koscomSlotTimer: NodeJS.Timeout | null = null;
  private koscomSlotStopped = true;
  private lastKoscomSlot = -1;
  private krxCentralTimer: NodeJS.Timeout | null = null;
  private krxCentralStopped = true;
  private krxReconciliationSkipLogged = false;
  private interval: NodeJS.Timeout | null = null;
  private limitOrderMatchingInterval: NodeJS.Timeout | null = null;
  /** Prevents same-process tick overlap of the candle sync job (see below). */
  private marketCandleSyncInFlight = false;
  private marketCandleLongSyncInFlight = false;
  private futuresCandleSyncInFlight = false;
  private cryptoReconciliationInFlight = false;
  private cryptoReconciliationAttemptAt: number | undefined;
  /** Guards against a slow matching cycle overlapping the next dedicated tick. */
  private limitOrderMatchingRunning = false;
  private dailySnapshotsRunning = false;

  constructor(
    private readonly runner: OpsJobRunnerService,
    private readonly runService: OpsJobRunService,
    @Optional()
    private readonly marketSnapshotHealthService?: MarketSnapshotHealthService,
    @Optional()
    private readonly providerConfigService?: ProviderConfigService,
    @Optional()
    private readonly marketCandleReconciliationService?: MarketCandleReconciliationService,
    @Optional()
    private readonly limitOrderMatchingService?: LimitOrderMatchingService,
    @Optional() private readonly koscom?: KoscomIngestionService,
    @Optional() private readonly koscomConfig?: KoscomConfigService,
    @Optional() private readonly krxCentral?: KrxCentralCandleService,
  ) {}

  onModuleInit() {
    const koscom = this.koscomConfig?.getConfig();
    if (koscom?.enabled) {
      // F16: a set-but-ignored value used to fall back silently.
      for (const warning of koscomConfigWarnings())
        console.warn('KOSCOM setting ignored; using the fallback.', warning);
    }
    if (koscom?.enabled && koscom.pollingEnabled && koscom.priceSlotEnabled) {
      // 2b/2d: the cluster slot loop owns KOSCOM prices in every live mode.
      this.startKoscomSlotLoop(koscom.pollIntervalMs);
    } else if (
      koscom?.enabled &&
      koscom.pollingEnabled &&
      !readLiveCandleConfig().enabled
    ) {
      const collect = () => {
        void this.koscom?.collect().catch(() => undefined);
      };
      this.koscomInterval = setInterval(collect, koscom.pollIntervalMs);
      this.koscomInterval.unref?.();
      collect();
    }
    if (this.krxCentral?.isEnabled()) this.startKrxCentralLoop();
    const config = getOpsSchedulerConfig();
    if (config.providerIngestionRunOnStartup) {
      const startupAt = new Date();
      void Promise.resolve().then(() => {
        void this.runStartupProviderJobs(startupAt);
      });
    }
    if (config.marketCandleRetention.runOnStartup) {
      const startupAt = new Date();
      void Promise.resolve().then(() => {
        void this.runMarketCandleRetentionIfDue(startupAt, config).catch(
          (error: unknown) => {
            console.warn('Market candle retention startup check failed.', {
              safeCause: classifyFailureCause(error),
            });
          },
        );
      });
    }
    if (
      config.marketCandleReconciliation.enabled &&
      config.marketCandleReconciliation.startupCatchUpEnabled
    ) {
      const startupAt = new Date();
      void Promise.resolve().then(() => {
        void this.runStartupCandleReconciliation(startupAt, config).catch(
          (error: unknown) => {
            console.warn('Market candle reconciliation catch-up failed.', {
              safeCause: classifyFailureCause(error),
            });
          },
        );
      });
    }

    if (!config.enabled) {
      return;
    }

    this.interval = setInterval(() => {
      void this.runEnabledJobs(new Date()).catch((error: unknown) => {
        console.warn('Ops scheduler tick failed.', {
          safeCause: classifyFailureCause(error),
        });
      });
    }, config.tickIntervalMs);

    // Limit-order matching runs on its OWN dedicated interval, NOT the shared
    // tick: it must poll every few seconds while a fresh provider snapshot is
    // still fresh, and lowering the shared tick would change every other job's
    // cadence. Every other job stays on tickIntervalMs, untouched.
    if (config.jobs[OpsJobName.limit_order_matching]) {
      this.limitOrderMatchingInterval = setInterval(() => {
        void this.runLimitOrderMatchingTick(new Date());
      }, config.limitOrderMatchingIntervalMs);
    }
  }

  async onModuleDestroy() {
    const slotMode = !this.koscomSlotStopped;
    this.clearInterval();
    // F27: let an in-flight slot cycle finish and release its 3T cycle lock,
    // so a deploy hands the next slot over instead of waiting for the TTL.
    if (slotMode) {
      const periodMs = this.koscomConfig?.getConfig().pollIntervalMs ?? 3000;
      await this.koscom?.drain(Math.min(15_000, Math.max(5_000, 3 * periodMs)));
    }
  }

  /**
   * One attempt per slot boundary per process; whichever instance claims the
   * slot key runs it (see KoscomIngestionService.collectSlot). The timer is
   * re-armed for the next boundary, so start jitter is timer latency only.
   */
  private startKoscomSlotLoop(periodMs: number) {
    this.koscomSlotStopped = false;
    const tick = () => {
      if (this.koscomSlotStopped) return;
      const slot = Math.floor(Date.now() / periodMs);
      if (slot > this.lastKoscomSlot) {
        this.lastKoscomSlot = slot;
        void this.koscom
          ?.collectSlot({ slot, periodMs })
          .catch(() => undefined);
      }
      this.koscomSlotTimer = setTimeout(
        tick,
        Math.max(1, (slot + 1) * periodMs - Date.now()),
      );
      this.koscomSlotTimer.unref?.();
    };
    tick();
  }

  /**
   * Central KRX candle schedule (design v2.1 §3): every 5m bucket end +
   * delay during the session, then repair/daily phases after the close, all
   * derived from the calendar. Each instant is claimed cluster-wide, so one
   * instance runs it; a run that overlaps the next instant simply makes the
   * frontier catch up on the following one.
   */
  private startKrxCentralLoop() {
    const central = this.krxCentral;
    if (!central) return;
    this.krxCentralStopped = false;
    const arm = () => {
      if (this.krxCentralStopped) return;
      const next = nextKrxCentralRun(Date.now(), central.tickDelayMs);
      const waitMs = next
        ? Math.min(Math.max(0, next.atMs - Date.now()), 5 * 60_000)
        : 10 * 60_000; // calendar gap: look again later, never guess
      this.krxCentralTimer = setTimeout(() => {
        if (next && Date.now() + 50 >= next.atMs) {
          void this.runKrxCentralPhase(next.phase, next.atMs)
            .catch(() => undefined)
            .finally(arm);
        } else {
          arm();
        }
      }, waitMs);
      this.krxCentralTimer.unref?.();
    };
    arm();
  }

  async runKrxCentralPhase(phase: KrxCentralPhase, atMs: number) {
    const central = this.krxCentral;
    if (!central?.isEnabled() || !(await central.claimRun(phase, atMs))) return;
    const config = getOpsSchedulerConfig();
    const baseInput = {
      trigger: OpsJobTrigger.scheduler,
      requestedBy: 'scheduler',
      dryRun: false,
      lockTtlSeconds: config.lockTtlSeconds,
      maxAttempts: config.maxAttempts,
    };
    const now = new Date();
    try {
      await this.runner.runKrxCentralCandleJob({
        ...baseInput,
        phase,
        now: now.toISOString(),
      });
      // 4h long history is verified against the stored dated daily bar, so
      // it runs after each daily phase (design v2.1 §5.3).
      if (phase === 'daily')
        await this.runner.runMarketCandleLongSyncJob({
          ...baseInput,
          mode: 'incremental',
          markets: ['krx'],
          now: new Date().toISOString(),
        });
    } catch (error) {
      console.warn('KRX central candle phase failed.', {
        phase,
        safeCause: classifyFailureCause(error),
      });
    }
  }

  clearInterval() {
    if (this.koscomInterval) clearInterval(this.koscomInterval);
    this.koscomInterval = null;
    this.krxCentralStopped = true;
    if (this.krxCentralTimer) clearTimeout(this.krxCentralTimer);
    this.krxCentralTimer = null;
    this.koscomSlotStopped = true;
    if (this.koscomSlotTimer) clearTimeout(this.koscomSlotTimer);
    this.koscomSlotTimer = null;
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    if (this.limitOrderMatchingInterval) {
      clearInterval(this.limitOrderMatchingInterval);
      this.limitOrderMatchingInterval = null;
    }
  }

  /**
   * Dedicated limit-order matching tick. Pre-gates on whether ANY fillable
   * submitted limit buy exists so an idle system writes no audit rows, and
   * skips a tick while the previous cycle is still running (a slow cycle must
   * not stack). Single-instance execution is still the OpsJobLock inside the
   * runner — this guard is only per-process overlap protection.
   */
  async runLimitOrderMatchingTick(now = new Date()): Promise<void> {
    const service = this.limitOrderMatchingService;
    if (!service || this.limitOrderMatchingRunning) return;
    const config = getOpsSchedulerConfig();
    if (!config.enabled || !config.jobs[OpsJobName.limit_order_matching])
      return;

    this.limitOrderMatchingRunning = true;
    try {
      if (!(await service.hasFillableWork(now))) return;
      await this.runner.runLimitOrderMatchingJob({
        trigger: OpsJobTrigger.scheduler,
        requestedBy: 'scheduler',
        dryRun: false,
        lockTtlSeconds: config.lockTtlSeconds,
        maxAttempts: config.maxAttempts,
        now: now.toISOString(),
        batchSize: config.limitOrderMatchBatchSize,
      });
    } catch (error) {
      console.warn('Limit-order matching tick failed.', {
        cause: classifyFailureCause(error),
      });
    } finally {
      this.limitOrderMatchingRunning = false;
    }
  }

  isIntervalRegistered() {
    return this.interval !== null;
  }

  async runEnabledJobs(now = new Date()): Promise<OpsJobRunnerResponse[]> {
    const config = getOpsSchedulerConfig();
    if (!config.enabled) {
      return [];
    }

    const results: OpsJobRunnerResponse[] = [];
    const baseInput = {
      trigger: OpsJobTrigger.scheduler,
      requestedBy: 'scheduler',
      dryRun: false,
      lockTtlSeconds: config.lockTtlSeconds,
      maxAttempts: config.maxAttempts,
    };

    results.push(
      ...(await this.runEnabledProviderJobs(now, baseInput, config, {
        respectInterval: true,
      })),
    );

    if (
      config.jobs[OpsJobName.daily_portfolio_snapshot] &&
      !this.dailySnapshotsRunning
    ) {
      this.dailySnapshotsRunning = true;
      try {
        results.push(
          ...(await this.runner.runScheduledDailySnapshotJobs({
            ...baseInput,
            seasonId: process.env.SCHEDULER_DAILY_SNAPSHOT_SEASON_ID,
          })),
        );
      } finally {
        this.dailySnapshotsRunning = false;
      }
    }

    if (config.jobs[OpsJobName.season_lifecycle_transition]) {
      results.push(
        await this.runner.runSeasonLifecycleTransitionJob({
          ...baseInput,
          now: now.toISOString(),
        }),
      );
    }

    if (config.jobs[OpsJobName.season_ranking_generation]) {
      results.push(
        await this.runner.runSeasonRankingGenerationJob({
          ...baseInput,
          now: now.toISOString(),
          createEquitySnapshots: isFiveMinuteBucketStart(now),
        }),
      );
    }

    if (config.jobs[OpsJobName.season_settlement]) {
      results.push(
        await this.runner.runSeasonSettlementJob({
          ...baseInput,
          now: now.toISOString(),
        }),
      );
    }

    if (config.jobs[OpsJobName.reward_marker]) {
      results.push(await this.runner.runRewardMarkerJob(baseInput));
    }

    const retention = await this.runMarketCandleRetentionIfDue(now, config);
    if (retention) results.push(retention);

    const compaction = await this.runKrxCheckpointCompactionIfDue(now, config);
    if (compaction) results.push(compaction);

    for (const market of ['KRX', 'US', 'CRYPTO'] as const) {
      const reconciliation = await this.runMarketCandleReconciliationIfDue(
        now,
        market,
        config,
      );
      if (reconciliation) results.push(reconciliation);
    }

    // Cheap (one small klines call per instrument) and minute-cadenced, so it
    // runs before the potentially long 5m/1d/1w sweep below.
    const futuresCandles = await this.runFuturesCandleSyncIfDue(
      now,
      baseInput,
      config,
    );
    if (futuresCandles) results.push(futuresCandles);

    // Last on purpose: a candle sync sweep can take minutes on a cold store
    // and must not delay the cheap snapshot/season jobs of the same tick.
    const candleSync = await this.runMarketCandleSyncIfDue(
      now,
      baseInput,
      config,
    );
    if (candleSync) results.push(candleSync);

    // After the 1d upkeep: KRX long-range verification reuses the dated
    // `koscom_history` daily bars that sweep stores (no duplicate KOSCOM call).
    const longSync = await this.runMarketCandleLongSyncIfDue(
      now,
      baseInput,
      config,
    );
    if (longSync) results.push(longSync);

    return results;
  }

  /**
   * Incremental long-range completed-4h upkeep (Spot native 4h, KRX verified
   * KOSCOM 10-minute history). Interval-gated like `market_candle_sync`: a
   * failed run waits for the next interval instead of retrying every tick.
   * The KRX part skips itself while the regular session is open.
   */
  async runMarketCandleLongSyncIfDue(
    now: Date,
    baseInput: OpsJobRunnerInput,
    config: OpsSchedulerConfig = getOpsSchedulerConfig(),
  ): Promise<OpsJobRunnerResponse | undefined> {
    if (!config.marketCandleLongSync.enabled) return undefined;
    if (this.marketCandleLongSyncInFlight) return undefined;
    this.marketCandleLongSyncInFlight = true;
    try {
      if (
        !(await this.isIntervalDue(
          OpsJobName.market_candle_long_sync,
          now,
          config.marketCandleLongSync.intervalSeconds,
        ))
      ) {
        return undefined;
      }
      try {
        return await this.runner.runMarketCandleLongSyncJob({
          ...baseInput,
          mode: 'incremental',
          markets: config.marketCandleLongSync.markets,
          now: now.toISOString(),
        });
      } catch {
        // Recorded on the run row; the next interval retries missing buckets.
        return undefined;
      }
    } finally {
      this.marketCandleLongSyncInFlight = false;
    }
  }

  /**
   * USDⓈ-M contract 4h upkeep, including the open (provisional) bucket the
   * futures chart shows. Independent of Futures Last/Mark ingestion.
   */
  async runFuturesCandleSyncIfDue(
    now: Date,
    baseInput: OpsJobRunnerInput,
    config: OpsSchedulerConfig = getOpsSchedulerConfig(),
  ): Promise<OpsJobRunnerResponse | undefined> {
    if (!config.futuresCandleSync.enabled) return undefined;
    if (this.futuresCandleSyncInFlight) return undefined;
    this.futuresCandleSyncInFlight = true;
    try {
      if (
        !(await this.isIntervalDue(
          OpsJobName.futures_candle_sync,
          now,
          config.futuresCandleSync.intervalSeconds,
        ))
      ) {
        return undefined;
      }
      try {
        return await this.runner.runFuturesCandleSyncJob({
          ...baseInput,
          mode: 'incremental',
          now: now.toISOString(),
        });
      } catch {
        return undefined;
      }
    } finally {
      this.futuresCandleSyncInFlight = false;
    }
  }

  private async isIntervalDue(
    jobName: OpsJobName,
    now: Date,
    intervalSeconds: number,
  ): Promise<boolean> {
    const latestRun = await this.runService.findLatestRunForJob(jobName);
    if (!latestRun) return true;
    const lastRunAt = latestRun.finishedAt ?? latestRun.startedAt;
    return now.getTime() - lastRunAt.getTime() >= intervalSeconds * 1000;
  }

  /**
   * Scheduled incremental upkeep of the persisted candle feeds. Reuses the
   * SAME checkpointed Ops job the operator API triggers (job-level DB lock,
   * per-asset/feed Redis backfill locks, budgets, coverage checkpoints) with
   * mode=incremental: warm assets re-fetch their tail from the latest stored
   * row minus the revision overlap, and an asset with an empty store falls
   * back to the feed-default lookback (35d for 5m), so cold assets self-seed
   * over successive runs. This is what keeps the 35-day 5m baseline — which
   * the 15m/30m/1h/4h charts are aggregated from — moving forward without an
   * operator re-running `candle:baseline`.
   *
   * The in-process flag guards against tick overlap: a cold-start sweep can
   * outlast the shared tick interval, and without the guard every following
   * tick would burn a run attempt on the busy Ops job lock. Cross-instance
   * mutual exclusion stays the Ops DB job lock, unchanged.
   *
   * Unlike the provider snapshot jobs, a FAILED run does NOT become due
   * again on the next tick. The runner records the whole run as failed when
   * ANY of the ~120 asset/feed sweeps failed (one transient KIS hiccup is
   * enough), so failed-fast-retry would degrade the 10-minute cadence to a
   * per-tick retry loop against the shared KIS budget. Baseline upkeep is
   * not latency-critical; the flaky feed simply retries on the next
   * interval, resuming from its checkpoint.
   */
  async runMarketCandleSyncIfDue(
    now: Date,
    baseInput: OpsJobRunnerInput,
    config: OpsSchedulerConfig = getOpsSchedulerConfig(),
  ): Promise<OpsJobRunnerResponse | undefined> {
    if (!config.marketCandleSync.enabled) return undefined;
    if (this.marketCandleSyncInFlight) return undefined;
    this.marketCandleSyncInFlight = true;
    try {
      // Only the interval sync's own runs gate its cadence: the central KRX
      // phases share the job name under a different lock key.
      const latestRun = await this.runService.findLatestRunForJob(
        OpsJobName.market_candle_sync,
        MARKET_CANDLE_SYNC_LOCK_KEY,
      );
      if (latestRun) {
        const lastRunAt = latestRun.finishedAt ?? latestRun.startedAt;
        if (
          now.getTime() - lastRunAt.getTime() <
          config.marketCandleSync.intervalSeconds * 1000
        ) {
          return undefined;
        }
      }
      try {
        return await this.runner.runMarketCandleSyncJob({
          ...baseInput,
          mode: 'incremental',
          continueOnError: true,
          now: now.toISOString(),
          assetIds: config.marketCandleSync.assetIds,
          // KRX is collected only by the central schedule (design §7.6).
          ...(this.krxCentral?.isEnabled()
            ? { assetTypes: ['us_stock', 'crypto'] }
            : {}),
        });
      } catch {
        // Recorded on the run row; the next interval retries from checkpoints.
        return undefined;
      }
    } finally {
      this.marketCandleSyncInFlight = false;
    }
  }

  async runStartupCandleReconciliation(
    now: Date,
    config: OpsSchedulerConfig = getOpsSchedulerConfig(),
  ): Promise<OpsJobRunnerResponse[]> {
    if (
      !config.marketCandleReconciliation.enabled ||
      !config.marketCandleReconciliation.startupCatchUpEnabled
    ) {
      return [];
    }
    const results: OpsJobRunnerResponse[] = [];
    for (const market of ['KRX', 'US', 'CRYPTO'] as const) {
      const result = await this.runMarketCandleReconciliationIfDue(
        now,
        market,
        config,
        true,
      );
      if (result) results.push(result);
    }
    return results;
  }

  async runMarketCandleReconciliationIfDue(
    now: Date,
    market: Exclude<ReconciliationMarket, 'ALL'>,
    config: OpsSchedulerConfig = getOpsSchedulerConfig(),
    startup = false,
  ): Promise<OpsJobRunnerResponse | undefined> {
    if (market !== 'CRYPTO')
      return this.runReconciliationIfDue(now, market, config, startup);
    if (this.cryptoReconciliationInFlight) return undefined;
    this.cryptoReconciliationInFlight = true;
    try {
      return await this.runReconciliationIfDue(now, market, config, startup);
    } finally {
      this.cryptoReconciliationInFlight = false;
    }
  }

  private async runReconciliationIfDue(
    now: Date,
    market: Exclude<ReconciliationMarket, 'ALL'>,
    config: OpsSchedulerConfig,
    startup: boolean,
  ): Promise<OpsJobRunnerResponse | undefined> {
    const reconciliation = config.marketCandleReconciliation;
    const enabled =
      market === 'KRX'
        ? reconciliation.krx.enabled
        : market === 'US'
          ? reconciliation.us.enabled
          : reconciliation.crypto.enabled;
    if (!reconciliation.enabled || !enabled) return undefined;
    // The central post-close repair replaces KRX reconciliation (§7.6).
    if (market === 'KRX' && this.krxCentral?.isEnabled()) {
      if (!this.krxReconciliationSkipLogged) {
        this.krxReconciliationSkipLogged = true;
        console.warn(
          'KRX candle reconciliation skipped: the central KRX collection owns it.',
          { reason: 'KRX_CENTRAL_CANDLES_ENABLED' },
        );
      }
      return undefined;
    }

    if (market === 'CRYPTO') {
      const attempted =
        await this.runService.findLatestReconciliationAttempt(market);
      const recordedAt = (
        attempted?.finishedAt ?? attempted?.startedAt
      )?.getTime();
      const lastAt = Math.max(
        recordedAt ?? -Infinity,
        this.cryptoReconciliationAttemptAt ?? -Infinity,
      );
      if (now.getTime() - lastAt < reconciliation.crypto.intervalSeconds * 1000)
        return undefined;
    }

    let stockSession: MarketSessionWindow | null = null;
    let stockTimezone: string | null = null;
    if (market !== 'CRYPTO') {
      stockTimezone = market === 'KRX' ? 'Asia/Seoul' : 'America/New_York';
      // Explicit tri-state judgement: a scheduled empty day (weekend or
      // full-day holiday) is NOT the same condition as a year with no
      // calendar dataset — the latter must stay observable, never be
      // silently absorbed into "market closed today".
      const sessionState = resolveStockMarketSessionState(
        {
          assetType:
            market === 'KRX'
              ? ('domestic_stock' as AssetType)
              : ('us_stock' as AssetType),
          market,
        },
        now,
      );
      if (!sessionState || sessionState.state === 'calendar_unavailable') {
        this.warnCalendarCoverageMissing(market, now, stockTimezone, startup);
        return undefined;
      }
      stockSession = sessionState.currentSession;
      // Weekend or full-day closure: scheduled no-data — no provider work.
      // A startup catch-up must not turn a full-day closure into a scheduled
      // reconciliation run. Manual reconciliation retains its own explicit
      // bounded-range path in the runner.
      if (!stockSession) return undefined;
    }

    const latest =
      await this.runService.findLatestSucceededReconciliationRun(market);
    if (startup) {
      const lastAt = latest?.finishedAt ?? latest?.startedAt;
      const withinCatchUpBound =
        lastAt !== undefined &&
        now.getTime() - lastAt.getTime() <=
          reconciliation.maxCatchUpHours * 3_600_000;
      const covered = withinCatchUpBound
        ? await this.marketCandleReconciliationService?.hasRecentCanonicalCoverage(
            market,
            now,
          )
        : false;
      if (withinCatchUpBound && covered === true) return undefined;
    } else if (market === 'CRYPTO') {
      const lastAt = latest?.finishedAt ?? latest?.startedAt;
      if (
        lastAt &&
        now.getTime() - lastAt.getTime() <
          reconciliation.crypto.intervalSeconds * 1_000
      ) {
        return undefined;
      }
    } else {
      const session = stockSession;
      const timezone = stockTimezone;
      if (!session || !timezone) return undefined;
      const schedule =
        market === 'KRX' ? reconciliation.krx : reconciliation.us;
      const dueAt = new Date(
        session.closeTime.getTime() + schedule.graceMinutes * 60_000,
      );
      if (now.getTime() < dueAt.getTime()) return undefined;
      if (
        latest &&
        getSchedulerBusinessDate(latest.startedAt, timezone) ===
          getSchedulerBusinessDate(now, timezone)
      ) {
        return undefined;
      }
    }

    const timezone =
      market === 'KRX'
        ? 'Asia/Seoul'
        : market === 'US'
          ? 'America/New_York'
          : 'UTC';
    const businessDate = getSchedulerBusinessDate(now, timezone);
    const targets = this.reconciliationTargets(market, now, latest?.finishedAt);
    if (market === 'CRYPTO') this.cryptoReconciliationAttemptAt = now.getTime();
    return this.runner.runMarketCandleReconciliationJob({
      trigger: OpsJobTrigger.scheduler,
      requestedBy: 'scheduler',
      dryRun: false,
      lockTtlSeconds: config.lockTtlSeconds,
      maxAttempts: config.maxAttempts,
      now: now.toISOString(),
      market,
      targets,
      maxAssets: reconciliation.maxAssets,
      maxPages: reconciliation.maxPages,
      continueOnError: true,
      metadataJson: { reconciliationMarket: market, businessDate, startup },
    });
  }

  // Last business date a coverage-missing warning was emitted per market:
  // the scheduler ticks every minute, so an uncovered year would otherwise
  // repeat the same warning ~1440×/day. One structured warning per market
  // per local business date keeps the condition observable without noise.
  private readonly calendarWarningByMarket = new Map<string, string>();

  private warnCalendarCoverageMissing(
    market: Exclude<ReconciliationMarket, 'ALL'>,
    now: Date,
    timezone: string,
    startup: boolean,
  ) {
    const businessDate = getSchedulerBusinessDate(now, timezone);
    if (!startup && this.calendarWarningByMarket.get(market) === businessDate) {
      return;
    }
    this.calendarWarningByMarket.set(market, businessDate);
    console.warn(
      'Market candle reconciliation skipped: no calendar dataset covers the current date.',
      {
        reason: 'MARKET_CALENDAR_COVERAGE_MISSING',
        market,
        businessDate,
        startup,
      },
    );
  }

  private reconciliationTargets(
    market: Exclude<ReconciliationMarket, 'ALL'>,
    now: Date,
    previousFinishedAt?: Date | null,
  ): string[] {
    if (market !== 'CRYPTO') {
      const session = findLatestCompletedMarketSession(
        {
          assetType:
            market === 'KRX'
              ? ('domestic_stock' as AssetType)
              : ('us_stock' as AssetType),
          market,
        },
        now,
        370,
      );
      return session && isLastMarketSessionOfWeek(session)
        ? ['5m', '1d', '1w']
        : ['5m', '1d'];
    }
    const targets = ['5m'];
    if (!previousFinishedAt || utcDate(previousFinishedAt) !== utcDate(now)) {
      targets.push('1d');
    }
    if (!previousFinishedAt || utcWeek(previousFinishedAt) !== utcWeek(now)) {
      targets.push('1w');
    }
    return targets;
  }

  async runMarketCandleRetentionIfDue(
    now: Date,
    config: OpsSchedulerConfig = getOpsSchedulerConfig(),
  ): Promise<OpsJobRunnerResponse | undefined> {
    if (!config.marketCandleRetention.enabled) return undefined;
    const local = getSchedulerLocalDateTime(now, config.timezone);
    const scheduledMinute =
      config.marketCandleRetention.hour * 60 +
      config.marketCandleRetention.minute;
    if (local.hour * 60 + local.minute < scheduledMinute) return undefined;

    const businessDate = getSchedulerBusinessDate(now, config.timezone);
    const latestSucceeded = await this.runService.findLatestSucceededRunForJob(
      OpsJobName.market_candle_retention,
    );
    if (
      latestSucceeded &&
      getSchedulerBusinessDate(latestSucceeded.startedAt, config.timezone) ===
        businessDate
    ) {
      return undefined;
    }

    return this.runner.runMarketCandleRetentionJob({
      trigger: OpsJobTrigger.scheduler,
      requestedBy: 'scheduler',
      dryRun: false,
      lockTtlSeconds: config.lockTtlSeconds,
      maxAttempts: config.maxAttempts,
      now: now.toISOString(),
      retentionDays: config.marketCandleRetention.retentionDays,
      batchSize: config.marketCandleRetention.batchSize,
      metadataJson: { businessDate },
    });
  }

  /**
   * Daily KRX checkpoint compaction at 05:00 local time, after the 04:00 5m
   * retention (design v2.1 §4.4); central KRX collection only, once per
   * successful business date.
   */
  async runKrxCheckpointCompactionIfDue(
    now: Date,
    config: OpsSchedulerConfig = getOpsSchedulerConfig(),
  ): Promise<OpsJobRunnerResponse | undefined> {
    if (!this.krxCentral?.isEnabled()) return undefined;
    const local = getSchedulerLocalDateTime(now, config.timezone);
    if (local.hour < 5) return undefined;
    const businessDate = getSchedulerBusinessDate(now, config.timezone);
    const latest = await this.runService.findLatestSucceededRunForJob(
      OpsJobName.market_candle_sync,
      KRX_CHECKPOINT_COMPACTION_LOCK_KEY,
    );
    if (
      latest &&
      getSchedulerBusinessDate(latest.startedAt, config.timezone) ===
        businessDate
    )
      return undefined;
    return this.runner.runKrxCheckpointCompactionJob({
      trigger: OpsJobTrigger.scheduler,
      requestedBy: 'scheduler',
      dryRun: false,
      lockTtlSeconds: config.lockTtlSeconds,
      maxAttempts: config.maxAttempts,
      now: now.toISOString(),
    });
  }

  async runStartupProviderJobs(
    now = new Date(),
  ): Promise<OpsJobRunnerResponse[]> {
    const config = getOpsSchedulerConfig();
    const baseInput = {
      trigger: OpsJobTrigger.scheduler,
      requestedBy: 'scheduler',
      dryRun: false,
      lockTtlSeconds: config.lockTtlSeconds,
      maxAttempts: config.maxAttempts,
    };

    const results = await this.runEnabledProviderJobs(now, baseInput, config, {
      respectInterval: false,
    });
    await this.warnOnStartupMarketSnapshotHealth(results);

    return results;
  }

  private async runEnabledProviderJobs(
    now: Date,
    baseInput: OpsJobRunnerInput,
    config: OpsSchedulerConfig,
    options: { respectInterval: boolean },
  ): Promise<OpsJobRunnerResponse[]> {
    const results: OpsJobRunnerResponse[] = [];
    const fxResult = await this.runProviderJobIfDue({
      jobName: OpsJobName.provider_fx_ingest,
      enabled: config.jobs[OpsJobName.provider_fx_ingest],
      intervalSeconds:
        config.providerIntervalsSeconds[OpsJobName.provider_fx_ingest],
      now,
      respectInterval: options.respectInterval,
      run: () => this.runner.runProviderFxIngestJob(baseInput),
    });
    if (fxResult) {
      results.push(fxResult);
    }

    const binanceWebSocketStreamingEnabled =
      this.isBinanceWebSocketStreamingEnabled();
    const binanceResult = await this.runProviderJobIfDue({
      jobName: OpsJobName.provider_binance_ingest,
      enabled:
        config.jobs[OpsJobName.provider_binance_ingest] &&
        !binanceWebSocketStreamingEnabled,
      intervalSeconds:
        config.providerIntervalsSeconds[OpsJobName.provider_binance_ingest],
      now,
      respectInterval: options.respectInterval,
      run: () => this.runner.runProviderBinanceIngestJob(baseInput),
    });
    if (binanceResult) {
      results.push(binanceResult);
    }

    const kisResult = await this.runProviderJobIfDue({
      jobName: OpsJobName.provider_kis_ingest,
      enabled: config.jobs[OpsJobName.provider_kis_ingest],
      intervalSeconds:
        config.providerIntervalsSeconds[OpsJobName.provider_kis_ingest],
      now,
      respectInterval: options.respectInterval,
      run: () =>
        this.runner.runProviderKisIngestJob({
          ...baseInput,
          maxSnapshots: config.providerKisMaxSnapshots,
          kisPriceIngestionMode: config.providerKisPriceIngestionMode,
          now: now.toISOString(),
        }),
    });
    if (kisResult) {
      results.push(kisResult);
    }

    return results;
  }

  private isBinanceWebSocketStreamingEnabled(): boolean {
    try {
      return Boolean(
        this.providerConfigService?.getConfig().binance.wsStreamingEnabled,
      );
    } catch {
      return false;
    }
  }

  private async runProviderJobIfDue(input: {
    jobName: OpsJobName;
    enabled: boolean;
    intervalSeconds: number;
    now: Date;
    respectInterval: boolean;
    run: () => Promise<OpsJobRunnerResponse>;
  }): Promise<OpsJobRunnerResponse | undefined> {
    if (!input.enabled) {
      return undefined;
    }

    if (
      input.respectInterval &&
      !(await this.isProviderJobDue(
        input.jobName,
        input.intervalSeconds,
        input.now,
      ))
    ) {
      return undefined;
    }

    try {
      const result = await input.run();
      if (!result.success) {
        this.warnProviderJobFailed(input.jobName, result.error.code);
      } else {
        this.warnProviderPartialFailures(input.jobName, result);
      }
      return result;
    } catch (error: unknown) {
      this.warnProviderJobFailed(
        input.jobName,
        error && typeof error === 'object' && 'code' in error
          ? error.code
          : undefined,
      );
      return undefined;
    }
  }

  private warnProviderJobFailed(jobName: OpsJobName, code: unknown) {
    // Error.message can contain a provider URL, response body, or DB values.
    // Log only a bounded code and a fixed summary, never the exception/payload.
    console.warn('Provider scheduler job failed.', {
      jobName,
      errorCode: this.safeProviderErrorCode(code),
      error: 'Provider job execution failed.',
    });
  }

  private warnProviderPartialFailures(
    jobName: OpsJobName,
    result: OpsJobRunnerResponse,
  ): void {
    if (jobName !== OpsJobName.provider_fx_ingest || !result.success) {
      return;
    }

    const response = result as unknown as Record<string, unknown>;
    const data = isJsonRecord(response.data) ? response.data : null;
    const run = data && isJsonRecord(data.run) ? data.run : null;
    const resultJson = run?.resultJson;
    if (!isJsonRecord(resultJson) || !Array.isArray(resultJson.providers)) {
      return;
    }

    for (const providerResult of resultJson.providers) {
      if (!isJsonRecord(providerResult) || providerResult.success !== false) {
        continue;
      }

      const provider =
        providerResult.provider === 'korea_exim_exchange_rate' ||
        providerResult.provider === 'exchange_rate_api'
          ? providerResult.provider
          : 'unknown';
      console.warn('Provider scheduler job partially failed.', {
        jobName,
        provider,
        errorCode: this.safeProviderErrorCode(providerResult.errorCode),
        error: 'One FX provider failed while another succeeded.',
      });
    }
  }

  private safeProviderErrorCode(code: unknown): string | undefined {
    const secrets = [
      ...collectProviderSecretsFromEnv(),
      process.env.DATABASE_URL,
    ].filter((value): value is string => Boolean(value));
    return typeof code === 'string' &&
      /^[A-Z][A-Z0-9_]{1,79}$/.test(code) &&
      !secrets.some((secret) => code.includes(secret))
      ? code
      : undefined;
  }

  private async isProviderJobDue(
    jobName: OpsJobName,
    intervalSeconds: number,
    now: Date,
  ) {
    const latestRun = await this.runService.findLatestRunForJob(jobName);
    if (!latestRun) {
      return true;
    }

    const lastRunAt = latestRun.finishedAt ?? latestRun.startedAt;
    if (latestRun.status === OpsJobRunStatus.failed) {
      // The daily notice is a backup: with Tiingo FX a failed attempt waits
      // for the notice's own retry interval instead of repeating every tick.
      return (
        jobName !== OpsJobName.provider_fx_ingest ||
        !tiingoFxEnabled() ||
        now.getTime() - lastRunAt.getTime() >= KOREA_EXIM_DAILY_RETRY_MS
      );
    }

    return now.getTime() - lastRunAt.getTime() >= intervalSeconds * 1000;
  }

  private async warnOnStartupMarketSnapshotHealth(
    results: OpsJobRunnerResponse[],
  ) {
    if (!this.marketSnapshotHealthService || results.length === 0) {
      return;
    }

    try {
      const health =
        await this.marketSnapshotHealthService.checkActiveAssetCoverage();
      if (health.status === 'pass') {
        return;
      }

      console.warn('Market snapshot health check failed after startup run.', {
        status: health.status,
        coverage: health.coverage,
        fxUsdKrw: {
          state: health.fxUsdKrw.state,
          required: health.fxUsdKrw.required,
          reason: health.fxUsdKrw.reason,
        },
        targetSummary: {
          targetSource: health.targetSummary.targetSource,
          activeAssetCount: health.targetSummary.activeAssetCount,
          binanceSymbolCount: health.targetSummary.binanceSymbolCount,
          kisDomesticSymbolCount: health.targetSummary.kisDomesticSymbolCount,
          kisUsSymbolCount: health.targetSummary.kisUsSymbolCount,
          unsupportedAssetCount: health.targetSummary.unsupportedAssets.length,
        },
        unavailableAssets: health.unavailableAssets.map((asset) => ({
          assetId: asset.assetId,
          symbol: asset.symbol,
          reason: asset.reason,
        })),
      });
    } catch (error) {
      console.warn(
        'Market snapshot health check failed to run after startup.',
        {
          safeCause: classifyFailureCause(error),
        },
      );
    }
  }
}

function isFiveMinuteBucketStart(now: Date): boolean {
  return now.getUTCMinutes() % 5 === 0;
}

function utcDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function utcWeek(value: Date): string {
  const date = new Date(
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()),
  );
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(
    ((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7,
  );
  return `${date.getUTCFullYear()}-${String(week).padStart(2, '0')}`;
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
