import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OpsJobLockService } from '../ops/ops-job-lock.service';
import { OpsJobRunService } from '../ops/ops-job-run.service';
import { databaseFailureKind } from '../common/database-failure';
import {
  RetentionHealth,
  type RetentionFailureKind,
} from '../futures/futures-retention-health';
import { SnapshotLookahead } from './asset-price-snapshot-lookahead';
import { assetPriceSnapshotRetentionConfig } from './asset-price-snapshot-retention.config';
import {
  AssetPriceSnapshotRetentionService,
  type PriceSnapshotRetentionCursor,
} from './asset-price-snapshot-retention.service';

const DAY_MS = 24 * 3600000;
/** Periodic per-asset full rescan interval once a sweep has caught up to cutoff,
 * ensuring late-arriving historical backfills and released FK references are
 * eventually re-inspected without resetting cursors on restart or mid-backlog. */
export const FULL_RESCAN_INTERVAL_MS = DAY_MS;
/** Floor for per-asset adaptive batch-size reduction on statement/lock timeouts. */
export const MIN_ADAPTIVE_BATCH_SIZE = 50;
/** Bounded exponential cooldown per consecutively failing asset (never permanent). */
export const ASSET_COOLDOWN_SCHEDULE_MS = [
  5 * 60_000,
  15 * 60_000,
  30 * 60_000,
  60 * 60_000,
] as const;
/** Failures in a row, over about two hours of cooldowns, after which an asset
 * is stalled: nothing of it is being deleted and an operator has to look. */
export const STALLED_AFTER_FAILURES = 5;
/** While others wait, one asset gets at most 1/this of a run's batches. */
const ASSET_SHARE_OF_RUN = 4;
/** A reduced batch doubles only after one this fast, so that twice the rows
 * stay far from the 5 s statement timeout. */
const GROW_BATCH_BELOW_MS = 1_000;
/** Rows read ahead that are remembered between runs, all assets together: 16
 * bytes each, so 32 MB at most. 100 US stocks need up to half of it. The
 * longest unused are dropped first and read again when needed. */
const MAX_REMEMBERED_ROWS = 2_000_000;
/** Prices this fresh may still be joined by late ones; read them again. */
const LATE_ROWS_MS = 10 * 60_000;
/** How far back the backlog is compared to tell whether it shrinks. */
const LAG_TREND_MS = 2 * 3600_000;
const LAG_TREND_MIN_MS = 3600_000;
const MAX_RECORDED_FAILED_ASSETS = 20;

const ISOLATABLE_ASSET_FAILURE_KINDS = new Set<RetentionFailureKind>([
  'statement_timeout',
  'lock_timeout',
  'data_rejected',
]);

export type AssetRetentionFailureSummary = {
  assetId: string;
  failureKind: RetentionFailureKind;
  consecutiveFailures: number;
  cooldownUntil: string;
  adaptiveBatchSize: number | null;
};

