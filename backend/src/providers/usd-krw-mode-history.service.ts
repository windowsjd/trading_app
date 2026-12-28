import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  CurrencyCode,
  FxRateSourceType,
  type Prisma,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PROVIDER_SOURCE_NAMES } from './source-eligibility.policy';
import {
  isUsdKrwModeHistoryUnverifiedAt,
  usdKrwCollectionStatus,
  type FxModeHistoryAction,
} from './usd-krw-collection-status';
import { tiingoFxEnabled } from './usd-krw-provider.config';

export const USD_KRW_MODE_PAIR = 'USD/KRW';
const MODE_HISTORY_LOCK_KEY = 'fx_provider_mode_history:USD/KRW';

/** Initial retry wait after a startup mode-history DB write failure. */
export const USD_KRW_MODE_HISTORY_RETRY_INITIAL_MS = 5_000;
/** Cap for exponential retry backoff while mode-history sync is degraded. */
export const USD_KRW_MODE_HISTORY_RETRY_MAX_MS = 60_000;
/** Consecutive failures after which state escalates from retrying -> failed. */
export const USD_KRW_MODE_HISTORY_PERSISTENT_FAILURE_THRESHOLD = 3;

/**
 * Historical `TIINGO_FX_ENABLED` lookup result at an instant `at`:
 *  - `true` / `false`: confirmed mode recorded at or before `at`.
 *  - `null`: no mode history row applies at `at` (pre-history era -> caller
 *    falls back to data-driven inference).
 *  - `'unverified'`: either a delayed mode transition covers
 *    `effectiveAt <= at < recordedAt`, or this process has an unsynced failure
 *    window `failedSince <= at`. Callers MUST fail closed rather than guess.
 */
export type UsdKrwTiingoModeLookup = boolean | 'unverified' | null;

export type UsdKrwModeSyncResult = {
  action: FxModeHistoryAction;
  recordedEnabled: boolean | null;
  effectiveAt: Date | null;
  recordedAt: Date | null;
};

type ModeHistoryReader = {
  fxProviderModeHistory?: {
    findFirst: (args: {
      where: {
        pair: string;
        effectiveAt: { lte: Date };
      };
      orderBy: Array<{ effectiveAt?: 'desc'; recordedAt?: 'desc' }>;
      select: { tiingoEnabled: true; effectiveAt: true; recordedAt: true };
    }) => Promise<{
      tiingoEnabled: boolean;
      effectiveAt?: Date;
      recordedAt?: Date;
    } | null>;
  };
};

type ModeHistoryTx = {
  $executeRaw: Prisma.TransactionClient['$executeRaw'];
  fxProviderModeHistory: {
    findFirst: (args: {
      where: { pair: string };
      orderBy: Array<{ effectiveAt?: 'desc'; recordedAt?: 'desc' }>;
      select: { tiingoEnabled: true; effectiveAt: true; recordedAt: true };
    }) => Promise<{
      tiingoEnabled: boolean;
      effectiveAt?: Date;
      recordedAt?: Date;
    } | null>;
    create: (args: {
      data: {
        pair: string;
        tiingoEnabled: boolean;
        effectiveAt: Date;
        recordedAt: Date;
        note: string;
      };
      select: { id: true };
    }) => Promise<{ id: string }>;
  };
  fxRateSnapshot?: {
    findFirst?: (args: {
      where: {
        baseCurrency: CurrencyCode;
        quoteCurrency: CurrencyCode;
        sourceType: FxRateSourceType;
        sourceName: string;
      };
      select: { id: true };
    }) => Promise<{ id: string } | null>;
  };
};

/**
 * Returns the recorded `TIINGO_FX_ENABLED` state in effect at `at`:
 *  - `true` / `false` when confirmed in `fx_provider_mode_history` with
 *    `effectiveAt <= at` AND `recordedAt <= at` (and not covered by an active
 *    in-process sync failure),
 *  - `'unverified'` when a delayed transition row covers
 *    `effectiveAt <= at < recordedAt` OR when this process has an unsynced
 *    mode-history failure covering `failedSince <= at`,
 *  - `null` when no mode history row applies at `at` (pre-history data or
 *    minimal test mocks).
 */
