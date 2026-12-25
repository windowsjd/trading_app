import {
  readEmailAuthConfig,
  readAuthTrustProxyHops,
} from '../auth/email-auth.config';
import { readAdRewardConfig } from '../ad-rewards/ad-reward.config';
import {
  ADMOB_PROVIDER,
  assertAdMobConfigured,
  readAdMobConfig,
} from '../ad-rewards/admob.config';
import { parseLimitOrderEnabled } from '../orders/limit-order.config';
import { readLimitOrderMatchingConfig } from '../orders/limit-order-matching.config';
import { readGeneralTradeFeeRate } from '../orders/general-trading.config';
import { readLiveCandleConfig } from '../assets/live-candle.config';
import { readGeneralFxFeeRate } from '../fx/general-fx.config';
import { readProfileImageStorageConfig } from '../auth/profile-image.config';
import { validateFuturesConfig } from '../futures/futures.config';
import { futuresMarkRetentionConfig } from '../futures/futures-mark-retention.config';
import { futuresLastPriceRetentionConfig } from '../futures/futures-last-price-retention.config';
import {
  conditionalEnabled,
  legacyOcoRegistrationEnabled,
} from '../conditional/conditional.config';
import { conditionalBuyEnabled } from '../conditional/conditional-buy.config';
import {
  conditionalSellEnabled,
  independentTpSlEnabled,
} from '../conditional/conditional-sell.config';
import { readLimitOnCloseConfig } from '../orders/limit-on-close.config';
import { readUsExtendedHoursConfig } from '../orders/us-extended-hours.config';
import { readDatabaseStorageMonitorConfig } from '../ops/database-storage-monitor.config';
import { assetPriceSnapshotRetentionConfig } from '../providers/asset-price-snapshot-retention.config';
import { cryptoOrderBookHistoryConfig } from '../providers/crypto-order-book-history.config';
import { pushNotificationsConfig } from '../notifications/push-notifications.config';
import { dataRetentionConfig } from '../auth/data-retention.config';
import { readUsStockPriceProvider } from '../providers/us-stock-price-provider.config';
import { readTiingoConfig } from '../providers/tiingo/tiingo.config';
import { tiingoFxEnabled } from '../providers/usd-krw-provider.config';
import { readGuestMarketDataScopes } from '../assets/guest-market-data.config';

/**
 * Central startup validation for environment variables whose misconfiguration
 * would otherwise be silent.
 *
 * Wired into `ConfigModule.forRoot({ validate })` in app.module.ts, so a
 * rejected value aborts bootstrap instead of letting the process run with a
 * meaning the operator did not intend. Each variable keeps ONE parser, owned
 * by its feature module and reused at runtime — never a second, more
 * forgiving parser inside a service method.
 *
 * Scope note: only variables with a strict, enumerable domain belong here.
 * The many optional provider/scheduler settings keep their existing per-module
 * defaults; this is not a place to make previously optional configuration
 * mandatory.
 */
