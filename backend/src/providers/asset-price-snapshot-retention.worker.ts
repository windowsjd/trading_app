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

/** Scheduled retention of asset_price_snapshots (opt-in, 14-day policy).
 * Every five minutes one instance (Ops lease) sweeps assets in durable
 * least-recently-swept order using bounded batches. Per-asset cursors,
 * targeted recheck bookmarks (for SKIP LOCKED and temporary Rule ⑥/⑦ holds),
 * periodic full-rescan timestamps, adaptive batch sizes, and bounded failure
 * cooldowns are persisted in `asset_price_snapshot_retention_states`.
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
    const { enabled, retentionDays } = assetPriceSnapshotRetentionConfig();
    return {
      enabled,
      retentionDays,
      ...this.health.status(),
      lastPartialFailureAt: this.lastPartialFailureAt,
      lastPartialFailureKind: this.lastPartialFailureKind,
      lastFailedAssetCount: this.lastFailedAssetCount,
      cooldownAssetCount: this.cooldownAssetCount,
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
    let batchCount = 0;
    let assetCount = 0;
    let assetsSwept = 0;
    let assetsSkippedCooldown = 0;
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

      // Durable round-robin order: unswept or capped assets (oldest / null
      // lastSweptAt) resume first even across server restarts; tie-break by id.
      const orderedAssets = [...assets].sort((left, right) => {
        const leftAt = stateByAsset.get(left.id)?.lastSweptAt?.getTime() ?? -1;
        const rightAt =
          stateByAsset.get(right.id)?.lastSweptAt?.getTime() ?? -1;
        if (leftAt !== rightAt) return leftAt - rightAt;
        return left.id.localeCompare(right.id);
      });

      let capped = false;
      const rowBudget = config.maxBatches * config.batchSize;
      const hasBudget = () =>
        scannedCount < rowBudget && Date.now() - started < config.maxRunMs;

      for (const asset of orderedAssets) {
        if (capped) break;
        const assetId = asset.id;
        let state = stateByAsset.get(assetId) ?? defaultState(assetId);

        if (
          state.cooldownUntil !== null &&
          state.cooldownUntil.getTime() > now.getTime()
        ) {
          assetsSkippedCooldown++;
          continue;
        }

        if (!hasBudget()) {
          capped = true;
          break;
        }

        // Decide cursor rewind (24h full rescan after completed sweep, or due
        // targeted recheck) before starting this asset's batches, and persist
        // the rewind atomically so a crash never drops it.
        const prepared = prepareAssetPass(state, now);
        if (prepared.mutated) {
          if (
            !(await this.locks.extendLock({ lockKey, ownerId, ttlSeconds: 60 }))
          ) {
            leaseLost = true;
            // @diagnosticSurface internal: run catches this fixed lease error and records an Ops failure before stopping deletion.
            throw new Error('ASSET_PRICE_SNAPSHOT_RETENTION_LEASE_LOST');
          }
          state = prepared.state;
          await this.saveAssetState(state);
          stateByAsset.set(assetId, state);
        }

        let effectiveBatchSize = clampBatchSize(
          state.adaptiveBatchSize,
          minBatchSize,
          config.batchSize,
        );
        let retriedInRun = false;

        for (;;) {
          if (!hasBudget()) {
            capped = true;
            break;
          }
          if (
            !(await this.locks.extendLock({ lockKey, ownerId, ttlSeconds: 60 }))
          ) {
            leaseLost = true;
            // @diagnosticSurface internal: run catches this fixed lease error and records an Ops failure before stopping deletion.
            throw new Error('ASSET_PRICE_SNAPSHOT_RETENTION_LEASE_LOST');
          }

          const cursor: PriceSnapshotRetentionCursor | null =
            state.cursorEffectiveAt !== null && state.cursorId !== null
              ? { effectiveAt: state.cursorEffectiveAt, id: state.cursorId }
              : null;

          try {
            const batch = await this.retention.deleteBatch({
              retentionDays: config.retentionDays,
              assetId,
              limit: effectiveBatchSize,
              now,
              after: cursor,
            });
            batchCount++;
            deletedCount += batch.deleted;
            scannedCount += batch.scanned;

            const finishedAsset = batch.scanned < effectiveBatchSize;
            const nextCursor = batch.next ?? cursor;
            const nextRecheck = mergeRecheckBookmark(
              state.recheckEffectiveAt,
              state.recheckDueAt,
              batch.skippedLocked > 0 || batch.tempProtected > 0
                ? batch.minTempAt
                : null,
              batch.skippedLocked > 0 ? now : (batch.minTempUnlockAt ?? now),
            );
            const nextAdaptive =
              finishedAsset && !retriedInRun && state.adaptiveBatchSize !== null
                ? recoverBatchSize(state.adaptiveBatchSize, config.batchSize)
                : effectiveBatchSize < config.batchSize
                  ? effectiveBatchSize
                  : null;

            state = {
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
              adaptiveBatchSize: nextAdaptive,
            };
            await this.saveAssetState(state);
            stateByAsset.set(assetId, state);

            if (finishedAsset) {
              assetsSwept++;
              break;
            }
          } catch (error) {
            const kind: RetentionFailureKind = databaseFailureKind(error);
            if (!ISOLATABLE_ASSET_FAILURE_KINDS.has(kind)) {
              throw error;
            }
            const isTimeout =
              kind === 'statement_timeout' || kind === 'lock_timeout';

            // One immediate in-run adaptive retry before isolating the asset:
            // halves batch size on timeout/lock_timeout, or retries once on FK race.
            if (
              !retriedInRun &&
              hasBudget() &&
              ((isTimeout && effectiveBatchSize > minBatchSize) ||
                kind === 'data_rejected')
            ) {
              retriedInRun = true;
              if (isTimeout) {
                effectiveBatchSize = Math.max(
                  minBatchSize,
                  Math.floor(effectiveBatchSize / 2),
                );
              }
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
            const nextAdaptive = isTimeout
              ? shrinkBatchSize(
                  effectiveBatchSize,
                  minBatchSize,
                  config.batchSize,
                )
              : state.adaptiveBatchSize;

            state = {
              ...state,
              sweepCompleted: false,
              consecutiveFailures,
              lastFailureKind: kind,
              lastFailedAt: now,
              cooldownUntil,
              adaptiveBatchSize: nextAdaptive,
            };
            await this.saveAssetState(state);
            stateByAsset.set(assetId, state);

            lastIsolatableError = error;
            failedAssets.push({
              assetId,
              failureKind: kind,
              consecutiveFailures,
              cooldownUntil: cooldownUntil.toISOString(),
              adaptiveBatchSize: nextAdaptive,
            });
            this.logger.warn(
              JSON.stringify({
                event: 'price_snapshot_retention_asset_failed',
                job: 'asset_price_snapshot_retention',
                assetId,
                kind,
                consecutiveFailures,
                cooldownUntil: cooldownUntil.toISOString(),
                adaptiveBatchSize: nextAdaptive,
              }),
            );
            break;
          }
        }
      }

      this.cooldownAssetCount = [...stateByAsset.values()].filter(
        (entry) =>
          entry.cooldownUntil !== null &&
          entry.cooldownUntil.getTime() > now.getTime(),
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

      const result = {
        cutoff: cutoff.toISOString(),
        deletedCount,
        scannedCount,
        batchCount,
        assetCount,
        assetsSwept,
        assetsSkippedCooldown,
        failedAssetCount: failedAssets.length,
        failedAssets: failedAssets.slice(0, MAX_RECORDED_FAILED_ASSETS),
        partialFailure,
        ...(partialFailure ? { failureKind: failedAssets[0].failureKind } : {}),
        batchLimitReached: capped,
      };
      await this.runs.recordSucceeded(run, { resultJson: result });
      this.health.succeeded(capped);
      return result;
    } catch (error) {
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
            batchCount,
            assetCount,
            assetsSwept,
            assetsSkippedCooldown,
            failedAssetCount: failedAssets.length,
            failedAssets: failedAssets.slice(0, MAX_RECORDED_FAILED_ASSETS),
            failureKind: kind,
          },
        });
      this.health.failed(kind);
      throw error;
    } finally {
      try {
        if (ownerId) await this.locks.releaseLock({ lockKey, ownerId });
      } finally {
        this.running = false;
      }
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

function shrinkBatchSize(
  current: number,
  minBatchSize: number,
  maxBatchSize: number,
): number | null {
  const reduced = Math.max(minBatchSize, Math.floor(current / 2));
  return reduced < maxBatchSize ? reduced : null;
}

function recoverBatchSize(
  adaptive: number,
  maxBatchSize: number,
): number | null {
  const doubled = adaptive * 2;
  return doubled >= maxBatchSize ? null : doubled;
}