type PersistedAssetState = {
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

/** One asset's part of one run. */
type AssetSweep = {
  state: PersistedAssetState;
  prepared: boolean;
  batches: number;
  retried: boolean;
};

export type RetentionProgress =
  /** Not known yet: too little history in this process. */
  | 'unknown'
  /** The latest run reached the cutoff on every asset. */
  | 'caught_up'
  /** It did on every asset but those whose last batch failed. */
  | 'waiting_for_retry'
  /** Rows are left at the end of each run, fewer and fewer of them. */
  | 'shrinking'
  | 'not_shrinking';

/** Scheduled retention of asset_price_snapshots (opt-in, 48-hour policy).
 * On every tick one instance (Ops lease) works through the assets in bounded
 * batches, always the asset that is furthest behind, one batch at a time.
 * Assets therefore advance together in time, which reads the pages that their
 * rows share once instead of once per asset. Per-asset cursors, targeted
 * recheck bookmarks (for SKIP LOCKED and temporary Rule ⑥/⑦ holds), periodic
 * full-rescan timestamps, adaptive batch sizes, and bounded failure cooldowns
 * are persisted in `asset_price_snapshot_retention_states`.
 *
 * Per-asset recoverable failures (statement_timeout, lock_timeout, FK race)
 * are isolated with adaptive batch reduction and bounded cooldown so one
 * slow asset cannot starve healthy assets; global/fatal failures (lease loss,
 * connection, disk_full, database_error) immediately abort the run. */
@Injectable()
export class AssetPriceSnapshotRetentionWorker
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(AssetPriceSnapshotRetentionWorker.name);
  private readonly health = new RetentionHealth(
    'asset_price_snapshot_retention',
    this.logger,
    'price_snapshot_retention',
  );
  private readonly retention: AssetPriceSnapshotRetentionService;
  private phase?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;
  private running = false;
  private lastPartialFailureAt: string | null = null;
  private lastPartialFailureKind: RetentionFailureKind | null = null;
  private lastFailedAssetCount = 0;
  private cooldownAssetCount = 0;
  private stalledAssetCount = 0;
  private repeatedTimeoutAssetCount = 0;
  private lastRun: {
    finishedAt: string;
    durationMs: number;
    scannedCount: number;
    deletedCount: number;
    limitReached: boolean;
  } | null = null;
  private progress: RetentionProgress = 'unknown';
  private lagHistory: Array<{ at: number; hours: number }> = [];
  /** Insertion order = least recently used first. */
  private readonly lookaheads = new Map<string, SnapshotLookahead>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: OpsJobLockService,
    private readonly runs: OpsJobRunService,
  ) {
    this.retention = new AssetPriceSnapshotRetentionService(prisma);
  }

  onModuleInit() {
    const { enabled, intervalMs } = assetPriceSnapshotRetentionConfig();
    if (!enabled) return;
    const tick = () =>
      void this.run().catch(() =>
        this.logger.error('ASSET_PRICE_SNAPSHOT_RETENTION_FAILED'),
      );
    // 15 s off the futures retention ticks (Last at :00, Mark at :30 of the
    // process minute), so the DELETE bursts never share a second.
    this.phase = setTimeout(() => {
      tick();
      this.timer = setInterval(tick, intervalMs);
    }, 15000);
  }

  onModuleDestroy() {
    if (this.phase) clearTimeout(this.phase);
    if (this.timer) clearInterval(this.timer);
  }

  getStatus() {
    const config = assetPriceSnapshotRetentionConfig();
    return {
      enabled: config.enabled,
      retentionDays: config.retentionDays,
      retentionHours: config.retentionDays * 24,
      intervalSeconds: config.intervalMs / 1000,
      maxRowsPerRun: config.maxRowsPerRun,
      boosted: config.boosted,
      ...this.health.status(),
      lastPartialFailureAt: this.lastPartialFailureAt,
      lastPartialFailureKind: this.lastPartialFailureKind,
      lastFailedAssetCount: this.lastFailedAssetCount,
      cooldownAssetCount: this.cooldownAssetCount,
      stalledAssetCount: this.stalledAssetCount,
      repeatedTimeoutAssetCount: this.repeatedTimeoutAssetCount,
      progress: this.progress,
      /** How far behind the cutoff the assets are on average, failing ones
       * included. */
      lagHours: this.lagHistory.at(-1)?.hours ?? null,
      lastRun: this.lastRun,
    };
  }

  async run() {
    const config = assetPriceSnapshotRetentionConfig();
    if (!config.enabled || this.running) return;
    this.running = true;
    const started = Date.now();
    const lockKey = 'asset_price_snapshot_retention:current';
    const minBatchSize = Math.min(MIN_ADAPTIVE_BATCH_SIZE, config.batchSize);
    let ownerId: string | undefined;
    let run: Awaited<ReturnType<OpsJobRunService['createRunning']>> | undefined;
    let cutoff: Date | undefined;
    let deletedCount = 0;
    let scannedCount = 0;
    let lookaheadCount = 0;
    let batchCount = 0;
    let assetCount = 0;
    let assetsSwept = 0;
    let assetsSkippedCooldown = 0;
    let assetsDeferred = 0;
    let leaseLost = false;
    const failedAssets: AssetRetentionFailureSummary[] = [];
    let lastIsolatableError: unknown;
    try {
      const lock = await this.locks.acquireLock({
        jobName: 'asset_price_snapshot_retention',
        lockKey,
        ttlSeconds: 60,
      });
      if (!lock.acquired) return;
      const lease = { lockKey, ownerId: lock.ownerId, ttlSeconds: 60 };
      ownerId = lock.ownerId;
      const now = (
        await this.prisma.$queryRaw<
          Array<{ now: Date }>
        >`SELECT clock_timestamp() AS now`
      )[0].now;
      cutoff = new Date(+now - config.retentionDays * DAY_MS);
      run = await this.runs.createRunning({
        jobName: 'asset_price_snapshot_retention',
        trigger: 'scheduler',
        lockKey,
        dryRun: false,
      });

      const [assets, persistedRows] = await Promise.all([
        this.prisma.asset.findMany({
          select: { id: true },
          orderBy: { id: 'asc' },
        }),
        this.prisma.assetPriceSnapshotRetentionState.findMany(),
      ]);
      assetCount = assets.length;
      const stateByAsset = new Map<string, PersistedAssetState>(
        persistedRows.map((row) => [row.assetId, row]),
      );

      const waiting = new Set<AssetSweep>();
      for (const { id } of assets) {
        const state = stateByAsset.get(id) ?? defaultState(id);
        if (isCoolingDown(state, now)) assetsSkippedCooldown++;
        else
          waiting.add({ state, prepared: false, batches: 0, retried: false });
      }
      const save = async (sweep: AssetSweep, state: PersistedAssetState) => {
        await this.saveAssetState(state);
        sweep.state = state;
        stateByAsset.set(state.assetId, state);
      };

      const hasTime = () => Date.now() - started < config.maxRunMs;
      const hasBudget = () => scannedCount < config.maxRowsPerRun && hasTime();
      const extendLease = async () => {
        if (await this.locks.extendLock(lease)) return;
        leaseLost = true;
        // @diagnosticSurface internal: run catches this fixed lease error and records an Ops failure before stopping deletion.
        throw new Error('ASSET_PRICE_SNAPSHOT_RETENTION_LEASE_LOST');
      };
      const assetShare = Math.ceil(config.maxBatches / ASSET_SHARE_OF_RUN);

      while (waiting.size > 0 && hasBudget()) {
        const sweep = furthestBehind(waiting, assetShare);
        const { assetId } = sweep.state;

        // Decide cursor rewind (24h full rescan after completed sweep, or due
        // targeted recheck) before starting this asset's batches, and persist
        // the rewind atomically so a crash never drops it.
        await extendLease();
        if (!sweep.prepared) {
          sweep.prepared = true;
          const prepared = prepareAssetPass(sweep.state, now);
          if (prepared.mutated) await save(sweep, prepared.state);
        }

        const { state } = sweep;
        const batchSize = clampBatchSize(
          state.adaptiveBatchSize,
          minBatchSize,
          config.batchSize,
        );
        // The last batch of a run may only examine what is left of its cap,
        // even below the smallest adaptive size. That says nothing about the
        // asset, so its own size stays as it is.
        const limit = Math.min(batchSize, config.maxRowsPerRun - scannedCount);
        const cursor: PriceSnapshotRetentionCursor | null =
          state.cursorEffectiveAt !== null && state.cursorId !== null
            ? { effectiveAt: state.cursorEffectiveAt, id: state.cursorId }
            : null;
        const lookahead = this.lookaheadOf(assetId);
        const batchStarted = Date.now();
        sweep.batches++;

        try {
          const batch = await this.retention.deleteBatch({
            retentionDays: config.retentionDays,
            assetId,
            limit,
            now,
            after: cursor,
            lookahead,
            // What was read is remembered, so stopping here loses nothing.
            mayReadAhead: async () => {
              if (!hasTime()) return false;
              await extendLease();
              return true;
            },
          });
          lookaheadCount += batch.lookaheadRows;
          if (batch.deferred) {
            waiting.delete(sweep);
            assetsDeferred++;
            continue;
          }
          batchCount++;
          deletedCount += batch.deleted;
          scannedCount += batch.scanned;

          const finishedAsset = batch.scanned < limit;
          const nextCursor = batch.next ?? cursor;
          const nextRecheck = mergeRecheckBookmark(
            state.recheckEffectiveAt,
            state.recheckDueAt,
            batch.skippedLocked > 0 || batch.tempProtected > 0
              ? batch.minTempAt
              : null,
            batch.skippedLocked > 0 ? now : (batch.minTempUnlockAt ?? now),
          );
          const mayGrow =
            !sweep.retried &&
            limit === batchSize &&
            Date.now() - batchStarted < GROW_BATCH_BELOW_MS;

          await save(sweep, {
            ...state,
            cursorEffectiveAt: nextCursor?.effectiveAt ?? null,
            cursorId: nextCursor?.id ?? null,
            sweepCompleted: finishedAsset,
            isFullRescan: finishedAsset ? false : state.isFullRescan,
            lastSweptAt: finishedAsset ? now : state.lastSweptAt,
            lastFullRescanAt:
              finishedAsset && state.isFullRescan
                ? now
                : state.lastFullRescanAt,
            recheckEffectiveAt: nextRecheck.effectiveAt,
            recheckDueAt: nextRecheck.dueAt,
            consecutiveFailures: 0,
            lastFailureKind: null,
            cooldownUntil: null,
            adaptiveBatchSize: storedBatchSize(
              mayGrow ? batchSize * 2 : batchSize,
              config.batchSize,
            ),
          });

          if (finishedAsset) {
            assetsSwept++;
            waiting.delete(sweep);
          }
        } catch (error) {
          const kind: RetentionFailureKind = databaseFailureKind(error);
          if (!ISOLATABLE_ASSET_FAILURE_KINDS.has(kind)) throw error;
          const isTimeout =
            kind === 'statement_timeout' || kind === 'lock_timeout';
          const reduced = isTimeout
            ? storedBatchSize(
                Math.max(minBatchSize, Math.floor(batchSize / 2)),
                config.batchSize,
              )
            : state.adaptiveBatchSize;

          // One more try per asset and run, with half the rows after a
          // timeout. It is worth it at the smallest batch too: the first try
          // already brought the pages it needs into memory.
          if (!sweep.retried && hasBudget()) {
            sweep.retried = true;
            sweep.state = { ...state, adaptiveBatchSize: reduced };
            continue;
          }

          // Failed batch NEVER advances cursor; isolate with bounded cooldown.
          const consecutiveFailures = state.consecutiveFailures + 1;
          const cooldownMs =
            ASSET_COOLDOWN_SCHEDULE_MS[
              Math.min(
                consecutiveFailures - 1,
                ASSET_COOLDOWN_SCHEDULE_MS.length - 1,
              )
            ];
          const cooldownUntil = new Date(now.getTime() + cooldownMs);
          waiting.delete(sweep);
          await save(sweep, {
            ...state,
            sweepCompleted: false,
            consecutiveFailures,
            lastFailureKind: kind,
            lastFailedAt: now,
            cooldownUntil,
            adaptiveBatchSize: reduced,
          });

          lastIsolatableError = error;
          failedAssets.push({
            assetId,
            failureKind: kind,
            consecutiveFailures,
            cooldownUntil: cooldownUntil.toISOString(),
            adaptiveBatchSize: reduced,
          });
          this.logger.warn(
            JSON.stringify({
              event: 'price_snapshot_retention_asset_failed',
              job: 'asset_price_snapshot_retention',
              assetId,
              kind,
              consecutiveFailures,
              cooldownUntil: cooldownUntil.toISOString(),
              adaptiveBatchSize: reduced,
            }),
          );
        }
      }
      const capped = waiting.size > 0 || assetsDeferred > 0;

      const states = [...stateByAsset.values()];
      this.cooldownAssetCount = states.filter((state) =>
        isCoolingDown(state, now),
      ).length;
      this.stalledAssetCount = states.filter(
        (state) => state.consecutiveFailures >= STALLED_AFTER_FAILURES,
      ).length;
      this.repeatedTimeoutAssetCount = states.filter(
        (state) =>
          state.consecutiveFailures > 1 &&
          state.lastFailureKind === 'statement_timeout',
      ).length;

      // If every attempted asset failed with zero committed batches, treat the
      // run itself as failed so RetentionHealth / alerting surfaces systemic issues.
      if (failedAssets.length > 0 && batchCount === 0) {
        this.lastFailedAssetCount = failedAssets.length;
        // Rethrow the last asset's own DB error so the catch below classifies
        // its failure kind for RetentionHealth.
        if (lastIsolatableError instanceof Error) throw lastIsolatableError;
        // @diagnosticSurface internal: run catches this fixed code and records an Ops failure (fixed errorCode/errorMessage) and failed health; tick logs only the code.
        throw new Error('ASSET_PRICE_SNAPSHOT_RETENTION_FAILED');
      }

      const partialFailure = failedAssets.length > 0;
      this.lastFailedAssetCount = failedAssets.length;
      if (partialFailure) {
        this.lastPartialFailureAt = now.toISOString();
        this.lastPartialFailureKind = failedAssets[0].failureKind;
        this.logger.warn(
          JSON.stringify({
            event: 'price_snapshot_retention_partial_failure',
            job: 'asset_price_snapshot_retention',
            failedAssetCount: failedAssets.length,
            assetsSwept,
            deletedCount,
            scannedCount,
            batchCount,
            kind: failedAssets[0].failureKind,
          }),
        );
      }

      const lagHours = averageLagHours(states, cutoff, now);
      this.progress = this.trackProgress(
        capped,
        assetsSwept === assetCount,
        lagHours,
        now.getTime(),
      );
      const result = {
        cutoff: cutoff.toISOString(),
        retentionHours: config.retentionDays * 24,
        maxRowsPerRun: config.maxRowsPerRun,
        intervalSeconds: config.intervalMs / 1000,
        boosted: config.boosted,
        deletedCount,
        scannedCount,
        lookaheadCount,
        batchCount,
        assetCount,
        assetsSwept,
        assetsSkippedCooldown,
        assetsDeferred,
        stalledAssetCount: this.stalledAssetCount,
        lagHours,
        progress: this.progress,
        failedAssetCount: failedAssets.length,
        failedAssets: failedAssets.slice(0, MAX_RECORDED_FAILED_ASSETS),
        partialFailure,
        ...(partialFailure ? { failureKind: failedAssets[0].failureKind } : {}),
        batchLimitReached: capped,
      };
      await this.runs.recordSucceeded(run, { resultJson: result });
      this.lastRun = {
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
        scannedCount,
        deletedCount,
        limitReached: capped,
      };
      // Reaching the limit counts towards a backlog alert only when what is
      // left does not shrink: working through a large backlog at full pace is
      // not an incident.
      this.health.succeeded(this.progress === 'not_shrinking');
      return result;
    } catch (error) {
      // Whatever the run before said, this one did not confirm it.
      this.progress = 'unknown';
      const kind: RetentionFailureKind = leaseLost
        ? 'lease_lost'
        : databaseFailureKind(error);
      if (run)
        await this.runs.recordFailed(run, {
          errorCode: 'ASSET_PRICE_SNAPSHOT_RETENTION_FAILED',
          errorMessage: 'Asset price snapshot retention failed.',
          // Committed batches before the failure stay deleted; persisted cursors resume cleanly.
          resultJson: {
            cutoff: cutoff?.toISOString() ?? null,
            deletedCount,
            scannedCount,
            lookaheadCount,
            batchCount,
            assetCount,
            assetsSwept,
            assetsSkippedCooldown,
            assetsDeferred,
            failedAssetCount: failedAssets.length,
            failedAssets: failedAssets.slice(0, MAX_RECORDED_FAILED_ASSETS),
            failureKind: kind,
          },
        });
      this.health.failed(kind);
      throw error;
    } finally {
      this.trimLookaheads(Date.now());
      try {
        if (ownerId) await this.locks.releaseLock({ lockKey, ownerId });
      } finally {
        this.running = false;
      }
    }
  }

  /** Whether everything is done, and if a run ended at its limit whether the
   * backlog gets smaller: the average lag now against the oldest one of the
   * last two hours. */
  private trackProgress(
    capped: boolean,
    allSwept: boolean,
    lagHours: number,
    now: number,
  ): RetentionProgress {
    this.lagHistory = this.lagHistory.filter(
      (sample) => now - sample.at <= LAG_TREND_MS,
    );
    this.lagHistory.push({ at: now, hours: lagHours });
    if (!capped) return allSwept ? 'caught_up' : 'waiting_for_retry';
    const before = this.lagHistory[0];
    if (now - before.at < LAG_TREND_MIN_MS) return 'unknown';
    return lagHours < before.hours ? 'shrinking' : 'not_shrinking';
  }

  private lookaheadOf(assetId: string): SnapshotLookahead {
    const lookahead = this.lookaheads.get(assetId) ?? new SnapshotLookahead();
    this.lookaheads.delete(assetId);
    this.lookaheads.set(assetId, lookahead);
    return lookahead;
  }

  /** Keeps what the next run can still use, within MAX_REMEMBERED_ROWS. */
  private trimLookaheads(now: number) {
    const fresh = new Date(now - LATE_ROWS_MS);
    let rows = 0;
    for (const [assetId, lookahead] of [...this.lookaheads].reverse()) {
      lookahead.forgetFrom(fresh);
      rows += lookahead.size;
      if (lookahead.size === 0 || rows > MAX_REMEMBERED_ROWS)
        this.lookaheads.delete(assetId);
    }
  }

  private async saveAssetState(state: PersistedAssetState) {
    await this.prisma.assetPriceSnapshotRetentionState.upsert({
      where: { assetId: state.assetId },
      create: {
        assetId: state.assetId,
        cursorEffectiveAt: state.cursorEffectiveAt,
        cursorId: state.cursorId,
        sweepCompleted: state.sweepCompleted,
        isFullRescan: state.isFullRescan,
        lastSweptAt: state.lastSweptAt,
        lastFullRescanAt: state.lastFullRescanAt,
        recheckEffectiveAt: state.recheckEffectiveAt,
        recheckDueAt: state.recheckDueAt,
        consecutiveFailures: state.consecutiveFailures,
        lastFailureKind: state.lastFailureKind,
        lastFailedAt: state.lastFailedAt,
        cooldownUntil: state.cooldownUntil,
        adaptiveBatchSize: state.adaptiveBatchSize,
      },
      update: {
        cursorEffectiveAt: state.cursorEffectiveAt,
        cursorId: state.cursorId,
        sweepCompleted: state.sweepCompleted,
        isFullRescan: state.isFullRescan,
        lastSweptAt: state.lastSweptAt,
        lastFullRescanAt: state.lastFullRescanAt,
        recheckEffectiveAt: state.recheckEffectiveAt,
        recheckDueAt: state.recheckDueAt,
        consecutiveFailures: state.consecutiveFailures,
        lastFailureKind: state.lastFailureKind,
        lastFailedAt: state.lastFailedAt,
        cooldownUntil: state.cooldownUntil,
        adaptiveBatchSize: state.adaptiveBatchSize,
      },
    });
  }
}

