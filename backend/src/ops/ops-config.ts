import { OpsJobName } from '../generated/prisma/client';
import {
  readMarketCandleReconciliationConfig,
  type MarketCandleReconciliationConfig,
} from '../assets/market-candle-reconciliation.config';
import { readLimitOrderMatchingConfig } from '../orders/limit-order-matching.config';
import { DEFAULT_MARKET_CANDLE_RETENTION_DAYS } from '../assets/market-candle-retention.config';

export type ProviderOpsJobName =
  | typeof OpsJobName.provider_fx_ingest
  | typeof OpsJobName.provider_binance_ingest
  | typeof OpsJobName.provider_kis_ingest;

export type KisPriceIngestionMode = 'websocket_trade' | 'rest_current_price';

export type OpsSchedulerConfig = {
  enabled: boolean;
  timezone: string;
  lockTtlSeconds: number;
  maxAttempts: number;
  tickIntervalMs: number;
  jobs: Record<OpsJobName, boolean>;
  providerIntervalsSeconds: Record<ProviderOpsJobName, number>;
  providerIngestionRunOnStartup: boolean;
  providerKisMaxSnapshots: number;
  providerKisPriceIngestionMode: KisPriceIngestionMode;
  marketCandleRetention: {
    enabled: boolean;
    retentionDays: number;
    batchSize: number;
    hour: number;
    minute: number;
    runOnStartup: boolean;
  };
  /**
   * Scheduled incremental upkeep of the persisted candle feeds (5m/1d/1w)
   * through the existing `market_candle_sync` Ops job. Keeps the 5m baseline
   * the 15m/30m/1h/4h charts aggregate from moving forward after the one-off
   * `candle:baseline` seeding; cold assets self-seed via the feed-default
   * lookback windows.
   */
  marketCandleSync: {
    enabled: boolean;
    intervalSeconds: number;
    assetIds?: string[];
  };
  /**
   * Long-range COMPLETED 4h upkeep (`market_candle_long_sync`): Binance Spot
   * native 4h and KRX 4h from verified KOSCOM 10-minute history. Opt-in; the
   * initial backfill is a separate operator command, never automatic.
   */
  marketCandleLongSync: {
    enabled: boolean;
    intervalSeconds: number;
    markets: LongSyncMarket[];
  };
  /**
   * USDⓈ-M contract 4h upkeep (`futures_candle_sync`), including the open
   * (provisional) bucket. Opt-in; Futures Last/Mark ingestion is unaffected.
   */
  futuresCandleSync: {
    enabled: boolean;
    intervalSeconds: number;
  };
  marketCandleReconciliation: MarketCandleReconciliationConfig;
  /** Dedicated (non-tick) interval for the limit-order matching job. */
  limitOrderMatchingIntervalMs: number;
  /** Fills per matching cycle before the rest roll to the next cycle. */
  limitOrderMatchBatchSize: number;
};

export class OpsConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OpsConfigError';
  }
}

const DEFAULT_LOCK_TTL_SECONDS = 600;
const DEFAULT_MAX_ATTEMPTS = 1;
const DEFAULT_TICK_INTERVAL_MS = 60_000;
const DEFAULT_TIMEZONE = 'Asia/Seoul';
const DEFAULT_PROVIDER_FX_INTERVAL_SECONDS = 3600;
const DEFAULT_PROVIDER_BINANCE_INTERVAL_SECONDS = 60;
const DEFAULT_PROVIDER_KIS_INTERVAL_SECONDS = 60;
const DEFAULT_PROVIDER_KIS_MAX_SNAPSHOTS = 500;
const DEFAULT_KIS_PRICE_INGESTION_MODE: KisPriceIngestionMode =
  'websocket_trade';
const DEFAULT_RETENTION_HOUR = 4;
const DEFAULT_RETENTION_MINUTE = 0;
const DEFAULT_MARKET_CANDLE_SYNC_INTERVAL_SECONDS = 600;
const DEFAULT_MARKET_CANDLE_LONG_SYNC_INTERVAL_SECONDS = 900;
const DEFAULT_FUTURES_CANDLE_SYNC_INTERVAL_SECONDS = 60;
// Scheduled by default; `us` (US stocks on Tiingo, 2026-10-17) is opt-in
// through SCHEDULER_MARKET_CANDLE_LONG_SYNC_MARKETS and a no-op on KIS.
const LONG_SYNC_MARKETS = ['spot', 'krx'] as const;
const LONG_SYNC_ACCEPTED_MARKETS = ['spot', 'krx', 'us'] as const;
type LongSyncMarket = (typeof LONG_SYNC_ACCEPTED_MARKETS)[number];