export async function findUsdKrwTiingoModeAt(
  client: PrismaService | Prisma.TransactionClient | ModeHistoryReader,
  at: Date,
): Promise<UsdKrwTiingoModeLookup> {
  if (isUsdKrwModeHistoryUnverifiedAt(at)) {
    return 'unverified';
  }
  const delegate = (client as ModeHistoryReader).fxProviderModeHistory;
  if (!delegate || typeof delegate.findFirst !== 'function') return null;
  const row = await delegate.findFirst({
    where: {
      pair: USD_KRW_MODE_PAIR,
      effectiveAt: { lte: at },
    },
    orderBy: [{ effectiveAt: 'desc' }, { recordedAt: 'desc' }],
    select: { tiingoEnabled: true, effectiveAt: true, recordedAt: true },
  });
  if (!row) return null;
  if (row.recordedAt && row.recordedAt.getTime() > at.getTime()) {
    return 'unverified';
  }
  return row.tiingoEnabled;
}

export type SyncUsdKrwProviderModeOptions = {
  /** Timestamp when the configured mode took effect on this instance. */
  effectiveAt?: Date;
  /** Timestamp when the DB confirmation write occurs. Defaults to `effectiveAt` or `now`. */
  recordedAt?: Date;
  /**
   * Startup timestamp of the calling instance. When another newer instance has
   * already recorded a different mode at `latest.recordedAt > instanceStartedAt`
   * (e.g., during a rolling deploy while this older instance was retrying),
   * this call yields (`superseded`) instead of clobbering the newer mode.
   */
  instanceStartedAt?: Date;
  note?: string;
};

/**
 * Synchronizes the current `TIINGO_FX_ENABLED` flag into
 * `fx_provider_mode_history` under a PostgreSQL transaction advisory lock:
 *  - Appends a row when the mode differs from the latest recorded state.
 *  - When the table is empty and `enabled === false`:
 *    - If NO `tiingo_fx_usdkrw` rows exist in `fx_rate_snapshots` (pre-Tiingo
 *      deployment), writes nothing (`skipped_pre_tiingo`).
 *    - If `tiingo_fx_usdkrw` rows ALREADY exist in `fx_rate_snapshots`
 *      (upgrade/rollback from a version without mode history), records the
 *      confirmed current `false` state from `effectiveAt`/`recordedAt` onward
 *      without fabricating any guessed historical `true` transition.
 *  - When an older retrying instance collides with a newer recorded transition
 *    (`latest.recordedAt > instanceStartedAt`), yields (`superseded`).
 */