function defaultState(assetId: string): PersistedAssetState {
  return {
    assetId,
    cursorEffectiveAt: null,
    cursorId: null,
    sweepCompleted: false,
    isFullRescan: true,
    lastSweptAt: null,
    lastFullRescanAt: null,
    recheckEffectiveAt: null,
    recheckDueAt: null,
    consecutiveFailures: 0,
    lastFailureKind: null,
    lastFailedAt: null,
    cooldownUntil: null,
    adaptiveBatchSize: null,
  };
}

function isCoolingDown(state: PersistedAssetState, now: Date): boolean {
  return (
    state.cooldownUntil !== null &&
    state.cooldownUntil.getTime() > now.getTime()
  );
}

/** The next asset: the oldest cursor (none = never swept, first), then the
 * least recently completed sweep, then the id. All three are durable, so a
 * restart continues in the same order. An asset that had its share of the run
 * waits until every other one has too. */
function furthestBehind(
  waiting: ReadonlySet<AssetSweep>,
  assetShare: number,
): AssetSweep {
  const order = ({ batches, state }: AssetSweep) => [
    batches < assetShare ? 0 : 1,
    state.cursorEffectiveAt?.getTime() ?? -Infinity,
    state.lastSweptAt?.getTime() ?? -Infinity,
  ];
  return [...waiting].reduce((first, sweep) => {
    const left = order(first);
    const right = order(sweep);
    const at = left.findIndex((value, index) => value !== right[index]);
    const earlier =
      at === -1
        ? sweep.state.assetId.localeCompare(first.state.assetId) < 0
        : right[at] < left[at];
    return earlier ? sweep : first;
  });
}