export function getOpsSchedulerConfig(
  env: NodeJS.ProcessEnv = process.env,
): OpsSchedulerConfig {
  const marketCandleReconciliation = readMarketCandleReconciliationConfig(env);
  const limitOrderMatching = readLimitOrderMatchingConfig(env);
  const dailySnapshotEnabled = parseBooleanEnv(
    env.SCHEDULER_DAILY_SNAPSHOT_ENABLED,
    false,
  );
  const rankingEnabled = parseBooleanEnv(
    env.SCHEDULER_RANKING_ENABLED ?? env.ENABLE_RANKING_SCHEDULER,
    false,
  );
  const lifecycleEnabled = parseBooleanEnv(
    env.SCHEDULER_SEASON_LIFECYCLE_ENABLED ??
      env.ENABLE_SEASON_LIFECYCLE_SCHEDULER,
    false,
  );
  const settlementEnabled = parseBooleanEnv(
    env.SCHEDULER_SETTLEMENT_ENABLED ?? env.ENABLE_SEASON_SETTLEMENT_SCHEDULER,
    false,
  );
  const providerFxEnabled = parseBooleanEnv(
    env.SCHEDULER_PROVIDER_FX_ENABLED,
    false,
  );
  const providerBinanceEnabled = parseBooleanEnv(
    env.SCHEDULER_PROVIDER_BINANCE_ENABLED,
    false,
  );
  const providerKisEnabled = parseBooleanEnv(
    env.SCHEDULER_PROVIDER_KIS_ENABLED ?? env.ENABLE_PROVIDER_KIS_SCHEDULER,
    false,
  );
  const retentionEnabled = parseStrictBooleanEnv(
    env.SCHEDULER_MARKET_CANDLE_RETENTION_ENABLED,
    false,
    'SCHEDULER_MARKET_CANDLE_RETENTION_ENABLED',
  );
  const retentionDays = parseStrictIntegerEnv(
    env.MARKET_CANDLE_5M_RETENTION_DAYS,
    DEFAULT_MARKET_CANDLE_RETENTION_DAYS,
    'MARKET_CANDLE_5M_RETENTION_DAYS',
    31,
  );
  const retentionBatchSize = parseStrictIntegerEnv(
    env.MARKET_CANDLE_RETENTION_BATCH_SIZE,
    5000,
    'MARKET_CANDLE_RETENTION_BATCH_SIZE',
    1,
    10_000,
  );
  const retentionHour = parseStrictIntegerEnv(
    env.SCHEDULER_MARKET_CANDLE_RETENTION_HOUR,
    DEFAULT_RETENTION_HOUR,
    'SCHEDULER_MARKET_CANDLE_RETENTION_HOUR',
    0,
    23,
  );
  const retentionMinute = parseStrictIntegerEnv(
    env.SCHEDULER_MARKET_CANDLE_RETENTION_MINUTE,
    DEFAULT_RETENTION_MINUTE,
    'SCHEDULER_MARKET_CANDLE_RETENTION_MINUTE',
    0,
    59,
  );
  const retentionRunOnStartup = parseStrictBooleanEnv(
    env.SCHEDULER_MARKET_CANDLE_RETENTION_RUN_ON_STARTUP,
    false,
    'SCHEDULER_MARKET_CANDLE_RETENTION_RUN_ON_STARTUP',
  );
  const marketCandleSyncEnabled = parseStrictBooleanEnv(
    env.SCHEDULER_MARKET_CANDLE_SYNC_ENABLED,
    false,
    'SCHEDULER_MARKET_CANDLE_SYNC_ENABLED',
  );
  const marketCandleSyncIntervalSeconds = parsePositiveIntegerEnv(
    env.SCHEDULER_MARKET_CANDLE_SYNC_INTERVAL_SECONDS,
    DEFAULT_MARKET_CANDLE_SYNC_INTERVAL_SECONDS,
  );
  const marketCandleSyncAssetIds = parseOptionalCommaSeparatedEnv(
    env.SCHEDULER_MARKET_CANDLE_SYNC_ASSET_IDS,
  );
  const marketCandleLongSyncEnabled = parseStrictBooleanEnv(
    env.SCHEDULER_MARKET_CANDLE_LONG_SYNC_ENABLED,
    false,
    'SCHEDULER_MARKET_CANDLE_LONG_SYNC_ENABLED',
  );
  const marketCandleLongSyncIntervalSeconds = parseStrictIntegerEnv(
    env.SCHEDULER_MARKET_CANDLE_LONG_SYNC_INTERVAL_SECONDS,
    DEFAULT_MARKET_CANDLE_LONG_SYNC_INTERVAL_SECONDS,
    'SCHEDULER_MARKET_CANDLE_LONG_SYNC_INTERVAL_SECONDS',
    60,
    86_400,
  );
  const marketCandleLongSyncMarkets = parseLongSyncMarkets(
    env.SCHEDULER_MARKET_CANDLE_LONG_SYNC_MARKETS,
  );
  const futuresCandleSyncEnabled = parseStrictBooleanEnv(
    env.SCHEDULER_FUTURES_CANDLE_SYNC_ENABLED,
    false,
    'SCHEDULER_FUTURES_CANDLE_SYNC_ENABLED',
  );
  const futuresCandleSyncIntervalSeconds = parseStrictIntegerEnv(
    env.SCHEDULER_FUTURES_CANDLE_SYNC_INTERVAL_SECONDS,
    DEFAULT_FUTURES_CANDLE_SYNC_INTERVAL_SECONDS,
    'SCHEDULER_FUTURES_CANDLE_SYNC_INTERVAL_SECONDS',
    30,
    3_600,
  );

  return {
    enabled:
      parseBooleanEnv(env.SCHEDULER_ENABLED, false) ||
      // The central KRX schedule relies on the tick for its 05:00 compaction.
      parseBooleanEnv(env.KOSCOM_CENTRAL_CANDLES_ENABLED, false) ||
      dailySnapshotEnabled ||
      rankingEnabled ||
      lifecycleEnabled ||
      settlementEnabled ||
      providerFxEnabled ||
      providerBinanceEnabled ||
      providerKisEnabled ||
      retentionEnabled ||
      marketCandleSyncEnabled ||
      marketCandleLongSyncEnabled ||
      futuresCandleSyncEnabled ||
      marketCandleReconciliation.enabled ||
      limitOrderMatching.matchingEnabled,
    timezone: parseTextEnv(env.SCHEDULER_TIMEZONE, DEFAULT_TIMEZONE),
    lockTtlSeconds: parsePositiveIntegerEnv(
      env.SCHEDULER_LOCK_TTL_SECONDS,
      DEFAULT_LOCK_TTL_SECONDS,
    ),
    maxAttempts: parsePositiveIntegerEnv(
      env.SCHEDULER_MAX_ATTEMPTS,
      DEFAULT_MAX_ATTEMPTS,
    ),
    tickIntervalMs: resolveTickIntervalMs(env),
    jobs: {
      [OpsJobName.futures_liquidation]: false, // Dedicated FuturesRiskWorker dispatches.
      [OpsJobName.futures_mark_retention]: false, // Dedicated bounded retention worker.
      [OpsJobName.conditional_orders]: false, // Dedicated bounded conditional worker.
      [OpsJobName.futures_limit_matching]: false, // Dedicated bounded Futures entry worker.
      [OpsJobName.futures_last_price_retention]: false, // Dedicated bounded retention worker.
      [OpsJobName.conditional_buy_orders]: false, // Dedicated bounded conditional BUY worker.
      [OpsJobName.limit_on_close_settlement]: false, // Dedicated bounded LOC settlement worker.
      [OpsJobName.conditional_sell_orders]: false, // Dedicated bounded SELL intent worker.
      [OpsJobName.futures_conditional_entries]: false, // Dedicated bounded Futures conditional entry worker.
      [OpsJobName.asset_price_snapshot_retention]: false, // Dedicated bounded retention worker.
      [OpsJobName.futures_tp_sl_settings]: false, // Dedicated bounded Futures TP/SL worker.
      [OpsJobName.crypto_order_book_retention]: false, // Dedicated bounded retention worker.
      [OpsJobName.push_notifications]: false, // Dedicated push notification worker.
      [OpsJobName.account_deletion_cleanup]: false, // Dedicated ProfileImageCleanupWorker.
      [OpsJobName.community_photo_cleanup]: false, // Dedicated CommunityPhotoCleanupWorker.
      [OpsJobName.ad_reward_redemption]: false, // Dedicated AdMobRedemptionWorker.
      [OpsJobName.general_season_cycle]: false, // Dedicated GeneralSeasonWorker.
      [OpsJobName.friend_league_cycle]: false, // Dedicated LeagueWorker.
      [OpsJobName.provider_fx_ingest]: providerFxEnabled,
      [OpsJobName.provider_binance_ingest]: providerBinanceEnabled,
      [OpsJobName.provider_kis_ingest]: providerKisEnabled,
      [OpsJobName.daily_portfolio_snapshot]: dailySnapshotEnabled,
      [OpsJobName.season_ranking_generation]: rankingEnabled,
      [OpsJobName.season_lifecycle_transition]: lifecycleEnabled,
      [OpsJobName.season_settlement]: settlementEnabled,
      [OpsJobName.reward_marker]: parseBooleanEnv(
        env.SCHEDULER_REWARD_MARKER_ENABLED,
        false,
      ),
      [OpsJobName.market_candle_retention]: retentionEnabled,
      // Interval-scheduled incremental upkeep (opt-in). The scheduler runs
      // the SAME checkpointed Ops job the operator API triggers; manual runs
      // stay available regardless of this flag.
      [OpsJobName.market_candle_sync]: marketCandleSyncEnabled,
      [OpsJobName.market_candle_reconciliation]:
        marketCandleReconciliation.enabled,
      // Long-range completed 4h upkeep (opt-in, interval-scheduled).
      [OpsJobName.market_candle_long_sync]: marketCandleLongSyncEnabled,
      [OpsJobName.futures_candle_sync]: futuresCandleSyncEnabled,
      // Scheduler-driven limit-order matching (paths A/B). Runs on its own
      // dedicated interval, not the shared tick — see OpsSchedulerService.
      [OpsJobName.limit_order_matching]: limitOrderMatching.matchingEnabled,
      // Vestigial DB enum values from the removed EVENT-based matching layer
      // (PostgreSQL cannot drop enum values). Never scheduled.
      [OpsJobName.limit_order_matcher]: false,
      [OpsJobName.limit_order_candle_reconciliation]: false,
    },
    providerIntervalsSeconds: {
      [OpsJobName.provider_fx_ingest]: parsePositiveIntegerEnv(
        env.SCHEDULER_PROVIDER_FX_INTERVAL_SECONDS,
        DEFAULT_PROVIDER_FX_INTERVAL_SECONDS,
      ),
      [OpsJobName.provider_binance_ingest]: parsePositiveIntegerEnv(
        env.SCHEDULER_PROVIDER_BINANCE_INTERVAL_SECONDS,
        DEFAULT_PROVIDER_BINANCE_INTERVAL_SECONDS,
      ),
      [OpsJobName.provider_kis_ingest]: parsePositiveIntegerEnv(
        env.SCHEDULER_PROVIDER_KIS_INTERVAL_SECONDS,
        DEFAULT_PROVIDER_KIS_INTERVAL_SECONDS,
      ),
    },
    providerIngestionRunOnStartup: parseBooleanEnv(
      env.SCHEDULER_PROVIDER_INGESTION_RUN_ON_STARTUP,
      false,
    ),
    providerKisMaxSnapshots: resolveProviderKisMaxSnapshots(env),
    providerKisPriceIngestionMode: resolveKisPriceIngestionMode(env),
    marketCandleRetention: {
      enabled: retentionEnabled,
      retentionDays,
      batchSize: retentionBatchSize,
      hour: retentionHour,
      minute: retentionMinute,
      runOnStartup: retentionRunOnStartup,
    },
    marketCandleSync: {
      enabled: marketCandleSyncEnabled,
      intervalSeconds: marketCandleSyncIntervalSeconds,
      assetIds: marketCandleSyncAssetIds,
    },
    marketCandleLongSync: {
      enabled: marketCandleLongSyncEnabled,
      intervalSeconds: marketCandleLongSyncIntervalSeconds,
      markets: marketCandleLongSyncMarkets,
    },
    futuresCandleSync: {
      enabled: futuresCandleSyncEnabled,
      intervalSeconds: futuresCandleSyncIntervalSeconds,
    },
    marketCandleReconciliation,
    limitOrderMatchingIntervalMs: limitOrderMatching.intervalMs,
    limitOrderMatchBatchSize: limitOrderMatching.batchSize,
  };
}