export async function syncUsdKrwProviderMode(
  prisma: PrismaService,
  enabled: boolean,
  options: SyncUsdKrwProviderModeOptions = {},
): Promise<UsdKrwModeSyncResult> {
  if (
    typeof prisma.$transaction !== 'function' ||
    !prisma.fxProviderModeHistory
  ) {
    return {
      action: 'skipped_pre_tiingo',
      recordedEnabled: null,
      effectiveAt: null,
      recordedAt: null,
    };
  }
  const effectiveAt = options.effectiveAt ?? options.recordedAt ?? new Date();
  const recordedAt = options.recordedAt ?? effectiveAt;

  return prisma.$transaction(async (rawTx) => {
    const tx = rawTx as unknown as ModeHistoryTx;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${MODE_HISTORY_LOCK_KEY}))`;
    const latest = await tx.fxProviderModeHistory.findFirst({
      where: { pair: USD_KRW_MODE_PAIR },
      orderBy: [{ effectiveAt: 'desc' }, { recordedAt: 'desc' }],
      select: { tiingoEnabled: true, effectiveAt: true, recordedAt: true },
    });

    if (latest && latest.tiingoEnabled === enabled) {
      return {
        action: 'unchanged',
        recordedEnabled: latest.tiingoEnabled,
        effectiveAt: latest.effectiveAt ?? null,
        recordedAt: latest.recordedAt ?? null,
      };
    }

    if (
      latest &&
      options.instanceStartedAt &&
      latest.recordedAt &&
      latest.recordedAt.getTime() > options.instanceStartedAt.getTime()
    ) {
      return {
        action: 'superseded',
        recordedEnabled: latest.tiingoEnabled,
        effectiveAt: latest.effectiveAt ?? null,
        recordedAt: latest.recordedAt ?? null,
      };
    }

    let existingTiingoBaseline = false;
    if (!latest && !enabled) {
      const existingTiingo = tx.fxRateSnapshot?.findFirst
        ? await tx.fxRateSnapshot.findFirst({
            where: {
              baseCurrency: CurrencyCode.USD,
              quoteCurrency: CurrencyCode.KRW,
              sourceType: FxRateSourceType.provider_api,
              sourceName: PROVIDER_SOURCE_NAMES.fxUsdKrwTiingo,
            },
            select: { id: true },
          })
        : null;
      if (!existingTiingo) {
        return {
          action: 'skipped_pre_tiingo',
          recordedEnabled: null,
          effectiveAt: null,
          recordedAt: null,
        };
      }
      existingTiingoBaseline = true;
    }

    const delayed = recordedAt.getTime() > effectiveAt.getTime();
    const defaultNote = existingTiingoBaseline
      ? delayed
        ? 'TIINGO_FX_ENABLED=false (existing Tiingo data present; recorded after retry)'
        : 'TIINGO_FX_ENABLED=false (existing Tiingo data present)'
      : delayed
        ? enabled
          ? 'TIINGO_FX_ENABLED=true (recorded after startup retry)'
          : 'TIINGO_FX_ENABLED=false (recorded after startup retry)'
        : enabled
          ? 'TIINGO_FX_ENABLED=true'
          : 'TIINGO_FX_ENABLED=false';

    await tx.fxProviderModeHistory.create({
      data: {
        pair: USD_KRW_MODE_PAIR,
        tiingoEnabled: enabled,
        effectiveAt,
        recordedAt,
        note: options.note ?? defaultNote,
      },
      select: { id: true },
    });
    return {
      action: 'inserted',
      recordedEnabled: enabled,
      effectiveAt,
      recordedAt,
    };
  });
}

/**
 * Convenience wrapper preserving boolean return semantics (`true` when a new
 * transition row was inserted).
 */
export async function recordUsdKrwProviderMode(
  prisma: PrismaService,
  enabled: boolean,
  at = new Date(),
  note?: string,
): Promise<boolean> {
  const result = await syncUsdKrwProviderMode(prisma, enabled, {
    effectiveAt: at,
    recordedAt: at,
    note,
  });
  return result.action === 'inserted';
}

@Injectable()
export class UsdKrwModeHistoryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UsdKrwModeHistoryService.name);
  private timer: NodeJS.Timeout | null = null;
  private inFlightSync: Promise<boolean> | null = null;
  private destroyed = false;
  private startedAt: Date | null = null;
  private failedSince: Date | null = null;
  private consecutiveFailures = 0;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    if (!this.hasPersistenceDelegate()) {
      usdKrwCollectionStatus.update({
        modeHistory: {
          state: 'not_configured',
          configuredEnabled: tiingoFxEnabled(),
        },
      });
      return;
    }
    this.startedAt = new Date();
    usdKrwCollectionStatus.update({
      modeHistory: {
        state: 'pending',
        configuredEnabled: tiingoFxEnabled(),
        startedAt: this.startedAt.toISOString(),
        failedSince: null,
        nextRetryAt: null,
      },
    });
    const synced = await this.attemptSync('startup');
    if (!synced) {
      this.scheduleRetry();
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.destroyed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.inFlightSync?.catch(() => undefined);
  }

  /**
   * Executes one serialized sync attempt against `fx_provider_mode_history`.
   * Returns `true` when synchronized (or cleanly superseded by a newer
   * deployment), `false` when DB persistence failed and retry/fail-closed
   * handling remains active.
   */
  attemptSync(trigger: 'startup' | 'retry' | 'manual'): Promise<boolean> {
    if (this.inFlightSync) return this.inFlightSync;
    const run = this.runSyncAttempt(trigger).finally(() => {
      if (this.inFlightSync === run) this.inFlightSync = null;
    });
    this.inFlightSync = run;
    return run;
  }

  recordCurrentMode(at = new Date()): Promise<boolean> {
    return recordUsdKrwProviderMode(this.prisma, tiingoFxEnabled(), at);
  }

  private hasPersistenceDelegate(): boolean {
    return (
      typeof this.prisma?.$transaction === 'function' &&
      Boolean(this.prisma?.fxProviderModeHistory) &&
      typeof this.prisma.fxProviderModeHistory.findFirst === 'function'
    );
  }

  private async runSyncAttempt(
    trigger: 'startup' | 'retry' | 'manual',
  ): Promise<boolean> {
    if (!this.hasPersistenceDelegate()) return true;
    const enabled = tiingoFxEnabled();
    const attemptAt = new Date();
    const instanceStartedAt = this.startedAt ?? attemptAt;
    const isDelayedRecovery = this.failedSince !== null;
    const effectiveAt = isDelayedRecovery ? this.failedSince! : attemptAt;
    const recordedAt = isDelayedRecovery
      ? new Date(Math.max(attemptAt.getTime(), effectiveAt.getTime() + 1))
      : attemptAt;

    usdKrwCollectionStatus.update({
      modeHistory: {
        configuredEnabled: enabled,
        startedAt: instanceStartedAt.toISOString(),
        lastAttemptAt: attemptAt.toISOString(),
      },
    });

    try {
      const result = await syncUsdKrwProviderMode(this.prisma, enabled, {
        effectiveAt,
        recordedAt,
        instanceStartedAt,
      });
      const recoveredAfterFailures = this.consecutiveFailures;
      this.failedSince = null;
      this.consecutiveFailures = 0;
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }

      if (result.action === 'superseded') {
        usdKrwCollectionStatus.update({
          modeHistory: {
            state: 'superseded',
            lastSyncedAt: attemptAt.toISOString(),
            lastRecordedAction: 'superseded',
            lastRecordedEnabled: result.recordedEnabled,
            failedSince: null,
            nextRetryAt: null,
            consecutiveFailures: 0,
          },
        });
        this.logger.warn(
          JSON.stringify({
            event: 'usd_krw_mode_history_superseded',
            trigger,
            configuredEnabled: enabled,
            latestRecordedEnabled: result.recordedEnabled,
          }),
        );
        return true;
      }

      usdKrwCollectionStatus.update({
        modeHistory: {
          state: 'synced',
          lastSyncedAt: attemptAt.toISOString(),
          lastRecordedAction: result.action,
          lastRecordedEnabled: result.recordedEnabled,
          failedSince: null,
          nextRetryAt: null,
          consecutiveFailures: 0,
        },
      });
      if (recoveredAfterFailures > 0) {
        this.logger.log(
          JSON.stringify({
            event: 'usd_krw_mode_history_sync_recovered',
            trigger,
            action: result.action,
            configuredEnabled: enabled,
            afterFailures: recoveredAfterFailures,
            delayedWindowStart:
              result.action === 'inserted' && isDelayedRecovery
                ? effectiveAt.toISOString()
                : null,
          }),
        );
      }
      return true;
    } catch (error) {
      this.failedSince ??= instanceStartedAt;
      this.consecutiveFailures += 1;
      const failureCode = safeModeHistoryErrorCode(error);
      const nextDelayMs = this.nextRetryDelayMs();
      const nextRetryAt = new Date(attemptAt.getTime() + nextDelayMs);
      const persistent =
        this.consecutiveFailures >=
        USD_KRW_MODE_HISTORY_PERSISTENT_FAILURE_THRESHOLD;
      const state = persistent ? 'failed' : 'retrying';

      usdKrwCollectionStatus.update({
        modeHistory: {
          state,
          failedSince: this.failedSince.toISOString(),
          lastFailureAt: attemptAt.toISOString(),
          lastFailureCode: failureCode,
          consecutiveFailures: this.consecutiveFailures,
          nextRetryAt: this.destroyed ? null : nextRetryAt.toISOString(),
        },
      });

      if (
        this.consecutiveFailures === 1 ||
        this.consecutiveFailures ===
          USD_KRW_MODE_HISTORY_PERSISTENT_FAILURE_THRESHOLD ||
        this.consecutiveFailures % 10 === 0
      ) {
        const logEntry = JSON.stringify({
          event: 'usd_krw_mode_history_sync_failed',
          trigger,
          state,
          configuredEnabled: enabled,
          consecutiveFailures: this.consecutiveFailures,
          failureCode,
          failedSince: this.failedSince.toISOString(),
          nextRetryInMs: nextDelayMs,
          effect:
            'past-instant valuation/settlement at or after failedSince fails closed until synced',
        });
        if (persistent) this.logger.error(logEntry);
        else this.logger.warn(logEntry);
      }
      return false;
    }
  }

  private nextRetryDelayMs(): number {
    const exponent = Math.min(Math.max(this.consecutiveFailures - 1, 0), 4);
    return Math.min(
      USD_KRW_MODE_HISTORY_RETRY_INITIAL_MS * 2 ** exponent,
      USD_KRW_MODE_HISTORY_RETRY_MAX_MS,
    );
  }

  private scheduleRetry(): void {
    if (this.destroyed || this.timer) return;
    const delayMs = this.nextRetryDelayMs();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.attemptSync('retry').then((synced) => {
        if (!synced) this.scheduleRetry();
      });
    }, delayMs);
    this.timer.unref?.();
  }
}

/** Extracts only a bounded, credential-free error code/type for logs & diagnostics. */
function safeModeHistoryErrorCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && /^[A-Za-z0-9_.-]{1,40}$/u.test(code)) {
      return code;
    }
    const name = (error as { name?: unknown }).name;
    if (typeof name === 'string' && /^[A-Za-z0-9_.-]{1,40}$/u.test(name)) {
      return name;
    }
  }
  return 'MODE_HISTORY_WRITE_FAILED';
}