/** Hours between the cutoff and an asset's cursor, on average: a few assets
 * that catch up first while all others wait are progress too. An asset this
 * run finished is at 0; one that fails counts with the cursor it stands at. */
function averageLagHours(
  states: readonly PersistedAssetState[],
  cutoff: Date,
  now: Date,
): number {
  const lags = states.flatMap((state) => {
    if (state.sweepCompleted && +state.lastSweptAt! === +now) return [0];
    if (state.cursorEffectiveAt === null) return [];
    return [Math.max(0, cutoff.getTime() - state.cursorEffectiveAt.getTime())];
  });
  if (lags.length === 0) return 0;
  const total = lags.reduce((sum, lag) => sum + lag, 0);
  return +(total / lags.length / 3600_000).toFixed(2);
}

function prepareAssetPass(
  state: PersistedAssetState,
  now: Date,
): { state: PersistedAssetState; mutated: boolean } {
  // 1) Periodic full rescan (only after previous sweep caught up to cutoff).
  if (
    state.sweepCompleted &&
    (state.lastFullRescanAt === null ||
      now.getTime() - state.lastFullRescanAt.getTime() >=
        FULL_RESCAN_INTERVAL_MS)
  ) {
    return {
      mutated: true,
      state: {
        ...state,
        cursorEffectiveAt: null,
        cursorId: null,
        sweepCompleted: false,
        isFullRescan: true,
        recheckEffectiveAt: null,
        recheckDueAt: null,
      },
    };
  }

  // 2) Targeted recheck when due (SKIP LOCKED or temporary Rule ⑥/⑦ hold).
  // Rewind-only invariant: never move the cursor forward.
  if (
    state.recheckEffectiveAt !== null &&
    state.recheckDueAt !== null &&
    state.recheckDueAt.getTime() <= now.getTime()
  ) {
    const rewindAt = state.recheckEffectiveAt;
    const shouldRewind =
      state.cursorEffectiveAt !== null &&
      state.cursorEffectiveAt.getTime() > rewindAt.getTime();
    return {
      mutated: true,
      state: {
        ...state,
        cursorEffectiveAt: shouldRewind ? rewindAt : state.cursorEffectiveAt,
        cursorId: shouldRewind ? '' : state.cursorId,
        sweepCompleted: false,
        recheckEffectiveAt: null,
        recheckDueAt: null,
      },
    };
  }

  return { state, mutated: false };
}