function resolveProviderKisMaxSnapshots(env: NodeJS.ProcessEnv) {
  return (
    parseOptionalPositiveIntegerEnv(env.SCHEDULER_PROVIDER_KIS_MAX_SNAPSHOTS) ??
    parseOptionalPositiveIntegerEnv(env.PROVIDER_INGESTION_MAX_SNAPSHOTS) ??
    DEFAULT_PROVIDER_KIS_MAX_SNAPSHOTS
  );
}

function resolveKisPriceIngestionMode(
  env: NodeJS.ProcessEnv,
): KisPriceIngestionMode {
  const value = parseTextEnv(
    env.KIS_PRICE_INGESTION_MODE,
    DEFAULT_KIS_PRICE_INGESTION_MODE,
  )
    .trim()
    .toLowerCase();

  return value === 'rest_current_price' || value === 'websocket_trade'
    ? value
    : DEFAULT_KIS_PRICE_INGESTION_MODE;
}

function resolveTickIntervalMs(env: NodeJS.ProcessEnv) {
  const explicitMs = parseOptionalPositiveIntegerEnv(
    env.SCHEDULER_TICK_INTERVAL_MS,
  );
  if (explicitMs) {
    return explicitMs;
  }

  const intervalSeconds = parseOptionalPositiveIntegerEnv(
    env.RANKING_REFRESH_INTERVAL_SECONDS ??
      env.SEASON_SETTLEMENT_INTERVAL_SECONDS,
  );

  return intervalSeconds ? intervalSeconds * 1000 : DEFAULT_TICK_INTERVAL_MS;
}