export function validateEnv(
  config: Record<string, unknown>,
): Record<string, unknown> {
  const errors: string[] = [];
  const env = toEnv(config);

  // LIMIT_ORDER_ENABLED: absent → false; otherwise exactly true/false/1/0
  // (trim + case-insensitive). Anything else is a boot failure, so a typo can
  // never be mistaken for a deliberate "off".
  const limitOrderEnabled = collect(errors, () =>
    parseLimitOrderEnabled(readOptionalString(config.LIMIT_ORDER_ENABLED)),
  );

  // SCHEDULER_LIMIT_ORDER_MATCHING_ENABLED + the matching interval / batch /
  // lookback are strictly validated by their own parser. The parser also caps
  // the interval at half the 10s execute-freshness window, so a snapshot the
  // matcher accepts can never age past freshness before the fill commits.
  const matching = collect(errors, () => readLimitOrderMatchingConfig(env));

  collect(errors, () => readLiveCandleConfig(env));
  collect(errors, () => readGeneralTradeFeeRate(env));
  collect(errors, () => validateFuturesConfig(env));
  collect(errors, () => futuresMarkRetentionConfig(env));
  collect(errors, () => futuresLastPriceRetentionConfig(env));
  collect(errors, () => readDatabaseStorageMonitorConfig(env));
  collect(errors, () => assetPriceSnapshotRetentionConfig(env));
  collect(errors, () => cryptoOrderBookHistoryConfig(env));
  collect(errors, () => pushNotificationsConfig(env));
  collect(errors, () => dataRetentionConfig(env));
  collect(errors, () => conditionalEnabled(env));
  collect(errors, () => legacyOcoRegistrationEnabled(env));
  collect(errors, () => conditionalBuyEnabled(env));
  collect(errors, () => conditionalSellEnabled(env));
  collect(errors, () => independentTpSlEnabled(env));
  collect(errors, () => readLimitOnCloseConfig(env));
  // US_STOCK_PRICE_PROVIDER (2026-10-17): `tiingo` moves every US financial
  // workflow to Tiingo's persisted snapshots, which only the official
  // (licensed, non-trial) Tiingo mode writes. Refuse to boot instead of
  // serving US prices from a source that is never written.
  collect(errors, () => {
    if (readUsStockPriceProvider(env) !== 'tiingo') return;
    const tiingo = readTiingoConfig(env);
    if (!tiingo.enabled || tiingo.trialMode)
      // @diagnosticSurface internal: Startup rejects a US price source that the configuration never writes.
      throw new Error(
        'US_STOCK_PRICE_PROVIDER=tiingo requires TIINGO_ENABLED=true and TIINGO_TRIAL_MODE=false with a valid Tiingo configuration',
      );
  });
  // TIINGO_FX_ENABLED (2026-12-26): Tiingo as the primary USD/KRW source.
  // Independent of TIINGO_ENABLED (US equities); it shares only the token.
  collect(errors, () => {
    if (tiingoFxEnabled(env) && !env.TIINGO_API_TOKEN?.trim())
      // @diagnosticSurface internal: Startup rejects a USD/KRW source that has no credential.
      throw new Error('TIINGO_FX_ENABLED=true requires TIINGO_API_TOKEN');
  });
  // US_STOCK_EXTENDED_HOURS_* (2026-11-10): strict switches; prices need
  // the Tiingo provider, extended limit fills need extended prices.
  const extendedHours = collect(errors, () => readUsExtendedHoursConfig(env));
  collect(errors, () => readGeneralFxFeeRate(env));
  // GUEST_MARKET_DATA_ASSET_TYPES (2026-10-30): the market data a signed-out
  // visitor may read. Unset is every market, `none` is nothing; an unknown
  // value never boots.
  collect(errors, () => readGuestMarketDataScopes(env));
  collect(errors, () => readProfileImageStorageConfig(config));
  collect(errors, () => readEmailAuthConfig(config));
  collect(errors, () => readAuthTrustProxyHops(config.AUTH_TRUST_PROXY_HOPS));

  // AD_REWARD_*: absent → disabled, which is a complete valid state. With
  // AD_REWARD_ENABLED=true every operational value (provider, amount, daily
  // count/amount caps, cooldown, day timezone) is REQUIRED and strictly
  // validated — none of them has a product default, so a missing or
  // nonsensical value refuses to boot rather than paying out a number nobody
  // decided.
  const adReward = collect(errors, () => readAdRewardConfig(env));
  // ADMOB_REWARDED_AD_UNIT_ID_*: validated whenever set; with ads enabled and
  // AD_REWARD_PROVIDER=admob at least one is required (2026-11-07).
  collect(errors, () => readAdMobConfig(env));
  if (adReward) collect(errors, () => assertAdMobConfigured(adReward, env));

  if (errors.length > 0) {
    throw new Error(
      `Invalid environment configuration:\n- ${errors.join('\n- ')}`,
    );
  }

  // Questionable-but-valid operational combo, surfaced as a warning (never a
  // boot failure): matching is ON while new limit registration is OFF. New
  // orders are blocked but any ALREADY-submitted limit orders keep filling — a
  // legitimate "drain" state, so it is allowed and merely flagged.
  if (matching?.matchingEnabled && limitOrderEnabled === false) {
    console.warn(
      JSON.stringify({
        event: 'limit_order_matching_without_registration',
        message:
          'SCHEDULER_LIMIT_ORDER_MATCHING_ENABLED=true while LIMIT_ORDER_ENABLED=false: no new limit orders can be registered, but existing submitted orders will still be auto-filled.',
      }),
    );
  }

  // Extended-hours limit fills ride the existing matcher: with the matcher
  // off they are inert (a legitimate emergency stop of all matching), so this
  // is flagged rather than fatal.
  if (extendedHours?.limitMatchingEnabled && !matching?.matchingEnabled) {
    console.warn(
      JSON.stringify({
        event: 'us_extended_hours_limit_matching_inert',
        message:
          'US_STOCK_EXTENDED_HOURS_LIMIT_MATCHING_ENABLED=true while SCHEDULER_LIMIT_ORDER_MATCHING_ENABLED=false: no limit order is matched, in any session.',
      }),
    );
  }

  // Enabling ad rewards for a provider without a registered adapter is a
  // valid but inert state (every claim answers 503
  // AD_REWARD_PROVIDER_UNAVAILABLE), so it is flagged rather than fatal. The
  // one registered adapter is AdMob (2026-11-07).
  if (adReward?.enabled && adReward.provider !== ADMOB_PROVIDER) {
    console.warn(
      JSON.stringify({
        event: 'ad_reward_enabled',
        provider: adReward.provider,
        message: `AD_REWARD_ENABLED=true: claims are refused with AD_REWARD_PROVIDER_UNAVAILABLE; the only registered adapter is "${ADMOB_PROVIDER}".`,
      }),
    );
  }

  return config;
}

function collect<T>(errors: string[], read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
    return null;
  }
}

function toEnv(config: Record<string, unknown>): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(config).map(([key, value]) => [
      key,
      readOptionalString(value),
    ]),
  ) as NodeJS.ProcessEnv;
}

/**
 * Environment values arrive as strings, but ConfigModule types them `unknown`.
 * Anything that is not already a string is reported verbatim by the parser's
 * error message rather than being coerced through String(), which would turn
 * an object into a useless '[object Object]'.
 */
function readOptionalString(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  return typeof value === 'string' ? value : JSON.stringify(value);
}
