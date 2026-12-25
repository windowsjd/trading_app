import { validateEnv } from './env-validation';

const DATABASE_URL = 'postgresql://user:pw@localhost:5432/db?schema=public';
const REDIS_URL = 'redis://localhost:6379';

/** Everything off: the documented production default. */
const BASE = { DATABASE_URL, REDIS_URL } as Record<string, unknown>;

describe('validateEnv limit-order flags', () => {
  it('accepts a deployment with the limit-order flag absent', () => {
    // The default posture: flag off, nothing required.
    expect(() => validateEnv({ ...BASE })).not.toThrow();
    expect(() => validateEnv({})).not.toThrow();
  });

  it('rejects a typo in LIMIT_ORDER_ENABLED instead of reading it as off', () => {
    // Silently disabling a flag the operator believed they had set is exactly
    // the failure this guards against.
    for (const value of ['yes', 'enabled', 'tru', '', 'off']) {
      expect(() =>
        validateEnv({ ...BASE, LIMIT_ORDER_ENABLED: value }),
      ).toThrow();
    }
  });

  it.each(['true', 'false', '1', '0', ' TRUE ', 'False'])(
    'accepts the boolean spelling %s',
    (value) => {
      expect(() =>
        validateEnv({ ...BASE, LIMIT_ORDER_ENABLED: value }),
      ).not.toThrow();
    },
  );

  it('registration does not require Redis: the flag alone never demands infrastructure', () => {
    // Limit-order registration completes against PostgreSQL alone; enabling
    // the feature without REDIS_URL must boot.
    expect(() =>
      validateEnv({ DATABASE_URL, LIMIT_ORDER_ENABLED: 'true' }),
    ).not.toThrow();
  });
});

describe('validateEnv general FX fee', () => {
  it('accepts the documented default and valid explicit values', () => {
    expect(() => validateEnv({ ...BASE })).not.toThrow();
    expect(() =>
      validateEnv({ ...BASE, GENERAL_FX_FEE_RATE: '0.001000' }),
    ).not.toThrow();
  });

  it.each(['', '-0.1', '1.000001', '0.1234567', 'NaN'])(
    'fails startup for invalid GENERAL_FX_FEE_RATE=%j',
    (value) => {
      expect(() =>
        validateEnv({ ...BASE, GENERAL_FX_FEE_RATE: value }),
      ).toThrow(/GENERAL_FX_FEE_RATE/u);
    },
  );
});

describe('validateEnv guest market data', () => {
  it.each([
    undefined,
    '',
    ' ',
    'crypto',
    'crypto, us_stock',
    'domestic_stock,us_stock,crypto',
    'crypto_futures',
    'domestic_stock,us_stock,crypto,crypto_futures',
    'none',
  ])('boots with GUEST_MARKET_DATA_ASSET_TYPES=%j', (value) => {
    expect(() =>
      validateEnv({ ...BASE, GUEST_MARKET_DATA_ASSET_TYPES: value }),
    ).not.toThrow();
  });

  it.each([
    'CRYPTO',
    'cryto',
    'crypto,crypto',
    'crypto,',
    'all',
    'futures',
    'crypto_futures,crypto_futures',
    'none,crypto',
  ])('fails startup for GUEST_MARKET_DATA_ASSET_TYPES=%j', (value) => {
    expect(() =>
      validateEnv({ ...BASE, GUEST_MARKET_DATA_ASSET_TYPES: value }),
    ).toThrow(/GUEST_MARKET_DATA_ASSET_TYPES/u);
  });
});

describe('validateEnv rewarded ads (AdMob, 2026-11-07)', () => {
  const ADS = {
    ...BASE,
    AD_REWARD_ENABLED: 'true',
    AD_REWARD_PROVIDER: 'admob',
    AD_REWARD_AMOUNT_KRW: '5000000',
    AD_REWARD_DAILY_MAX_COUNT: 'unlimited',
    AD_REWARD_DAILY_MAX_AMOUNT_KRW: 'unlimited',
    AD_REWARD_COOLDOWN_SECONDS: '0',
    AD_REWARD_DAY_TIME_ZONE: 'Asia/Seoul',
  };
  const ANDROID = 'ca-app-pub-7899930948413451/3165650506';
  const IOS = 'ca-app-pub-7899930948413451/8170740188';

  it('boots the product configuration with one or both rewarded units', () => {
    expect(() =>
      validateEnv({
        ...ADS,
        ADMOB_REWARDED_AD_UNIT_ID_ANDROID: ANDROID,
        ADMOB_REWARDED_AD_UNIT_ID_IOS: IOS,
      }),
    ).not.toThrow();
    expect(() =>
      validateEnv({ ...ADS, ADMOB_REWARDED_AD_UNIT_ID_IOS: IOS }),
    ).not.toThrow();
  });

  it('refuses AdMob without a rewarded unit: no callback could ever confirm an ad', () => {
    expect(() => validateEnv({ ...ADS })).toThrow(
      /ADMOB_REWARDED_AD_UNIT_ID_ANDROID/u,
    );
  });

  it('refuses a malformed unit even while ads are off (never read as "no unit")', () => {
    expect(() =>
      validateEnv({
        ...BASE,
        ADMOB_REWARDED_AD_UNIT_ID_ANDROID:
          'ca-app-pub-7899930948413451~9002185139',
      }),
    ).toThrow(/ADMOB_REWARDED_AD_UNIT_ID_ANDROID/u);
    expect(() => validateEnv({ ...BASE })).not.toThrow();
  });
});

describe('validateEnv Tiingo USD/KRW (2026-12-26)', () => {
  it('is off by default and needs the token only when enabled', () => {
    expect(() => validateEnv({ ...BASE })).not.toThrow();
    expect(() =>
      validateEnv({ ...BASE, TIINGO_FX_ENABLED: 'false' }),
    ).not.toThrow();
    expect(() => validateEnv({ ...BASE, TIINGO_FX_ENABLED: 'true' })).toThrow(
      'TIINGO_API_TOKEN',
    );
    // Independent of the US-equity switch.
    expect(() =>
      validateEnv({
        ...BASE,
        TIINGO_FX_ENABLED: 'true',
        TIINGO_API_TOKEN: 'secret-token',
        TIINGO_ENABLED: 'false',
      }),
    ).not.toThrow();
  });

  it('refuses a value that is not a boolean', () => {
    expect(() => validateEnv({ ...BASE, TIINGO_FX_ENABLED: 'yes' })).toThrow(
      'TIINGO_FX_ENABLED',
    );
  });
});