export function getSchedulerBusinessDate(now: Date, timezone: string): string {
  const parts = getSchedulerLocalDateTime(now, timezone);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

export function getSchedulerLocalDateTime(now: Date, timezone: string) {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    throw new OpsConfigError(
      'SCHEDULER_TIMEZONE must be a valid IANA timezone.',
    );
  }
  const values = Object.fromEntries(
    formatter
      .formatToParts(now)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
  };
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function parseStrictBooleanEnv(
  value: string | undefined,
  fallback: boolean,
  name: string,
): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  throw new OpsConfigError(`${name} must be true, false, 1, or 0.`);
}

function parseStrictIntegerEnv(
  value: string | undefined,
  fallback: number,
  name: string,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
): number {
  if (value === undefined || value.trim() === '') return fallback;
  if (!/^\d+$/u.test(value.trim())) {
    throw new OpsConfigError(
      `${name} must be an integer between ${min} and ${max}.`,
    );
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new OpsConfigError(
      `${name} must be an integer between ${min} and ${max}.`,
    );
  }
  return parsed;
}

function parseBooleanEnv(value: string | undefined, fallback: boolean) {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') {
    return true;
  }

  if (normalized === 'false' || normalized === '0') {
    return false;
  }

  return fallback;
}

function parseTextEnv(value: string | undefined, fallback: string) {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }

  return value.trim();
}

