jest.mock('../../generated/prisma/client', () => {
  const { Decimal } = jest.requireActual<
    typeof import('@prisma/client/runtime/client')
  >('@prisma/client/runtime/client');
  return {
    AssetPriceSourceType: { provider_api: 'provider_api' },
    AssetType: { domestic_stock: 'domestic_stock', us_stock: 'us_stock' },
    CurrencyCode: { USD: 'USD', KRW: 'KRW' },
    FxRateSourceType: {
      provider_api: 'provider_api',
      admin_manual: 'admin_manual',
    },
    Prisma: { Decimal },
    PrismaClient: class PrismaClient {},
  };
});

import { Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { ProviderHttpError } from '../provider.types';
import { usdKrwCollectionStatus } from '../usd-krw-collection-status';
import { parseTiingoFxQuote } from './tiingo-fx.parser';
import { TiingoFxService } from './tiingo-fx.service';

const NOW = new Date('2026-12-22T15:00:00Z');
const TOKEN = 'secret-token';
const payload = (patch: Record<string, unknown> = {}) => [
  {
    ticker: 'usdkrw',
    quoteTimestamp: '2026-12-22T14:59:58.000000+00:00',
    bidPrice: 1332.03,
    bidSize: 1000000,
    askPrice: 1332.58,
    askSize: 1000000,
    midPrice: 1332.305,
    ...patch,
  },
];
const quoteAt = (ms: number, mid = 1332.305) =>
  payload({
    quoteTimestamp: new Date(ms).toISOString(),
    bidPrice: mid - 0.2,
    askPrice: mid + 0.2,
    midPrice: mid,
  });

type Stored = {
  sourceName: string;
  effectiveAt: Date;
  capturedAt: Date;
  rate: Prisma.Decimal;
};

function setup(rows: Stored[] = []) {
  const prisma = {
    fxRateSnapshot: {
      findFirst: jest.fn(({ where }: { where: { sourceName: string } }) =>
        Promise.resolve(
          rows
            .filter(({ sourceName }) => sourceName === where.sourceName)
            .sort((a, b) => b.effectiveAt.getTime() - a.effectiveAt.getTime())
            .at(0) ?? null,
        ),
      ),
      create: jest.fn(({ data }: { data: Stored & { rate: unknown } }) => {
        rows.push({ ...data, rate: new Prisma.Decimal(String(data.rate)) });
        return Promise.resolve({ id: String(rows.length) });
      }),
    },
  };
  const getJson = jest.fn<
    Promise<{ json: unknown; receivedAt: Date }>,
    [string, { headers: Record<string, string> }]
  >();
  const redis = { publish: jest.fn().mockResolvedValue(1) };
  const service = new TiingoFxService(
    prisma as never,
    { getJson } as never,
    {
      getConfig: () => ({
        token: TOKEN,
        restBaseUrl: 'https://api.tiingo.com',
        httpTimeoutMs: 5000,
      }),
    } as never,
    redis as never,
  );
  const respond = (json: unknown) =>
    getJson.mockImplementationOnce(() =>
      Promise.resolve({ json, receivedAt: new Date() }),
    );
  return { service, rows, prisma, getJson, redis, respond };
}
const stored = (
  sourceName: string,
  effectiveAt: Date,
  rate = '1332',
): Stored => ({
  sourceName,
  effectiveAt,
  capturedAt: effectiveAt,
  rate: new Prisma.Decimal(rate),
});

describe('parseTiingoFxQuote', () => {
  it('reads the mid price and the market quote time', () => {
    const result = parseTiingoFxQuote(payload(), NOW);
    expect('quote' in result && result.quote.rate.toFixed(8)).toBe(
      '1332.30500000',
    );
    expect('quote' in result && result.quote.quotedAt.toISOString()).toBe(
      '2026-12-22T14:59:58.000Z',
    );
  });

  it.each([
    [{}, 'TIINGO_FX_MALFORMED_RESPONSE'],
    [null, 'TIINGO_FX_MALFORMED_RESPONSE'],
    [[], 'TIINGO_FX_EMPTY_RESPONSE'],
    [[null], 'TIINGO_FX_MALFORMED_RESPONSE'],
    [[...payload(), ...payload()], 'TIINGO_FX_MALFORMED_RESPONSE'],
    [payload({ ticker: 'eurusd' }), 'TIINGO_FX_TICKER_MISMATCH'],
    [payload({ ticker: null }), 'TIINGO_FX_TICKER_MISMATCH'],
    [payload({ quoteTimestamp: null }), 'TIINGO_FX_INVALID_TIMESTAMP'],
    [payload({ quoteTimestamp: 'soon' }), 'TIINGO_FX_INVALID_TIMESTAMP'],
    [
      payload({ quoteTimestamp: '2026-12-22T14:59:58' }),
      'TIINGO_FX_INVALID_TIMESTAMP',
    ],
    [
      payload({ quoteTimestamp: '2026-12-22T15:00:06Z' }),
      'TIINGO_FX_FUTURE_TIMESTAMP',
    ],
    [payload({ midPrice: null }), 'TIINGO_FX_INVALID_PRICE'],
    [payload({ midPrice: '1332.3' }), 'TIINGO_FX_INVALID_PRICE'],
    [payload({ midPrice: 0 }), 'TIINGO_FX_INVALID_PRICE'],
    [payload({ midPrice: -1 }), 'TIINGO_FX_INVALID_PRICE'],
    [payload({ midPrice: Infinity }), 'TIINGO_FX_INVALID_PRICE'],
    [payload({ bidPrice: null }), 'TIINGO_FX_INVALID_PRICE'],
    [payload({ bidPrice: 1333 }), 'TIINGO_FX_INVALID_SPREAD'],
    [payload({ midPrice: 1400 }), 'TIINGO_FX_INVALID_SPREAD'],
    [
      payload({ bidPrice: 1300, askPrice: 1400, midPrice: 1350 }),
      'TIINGO_FX_INVALID_SPREAD',
    ],
  ])('refuses %j as %s', (json, error) => {
    expect(parseTiingoFxQuote(json, NOW)).toEqual({ error });
  });

  it('never dates a quote after its receipt within the tolerated clock skew', () => {
    const result = parseTiingoFxQuote(
      payload({ quoteTimestamp: '2026-12-22T15:00:03Z' }),
      NOW,
    );
    expect('quote' in result && result.quote.quotedAt).toEqual(NOW);
  });
});

describe('TiingoFxService', () => {
  const env = process.env;
  let warn: jest.SpyInstance;
  beforeEach(() => {
    process.env = {
      ...env,
      TIINGO_FX_ENABLED: 'true',
      PROVIDER_INGESTION_ENABLED: 'true',
    };
    jest.useFakeTimers().setSystemTime(NOW);
    usdKrwCollectionStatus.reset();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });
  afterEach(() => {
    process.env = env;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  const advance = (seconds: number) =>
    jest.setSystemTime(Date.now() + seconds * 1000);

  it('stores source time and receive time apart, with the key only in the header', async () => {
    const f = setup();
    f.respond(payload());
    expect(await f.service.poll()).toBe('stored');
    const [url, options] = f.getJson.mock.calls[0];
    expect(url).toBe('https://api.tiingo.com/tiingo/fx/usdkrw/top');
    expect(options.headers.Authorization).toBe(`Token ${TOKEN}`);
    const { data } = f.prisma.fxRateSnapshot.create.mock.calls[0][0];
    expect(data).toMatchObject({
      sourceName: 'tiingo_fx_usdkrw',
      sourceType: 'provider_api',
      effectiveAt: new Date('2026-12-22T14:59:58Z'),
      sourceTimestamp: new Date('2026-12-22T14:59:58Z'),
      capturedAt: NOW,
      rawPayloadJson: { bid: '1332.03', ask: '1332.58' },
    });
    expect(JSON.stringify(data)).not.toContain(TOKEN);
    expect(f.redis.publish).toHaveBeenCalledTimes(1);
  });

  it('does not store or refresh the same or an older quote, and stores the same price with a new time', async () => {
    const f = setup();
    f.respond(payload());
    await f.service.poll();
    advance(30);
    f.respond(payload());
    expect(await f.service.poll()).toBe('unchanged');
    f.respond(payload({ quoteTimestamp: '2026-12-22T14:59:00Z' }));
    expect(await f.service.poll()).toBe('out_of_order');
    expect(f.rows).toHaveLength(1);
    f.respond(quoteAt(Date.now() - 1000));
    expect(await f.service.poll()).toBe('stored');
    expect(f.rows).toHaveLength(2);
    // The rate did not change: clients need no signal.
    expect(f.redis.publish).toHaveBeenCalledTimes(1);
  });

  it('accepts a real large move after three consistent quotes, and drops a single bad one', async () => {
    const f = setup([
      stored('tiingo_fx_usdkrw', new Date(NOW.getTime() - 30_000)),
    ]);
    f.respond(quoteAt(Date.now() - 1000, 1400));
    expect(await f.service.poll()).toBe('confirming');
    advance(10);
    f.respond(quoteAt(Date.now() - 1000, 1333));
    expect(await f.service.poll()).toBe('stored');
    expect(f.service.isConfirming()).toBe(false);

    const outcomes: string[] = [];
    for (const mid of [1400, 1401, 1402]) {
      advance(10);
      f.respond(quoteAt(Date.now() - 1000, mid));
      outcomes.push(await f.service.poll());
    }
    expect(outcomes).toEqual(['confirming', 'confirming', 'stored']);
    expect(f.rows.at(-1)?.rate.toNumber()).toBe(1402);
  });

  it('does not count a repeated quote as confirmation, and restarts when quotes disagree', async () => {
    const f = setup([
      stored('tiingo_fx_usdkrw', new Date(NOW.getTime() - 30_000)),
    ]);
    const same = quoteAt(Date.now() - 1000, 1400);
    const outcomes: string[] = [];
    for (const json of [same, same, same, same]) {
      f.respond(json);
      outcomes.push(await f.service.poll());
    }
    expect(new Set(outcomes)).toEqual(new Set(['confirming']));
    advance(10);
    f.respond(quoteAt(Date.now(), 1600));
    expect(await f.service.poll()).toBe('confirming');
    advance(10);
    f.respond(quoteAt(Date.now(), 1600));
    expect(await f.service.poll()).toBe('confirming');
    expect(f.rows).toHaveLength(1);
  });

  it('returns after a 3-minute outage only on three fresh quotes and records lastRecoveredAt', async () => {
    const f = setup([
      stored('tiingo_fx_usdkrw', new Date(NOW.getTime() - 181_000)),
    ]);
    // Newer than the stored one, but itself minutes old: not a recovery.
    f.respond(quoteAt(Date.now() - 120_000));
    expect(await f.service.poll()).toBe('confirming');
    expect(f.service.isConfirming()).toBe(false);
    const outcomes: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      advance(10);
      f.respond(quoteAt(Date.now() - 1000));
      outcomes.push(await f.service.poll());
    }
    expect(outcomes).toEqual(['confirming', 'confirming', 'stored']);
    expect(usdKrwCollectionStatus.read().tiingo.lastRecoveredAt).not.toBeNull();
  });

  it('recovers immediately on a transient interruption (<= 3 min) without flapping', async () => {
    const f = setup([
      stored('tiingo_fx_usdkrw', new Date(NOW.getTime() - 120_000)),
    ]);
    f.respond(quoteAt(Date.now() - 1000, 1333));
    expect(await f.service.poll()).toBe('stored');
    expect(f.service.isConfirming()).toBe(false);
  });

  it('ignores quotes timestamped strictly after an official market close, while accepting the exact close', async () => {
    jest.setSystemTime(new Date('2026-12-19T12:00:00Z'));
    const f = setup();
    // Saturday noon: strictly inside the weekend closure.
    f.respond(quoteAt(Date.parse('2026-12-19T11:59:50Z'), 1333));
    expect(await f.service.poll()).toBe('market_closed');
    expect(f.rows).toHaveLength(0);

    // Exact Friday 17:00:00 EST (22:00:00Z) close quote is accepted.
    f.respond(quoteAt(Date.parse('2026-12-18T22:00:00Z'), 1333));
    expect(await f.service.poll()).toBe('stored');
    expect(f.rows).toHaveLength(1);
  });

  it('checks the very first quote against the latest Korea EXIM notice', async () => {
    const f = setup([
      stored(
        'korea_exim_exchange_rate',
        new Date('2026-12-21T15:00:00Z'),
        '1500',
      ),
    ]);
    f.respond(payload());
    expect(await f.service.poll()).toBe('confirming');
  });

  it('honors Retry-After and does not request before it', async () => {
    const f = setup();
    f.getJson.mockRejectedValueOnce(
      new ProviderHttpError(
        'tiingo_fx_usdkrw',
        'PROVIDER_HTTP_ERROR',
        'x',
        undefined,
        429,
        undefined,
        180_000,
      ),
    );
    expect(await f.service.poll()).toBe('failed');
    advance(179);
    expect(await f.service.poll()).toBe('cooldown');
    expect(await f.service.refresh()).toBe('cooldown');
    expect(f.getJson).toHaveBeenCalledTimes(1);
    advance(1);
    f.respond(quoteAt(Date.now() - 1000));
    expect(await f.service.poll()).toBe('stored');
  });

  it.each([
    [401, 600],
    [403, 600],
    [429, 60],
    [500, 10],
  ])('waits after HTTP %i for %i s', async (status, seconds) => {
    const f = setup();
    f.getJson.mockRejectedValue(
      new ProviderHttpError(
        'tiingo_fx_usdkrw',
        'PROVIDER_HTTP_ERROR',
        'x',
        undefined,
        status,
      ),
    );
    await f.service.poll();
    advance(seconds - 1);
    expect(await f.service.poll()).toBe('cooldown');
    advance(1);
    expect(await f.service.poll()).toBe('failed');
  });

  it('records the exact cause and logs an outage without flooding', async () => {
    const f = setup();
    f.getJson.mockRejectedValue(
      new ProviderHttpError(
        'tiingo_fx_usdkrw',
        'PROVIDER_REQUEST_FAILED',
        'raw text',
        undefined,
        undefined,
        { category: 'dns', cause: 'ENOTFOUND' },
      ),
    );
    for (let i = 0; i < 20; i += 1) {
      await f.service.poll();
      advance(121);
    }
    expect(f.getJson).toHaveBeenCalledTimes(20);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(usdKrwCollectionStatus.read().tiingo).toMatchObject({
      consecutiveFailures: 20,
      lastFailure: {
        code: 'PROVIDER_REQUEST_FAILED',
        category: 'dns',
        cause: 'ENOTFOUND',
        httpStatus: null,
      },
    });
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/raw text|secret/u);
    expect(f.rows).toHaveLength(0);
  });

  it('shares one request among concurrent callers and spaces on-demand reads', async () => {
    const f = setup();
    f.respond(payload());
    const results = await Promise.all(
      Array.from({ length: 50 }, () => f.service.refresh()),
    );
    expect(new Set(results)).toEqual(new Set(['stored']));
    expect(await f.service.refresh()).toBe('cooldown');
    expect(f.getJson).toHaveBeenCalledTimes(1);
  });

  it('accepts delayed valid pre-close delivery, ignores closed duplicates, and requires 3-quote recovery on reopen after pre-close outage', async () => {
    // 1. Pre-close outage (last quote 21:50Z before 22:00Z close).
    const f = setup([
      {
        sourceName: 'tiingo_fx_usdkrw',
        rate: new Prisma.Decimal('1400'),
        effectiveAt: new Date('2026-12-18T21:50:00.000Z'),
        capturedAt: new Date('2026-12-18T21:50:01.000Z'),
      },
    ]);
    // Duplicate during closure is ignored ('unchanged').
    jest.setSystemTime(new Date('2026-12-18T22:02:00.000Z'));
    f.respond(quoteAt(Date.parse('2026-12-18T21:50:00.000Z'), 1400));
    expect(await f.service.poll()).toBe('unchanged');
    expect(f.rows).toHaveLength(1);

    // Delayed delivery after close of genuine pre-close quote (21:58:30Z) is stored cleanly.
    jest.setSystemTime(new Date('2026-12-18T22:04:00.000Z'));
    f.respond(quoteAt(Date.parse('2026-12-18T21:58:30.000Z'), 1400.5));
    expect(await f.service.poll()).toBe('stored');
    expect(f.rows).toHaveLength(2);

    // 2. Separate fixture where NO valid closing quote ever arrived (only 21:50Z pre-close outage):
    // when market reopens Monday 01:02Z (even inside 15m reopen grace!), recovery STILL requires 3 quotes!
    const preCloseOutage = setup([
      {
        sourceName: 'tiingo_fx_usdkrw',
        rate: new Prisma.Decimal('1400'),
        effectiveAt: new Date('2026-12-18T21:50:00.000Z'),
        capturedAt: new Date('2026-12-18T21:50:01.000Z'),
      },
    ]);
    const outcomes: string[] = [];
    for (const sec of [0, 10, 20]) {
      const nowMs = Date.parse('2026-12-21T01:02:00.000Z') + sec * 1000;
      jest.setSystemTime(new Date(nowMs));
      preCloseOutage.respond(quoteAt(nowMs, 1401));
      outcomes.push(await preCloseOutage.service.poll());
    }
    expect(outcomes).toEqual(['confirming', 'confirming', 'stored']);
  });

  it('makes no request while switched off', async () => {
    const f = setup();
    process.env.TIINGO_FX_ENABLED = 'false';
    expect(await f.service.poll()).toBe('disabled');
    process.env.TIINGO_FX_ENABLED = 'true';
    process.env.PROVIDER_INGESTION_ENABLED = 'false';
    expect(await f.service.poll()).toBe('failed');
    expect(f.getJson).not.toHaveBeenCalled();
    expect(usdKrwCollectionStatus.read().tiingo.lastFailure?.code).toBe(
      'PROVIDER_INGESTION_DISABLED',
    );
  });
});
