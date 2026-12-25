import {
  describeDatabaseTarget,
  mergeRuntimeEnv,
  type EnvMap,
} from './load-runtime-env';

/**
 * The environment of the local general-season test (docs/local-season-test.md).
 *
 * backend/.env.local may point at the Render database and switch every market
 * provider on, and both ConfigModule and loadRuntimeEnv() fill whatever the
 * process lacks from it. So nothing is left for them to fill: every key any env
 * file defines is present here — kept on purpose, pinned, or empty.
 */

export const TEST_COINS = [
  'BTC',
  'ETH',
  'XRP',
  'SOL',
  'DOGE',
  'ADA',
  'BNB',
  'AVAX',
  'LINK',
  'SUI',
] as const;
export const TEST_SYMBOLS = TEST_COINS.map((coin) => `${coin}USDT`);

/** Read from the env files as they are: local JWT signing and the FX keys. */
const KEPT_FILE_KEYS: ReadonlySet<string> = new Set([
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'JWT_ACCESS_TTL',
  'JWT_ACCESS_EXPIRES_IN',
  'JWT_REFRESH_EXPIRES_IN',
  'REFRESH_TOKEN_TTL',
  'EXCHANGE_RATE_API_KEY',
  'EXCHANGE_RATE_API_BASE_URL',
  'KOREA_EXIM_EXCHANGE_AUTH_KEY',
  'KOREA_EXIM_EXCHANGE_BASE_URL',
  'KOREA_EXIM_EXCHANGE_DATA',
  'KOREA_EXIM_EXCHANGE_LOOKBACK_DAYS',
]);

/** Of the calling shell only what running a program needs; no app setting. */
const SHELL_KEYS =
  /^(PATH|HOME|USER|LOGNAME|SHELL|TERM|COLORTERM|LANG|LC_.+|TMPDIR|DISPLAY|WAYLAND_DISPLAY|BROWSER|WSL_.+|DOCKER_.+|NVM_.+|PNPM_HOME|FORCE_COLOR|NO_COLOR)$/u;

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function loopbackUrl(name: string, value: string | undefined): string {
  let host = '';
  try {
    host = new URL(value ?? '').hostname;
  } catch {
    // Reported below without echoing the value.
  }
  if (!value || !LOOPBACK.has(host))
    throw new Error(
      `backend/.env.development의 ${name}이(가) 이 컴퓨터(loopback)를 가리키지 않습니다. 실행하지 않습니다.`,
    );
  return value;
}

/** Throws anywhere but on a developer's own machine. */
export function assertLocalMachine(env: EnvMap): void {
  if (env.NODE_ENV === 'production' || env.RENDER || env.CI)
    throw new Error(
      '로컬 시즌 테스트 도구는 개발용 컴퓨터에서만 실행할 수 있습니다.',
    );
}

export function buildLocalSeasonEnv(
  shell: EnvMap,
  files: {
    local: Record<string, string>;
    development: Record<string, string>;
    base: Record<string, string>;
  },
): Record<string, string> {
  assertLocalMachine(shell);
  // Only .env.development names the local servers: never the shell, never
  // .env.local.
  const databaseUrl = loopbackUrl(
    'DATABASE_URL',
    files.development.DATABASE_URL,
  );
  const redisUrl = loopbackUrl('REDIS_URL', files.development.REDIS_URL);
  if (describeDatabaseTarget(databaseUrl)?.database !== 'trading_app')
    throw new Error(
      '로컬 DB 이름이 trading_app이 아닙니다. 실행하지 않습니다.',
    );

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(shell))
    if (value !== undefined && SHELL_KEYS.test(key)) env[key] = value;
  const merged = mergeRuntimeEnv({}, [
    files.local,
    files.development,
    files.base,
  ]);
  for (const [key, value] of Object.entries(merged))
    env[key] = KEPT_FILE_KEYS.has(key) ? value : '';

  return {
    ...env,
    NODE_ENV: 'development',
    PORT: '3000',
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,

    PROVIDER_INGESTION_ENABLED: 'true',
    // Binance Spot: one public WebSocket for the ten coins, no REST polling.
    BINANCE_PUBLIC_MARKET_DATA_ENABLED: 'true',
    BINANCE_WEBSOCKET_STREAMING_ENABLED: 'true',
    BINANCE_CRYPTO_SYMBOLS: TEST_SYMBOLS.join(','),
    BINANCE_WS_MARKET_DATA_BASE_URL: 'wss://data-stream.binance.vision',
    SCHEDULER_PROVIDER_BINANCE_ENABLED: 'false',
    CANDLE_LIVE_STREAMING_ENABLED: 'false',
    // USD/KRW: hourly, inside the two-hour valuation freshness; orders and FX
    // refresh it themselves.
    EXCHANGE_RATE_API_ENABLED: String(Boolean(env.EXCHANGE_RATE_API_KEY)),
    KOREA_EXIM_EXCHANGE_ENABLED: String(
      Boolean(env.KOREA_EXIM_EXCHANGE_AUTH_KEY),
    ),
    SCHEDULER_PROVIDER_FX_ENABLED: 'true',
    SCHEDULER_PROVIDER_FX_INTERVAL_SECONDS: '3600',
    SCHEDULER_PROVIDER_INGESTION_RUN_ON_STARTUP: 'true',

    // Everything else that would call out or notify anyone.
    KIS_MARKET_DATA_ENABLED: 'false',
    KIS_WEBSOCKET_STREAMING_ENABLED: 'false',
    SCHEDULER_PROVIDER_KIS_ENABLED: 'false',
    KOSCOM_MARKET_DATA_ENABLED: 'false',
    KOSCOM_POLLING_ENABLED: 'false',
    TIINGO_ENABLED: 'false',
    TIINGO_WS_ENABLED: 'false',
    SCHEDULER_MARKET_CANDLE_SYNC_ENABLED: 'false',
    FUTURES_TRADING_ENABLED: 'false',
    FUTURES_MARK_INGESTION_ENABLED: 'false',
    FUTURES_LAST_PRICE_INGESTION_ENABLED: 'false',
    FUTURES_MARKET_DATA_STREAMING_ENABLED: 'false',
    PUSH_NOTIFICATIONS_ENABLED: 'false',
    RESEND_API_KEY: '',
    EMAIL_FROM: '',
    EMAIL_VERIFICATION_SECRET: '',
  };
}