function parseLongSyncMarkets(value: string | undefined): LongSyncMarket[] {
  const raw = value?.trim();
  if (!raw) return [...LONG_SYNC_MARKETS];
  const markets = [
    ...new Set(
      raw
        .split(',')
        .map((item) => item.trim().toLowerCase())
        .filter((item) => item.length > 0),
    ),
  ];
  if (
    markets.length === 0 ||
    markets.some(
      (market) =>
        !(LONG_SYNC_ACCEPTED_MARKETS as readonly string[]).includes(market),
    )
  ) {
    // @diagnosticSurface internal: Scheduler configuration guard; the message names only the public env key.
    throw new OpsConfigError(
      'SCHEDULER_MARKET_CANDLE_LONG_SYNC_MARKETS must be a comma list of spot, krx, us.',
    );
  }
  return markets as LongSyncMarket[];
}

function parseOptionalCommaSeparatedEnv(
  value: string | undefined,
): string[] | undefined {
  if (value === undefined || value.trim() === '') {
    return undefined;
  }

  const values = [
    ...new Set(value.split(',').map((entry) => entry.trim())),
  ].filter((entry) => entry !== '');
  return values.length > 0 ? values : undefined;
}

function parsePositiveIntegerEnv(value: string | undefined, fallback: number) {
  return parseOptionalPositiveIntegerEnv(value) ?? fallback;
}

function parseOptionalPositiveIntegerEnv(value: string | undefined) {
  if (value === undefined || value.trim() === '') {
    return undefined;
  }

  const parsed = Number(value.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return undefined;
  }

  return parsed;
}