function mergeRecheckBookmark(
  existingAt: Date | null,
  existingDueAt: Date | null,
  minTempAt: Date | null,
  minTempUnlockAt: Date,
): { effectiveAt: Date | null; dueAt: Date | null } {
  if (minTempAt === null) {
    return { effectiveAt: existingAt, dueAt: existingDueAt };
  }
  // Subtract 1 ms so strict keyset comparison (effective_at, id) > (rewindAt, '')
  // always includes every row at or after minTempAt.
  const candidateAt = new Date(minTempAt.getTime() - 1);
  const effectiveAt =
    existingAt === null || candidateAt.getTime() < existingAt.getTime()
      ? candidateAt
      : existingAt;
  const dueAt =
    existingDueAt === null ||
    minTempUnlockAt.getTime() < existingDueAt.getTime()
      ? minTempUnlockAt
      : existingDueAt;
  return { effectiveAt, dueAt };
}

function clampBatchSize(
  adaptive: number | null,
  minBatchSize: number,
  maxBatchSize: number,
): number {
  if (adaptive === null) return maxBatchSize;
  return Math.min(maxBatchSize, Math.max(minBatchSize, adaptive));
}

/** NULL = the configured size, so that a later change of it applies. */
function storedBatchSize(size: number, maxBatchSize: number): number | null {
  return size < maxBatchSize ? size : null;
}
