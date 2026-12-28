import { ProviderHttpError, type ProviderConfigError } from './provider.types';

/**
 * What this server last observed while collecting USD/KRW, for the admin
 * diagnostic of a failed selection and `/readiness`. Fixed codes, counters and
 * timestamps only — never a rate, URL, response body or credential. In memory:
 * the authoritative history is `fx_rate_snapshots` and
 * `fx_provider_mode_history`.
 */
export type FxCollectionFailure = {
  code: string;
  /** Transport category (dns, tls, timeout, …) and its Node error code. */
  category: string | null;
  cause: string | null;
  httpStatus: number | null;
};

/** The recordable part of a provider error: codes only, never its message. */
export function fxCollectionFailure(
  error: ProviderHttpError | ProviderConfigError,
): FxCollectionFailure {
  const http = error instanceof ProviderHttpError ? error : null;
  return {
    code: error.code,
    category: http?.transport?.category ?? null,
    cause: http?.transport?.cause ?? null,
    httpStatus: http?.httpStatus ?? null,
  };
}

export type FxSourceCollectionStatus = {
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastFailure: FxCollectionFailure | null;
  consecutiveFailures: number;
  nextAttemptNotBefore: string | null;
};

export type FxOperationalState =
  | 'unknown'
  | 'market_closed'
  | 'tiingo_healthy'
  | 'tiingo_transient_failure'
  | 'tiingo_stale'
  | 'tiingo_recovering'
  | 'backup_active'
  | 'reopen_quote_missing'
  | 'unavailable';

export type FxModeHistorySyncState =
  | 'not_configured'
  | 'pending'
  | 'synced'
  | 'retrying'
  | 'failed'
  | 'superseded';

export type FxModeHistoryAction =
  | 'inserted'
  | 'unchanged'
  | 'skipped_pre_tiingo'
  | 'superseded';

export type FxModeHistoryStatus = {
  state: FxModeHistorySyncState;
  configuredEnabled: boolean | null;
  startedAt: string | null;
  lastAttemptAt: string | null;
  lastSyncedAt: string | null;
  lastRecordedAction: FxModeHistoryAction | null;
  lastRecordedEnabled: boolean | null;
  failedSince: string | null;
  lastFailureAt: string | null;
  lastFailureCode: string | null;
  consecutiveFailures: number;
  nextRetryAt: string | null;
};

export type FxCollectionStatus = {
  /** High-level operational state derived from market hours, feed health and active source. */
  state: FxOperationalState;
  tiingo: FxSourceCollectionStatus & {
    collector: 'disabled' | 'standby' | 'owner' | 'stopped';
    lastQuoteAt: string | null;
    lastOutcome: string | null;
    lastRecoveredAt: string | null;
    /** Consistent quotes seen of those required after an outage or a jump. */
    confirmations: number;
  };
  koreaExim: FxSourceCollectionStatus;
  /** Startup/retry synchronization status of `fx_provider_mode_history`. */
  modeHistory: FxModeHistoryStatus;
  /** Source the policy currently serves (null when no healthy primary or backup is available). */
  activeSource: string | null;
  lastSwitch: {
    from: string | null;
    to: string | null;
    reason: string | null;
    at: string;
  } | null;
};

const emptySource = (): FxSourceCollectionStatus => ({
  lastAttemptAt: null,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastFailure: null,
  consecutiveFailures: 0,
  nextAttemptNotBefore: null,
});

const emptyModeHistory = (): FxModeHistoryStatus => ({
  state: 'not_configured',
  configuredEnabled: null,
  startedAt: null,
  lastAttemptAt: null,
  lastSyncedAt: null,
  lastRecordedAction: null,
  lastRecordedEnabled: null,
  failedSince: null,
  lastFailureAt: null,
  lastFailureCode: null,
  consecutiveFailures: 0,
  nextRetryAt: null,
});

class UsdKrwCollectionStatus {
  private status = UsdKrwCollectionStatus.initial();

  private static initial(): FxCollectionStatus {
    return {
      state: 'unknown',
      tiingo: {
        ...emptySource(),
        collector: 'disabled',
        lastQuoteAt: null,
        lastOutcome: null,
        lastRecoveredAt: null,
        confirmations: 0,
      },
      koreaExim: emptySource(),
      modeHistory: emptyModeHistory(),
      activeSource: null,
      lastSwitch: null,
    };
  }

  read(): FxCollectionStatus {
    return structuredClone(this.status);
  }

  update(change: {
    state?: FxOperationalState;
    tiingo?: Partial<FxCollectionStatus['tiingo']>;
    modeHistory?: Partial<FxModeHistoryStatus>;
    activeSource?: string | null;
    lastSwitch?: FxCollectionStatus['lastSwitch'];
  }): void {
    const { tiingo, modeHistory, ...rest } = change;
    Object.assign(this.status, rest);
    if (tiingo) Object.assign(this.status.tiingo, tiingo);
    if (modeHistory) Object.assign(this.status.modeHistory, modeHistory);
  }

  succeeded(source: 'tiingo' | 'koreaExim', at = new Date()): void {
    Object.assign(this.status[source], {
      lastAttemptAt: at.toISOString(),
      lastSuccessAt: at.toISOString(),
      consecutiveFailures: 0,
      nextAttemptNotBefore: null,
    });
  }

  failed(
    source: 'tiingo' | 'koreaExim',
    failure: FxCollectionFailure,
    at = new Date(),
  ): void {
    const status = this.status[source];
    Object.assign(status, {
      lastAttemptAt: at.toISOString(),
      lastFailureAt: at.toISOString(),
      lastFailure: failure,
      consecutiveFailures: status.consecutiveFailures + 1,
    });
  }

  /** Tests only. */
  reset(): void {
    this.status = UsdKrwCollectionStatus.initial();
  }
}

export const usdKrwCollectionStatus = new UsdKrwCollectionStatus();

/**
 * True when this process has not yet confirmed its `TIINGO_FX_ENABLED` mode
 * transition in `fx_provider_mode_history` since `failedSince <= at`.
 * Historical instants strictly before `failedSince` remain unaffected.
 */
export function isUsdKrwModeHistoryUnverifiedAt(at: Date): boolean {
  const { modeHistory } = usdKrwCollectionStatus.read();
  if (modeHistory.state !== 'retrying' && modeHistory.state !== 'failed') {
    return false;
  }
  if (!modeHistory.failedSince) return false;
  const failedSinceMs = Date.parse(modeHistory.failedSince);
  return Number.isFinite(failedSinceMs) && at.getTime() >= failedSinceMs;
}
