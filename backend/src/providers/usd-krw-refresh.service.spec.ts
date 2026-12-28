jest.mock('../generated/prisma/client', () => {
  const { Decimal } = jest.requireActual<
    typeof import('@prisma/client/runtime/client')
  >('@prisma/client/runtime/client');
  return {
    CurrencyCode: { USD: 'USD', KRW: 'KRW' },
    FxRateSourceType: {
      provider_api: 'provider_api',
      admin_manual: 'admin_manual',
    },
    Prisma: { Decimal },
    PrismaClient: class PrismaClient {},
  };
});

import { Prisma } from '../generated/prisma/client';
import { ProviderHttpError } from './provider.types';
import { UsdKrwRefreshService } from './usd-krw-refresh.service';

const now = new Date('2026-05-07T14:00:00Z');
const exim = 'korea_exim_exchange_rate';
const fallback = 'exchange_rate_api';
const row = (age: number, sourceName = exim) => ({
  id: `${sourceName}-${age}`,
  sourceName,
  sourceType: 'provider_api',
  rate: new Prisma.Decimal('1400'),
  capturedAt: new Date(now.getTime() - age * 1000),
  effectiveAt: new Date(now.getTime() - 86400000),
});
function fixture(age: number | null = 68) {
  const rows = age === null ? [] : [row(age)];
  const prisma = {
    fxRateSnapshot: {
      findMany: jest.fn(({ where }: { where: { sourceName: unknown } }) =>
        rows.filter(
          (r) =>
            typeof where.sourceName !== 'string' ||
            r.sourceName === where.sourceName,
        ),
      ),
    },
  };
  const primary = {
    ensureFreshUsdKrwSnapshot: jest.fn(async () => {
      rows.unshift(row(0));
      await Promise.resolve();
    }),
  };
  const secondary = {
    ingestUsdKrw: jest.fn(async () => {
      rows.unshift(row(0, fallback));
      return await Promise.resolve({ success: true });
    }),
  };
  const service = new UsdKrwRefreshService(
    prisma as never,
    primary as never,
    secondary as never,
  );
  return { service, prisma, rows, primary, secondary };
}
const fail = () =>
  new ProviderHttpError(
    exim,
    'PROVIDER_TIMEOUT',
    'Unsafe raw detail must not be returned',
  );

describe('UsdKrwRefreshService', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(now));
  afterEach(() => jest.useRealTimers());

  it.each([exim, fallback])(
    'reuses fresh %s with no provider call or observation write',
    async (source) => {
      const f = fixture(30);
      f.rows[0].sourceName = source;
      expect(await f.service.prepare('orders_execute')).toEqual({
        attempted: false,
        result: 'already_fresh',
        source,
      });
      expect(f.primary.ensureFreshUsdKrwSnapshot).not.toHaveBeenCalled();
      expect(f.secondary.ingestUsdKrw).not.toHaveBeenCalled();
      expect(f.rows).toHaveLength(1);
    },
  );

  it.each([68, null])(
    'recovers stale/missing (%s) evidence with Korea EXIM at the 60-second policy',
    async (age) => {
      const f = fixture(age);
      expect(await f.service.prepare('orders_execute')).toEqual({
        attempted: true,
        result: 'refreshed',
        source: exim,
      });
      expect(f.primary.ensureFreshUsdKrwSnapshot).toHaveBeenCalledWith({
        now,
        maxAgeSeconds: 60,
      });
      expect(f.secondary.ingestUsdKrw).not.toHaveBeenCalled();
      expect(f.rows[0].capturedAt).toEqual(now);
    },
  );

  it.each(['exception', 'no committed fresh observation'])(
    'falls back when EXIM produces %s',
    async (failure) => {
      const f = fixture();
      f.primary.ensureFreshUsdKrwSnapshot.mockImplementation(async () => {
        if (failure === 'exception') throw fail();
        await Promise.resolve();
      });
      expect(await f.service.prepare('orders_execute')).toEqual({
        attempted: true,
        result: 'refreshed',
        source: fallback,
      });
      expect(f.secondary.ingestUsdKrw).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps unavailable when both providers fail and returns no raw errors/rates', async () => {
    const f = fixture();
    f.primary.ensureFreshUsdKrwSnapshot.mockRejectedValue(fail());
    f.secondary.ingestUsdKrw.mockResolvedValue({ success: false });
    expect(await f.service.prepare('orders_execute')).toEqual({
      attempted: true,
      result: 'unavailable',
      source: null,
    });
    expect(f.rows).toHaveLength(1);
  });

  it('coalesces Orders and FX execution bursts in one process and clears completed work', async () => {
    const f = fixture();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.primary.ensureFreshUsdKrwSnapshot.mockImplementation(async () => {
      await gate;
      f.rows.unshift(row(0));
    });
    const requests = Array.from({ length: 30 }, (_, i) =>
      f.service.prepare(i % 2 ? 'orders_execute' : 'fx_execute'),
    );
    release();
    const results = await Promise.all(requests);
    expect(results.every((r) => r.result === 'refreshed')).toBe(true);
    expect(f.primary.ensureFreshUsdKrwSnapshot).toHaveBeenCalledTimes(1);
    expect(await f.service.prepare('fx_execute')).toMatchObject({
      attempted: false,
      result: 'already_fresh',
    });
  });

  it('does not let quote freshness satisfy execute preparation', async () => {
    const f = fixture(68);
    expect(await f.service.prepare('fx_quote')).toMatchObject({
      attempted: false,
    });
    expect(await f.service.prepare('orders_execute')).toMatchObject({
      attempted: true,
    });
  });

  it('prepares order quotes with the 300 s quote limit, shared with FX quotes, never as an execute', async () => {
    const stale = fixture(400);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    stale.primary.ensureFreshUsdKrwSnapshot.mockImplementation(async () => {
      await gate;
      stale.rows.unshift(row(0));
    });
    const requests = Array.from({ length: 20 }, (_, i) =>
      stale.service.prepare(i % 4 ? 'orders_quote' : 'fx_quote'),
    );
    release();
    const results = await Promise.all(requests);
    expect(results.every((r) => r.result === 'refreshed')).toBe(true);
    expect(stale.primary.ensureFreshUsdKrwSnapshot).toHaveBeenCalledTimes(1);
    expect(
      (
        stale.primary.ensureFreshUsdKrwSnapshot.mock.calls[0] as unknown as [
          { maxAgeSeconds: number },
        ]
      )[0].maxAgeSeconds,
    ).toBe(300);
    // 68 s old: fresh for a quote, not for an execute.
    const quoted = fixture(68);
    expect((await quoted.service.prepare('orders_quote')).attempted).toBe(
      false,
    );
    expect((await quoted.service.prepare('orders_execute')).attempted).toBe(
      true,
    );
  });

  it('propagates storage failures and releases in-flight work for a later request', async () => {
    const f = fixture();
    f.primary.ensureFreshUsdKrwSnapshot.mockRejectedValueOnce(
      new Error('DB unavailable'),
    );
    await expect(f.service.prepare('orders_execute')).rejects.toThrow(
      'DB unavailable',
    );
    expect(await f.service.prepare('orders_execute')).toMatchObject({
      result: 'refreshed',
    });
  });
});

describe('UsdKrwRefreshService with Tiingo', () => {
  const env = process.env;
  // Tuesday 10:00 New York: the FX market is open.
  const open = new Date('2026-12-22T15:00:00Z');
  const tiingoName = 'tiingo_fx_usdkrw';
  beforeEach(() => {
    process.env = { ...env, TIINGO_FX_ENABLED: 'true' };
    jest.useFakeTimers().setSystemTime(open);
  });
  afterEach(() => {
    process.env = env;
    jest.useRealTimers();
  });
  function tiingoFixture(tiingoAge: number | null, rate = '1400') {
    const rows: Array<ReturnType<typeof row>> = [];
    const add = (sourceName: string, effectiveAt: Date, value = rate) =>
      rows.unshift({
        ...row(0, sourceName),
        rate: new Prisma.Decimal(value),
        effectiveAt,
        capturedAt: effectiveAt,
      });
    if (tiingoAge !== null)
      add(tiingoName, new Date(open.getTime() - tiingoAge * 1000));
    const prisma = {
      fxRateSnapshot: {
        findMany: jest.fn(
          ({ where }: { where: { sourceName: string | { in: string[] } } }) =>
            rows.filter((r) =>
              typeof where.sourceName === 'string'
                ? r.sourceName === where.sourceName
                : where.sourceName.in.includes(r.sourceName),
            ),
        ),
      },
    };
    const tiingo = {
      refresh: jest.fn<Promise<string>, []>().mockResolvedValue('failed'),
    };
    const primary = {
      ensureFreshUsdKrwSnapshot: jest.fn(),
      ensureDailyNotice: jest.fn().mockResolvedValue({ success: false }),
    };
    const secondary = {
      ingestUsdKrw: jest.fn().mockResolvedValue({ success: false }),
    };
    const service = new UsdKrwRefreshService(
      prisma as never,
      primary as never,
      secondary as never,
      tiingo as never,
    );
    return { service, add, tiingo, primary, secondary };
  }

  it('makes no external call while the stored quote is usable', async () => {
    const f = tiingoFixture(20);
    expect(await f.service.prepare('orders_execute')).toEqual({
      attempted: false,
      result: 'already_fresh',
      source: tiingoName,
    });
    expect(f.tiingo.refresh).not.toHaveBeenCalled();
  });

  it('recovers with one Tiingo read and leaves the backups alone', async () => {
    const f = tiingoFixture(70);
    f.tiingo.refresh.mockImplementation(() => {
      f.add(tiingoName, new Date());
      return Promise.resolve('stored');
    });
    expect(await f.service.prepare('orders_execute')).toMatchObject({
      result: 'refreshed',
      source: tiingoName,
    });
    expect(f.primary.ensureDailyNotice).not.toHaveBeenCalled();
    expect(f.secondary.ingestUsdKrw).not.toHaveBeenCalled();
  });

  it('a short interruption (<= 3 min) stays unavailable instead of switching source', async () => {
    const f = tiingoFixture(120);
    expect(await f.service.prepare('orders_execute')).toMatchObject({
      result: 'unavailable',
    });
    expect(f.primary.ensureDailyNotice).not.toHaveBeenCalled();
    expect(f.secondary.ingestUsdKrw).not.toHaveBeenCalled();
  });

  it('in a 3-minute outage fetches the missing notice, never by the per-minute path', async () => {
    const f = tiingoFixture(181);
    f.primary.ensureDailyNotice.mockImplementation(() => {
      f.add(exim, new Date('2026-12-21T15:00:00Z'));
      return Promise.resolve({ success: true });
    });
    expect(await f.service.prepare('fx_execute')).toMatchObject({
      result: 'refreshed',
      source: exim,
    });
    expect(f.primary.ensureFreshUsdKrwSnapshot).not.toHaveBeenCalled();
    expect(f.secondary.ingestUsdKrw).not.toHaveBeenCalled();
  });

  it('refuses when the notice is too far away, asking the last source at most once a minute', async () => {
    const f = tiingoFixture(3600);
    f.add(exim, new Date('2026-12-21T15:00:00Z'), '1500');
    for (let i = 0; i < 5; i += 1)
      expect(await f.service.prepare('fx_execute')).toMatchObject({
        result: 'unavailable',
      });
    expect(f.secondary.ingestUsdKrw).toHaveBeenCalledTimes(1);
    jest.setSystemTime(open.getTime() + 60_000);
    await f.service.prepare('fx_execute');
    expect(f.secondary.ingestUsdKrw).toHaveBeenCalledTimes(2);
  });

  it('shares one preparation among a burst of the same workflow', async () => {
    const f = tiingoFixture(70);
    await Promise.all(
      Array.from({ length: 30 }, () => f.service.prepare('orders_execute')),
    );
    expect(f.tiingo.refresh).toHaveBeenCalledTimes(1);
  });

  it('trades on the closing rate at the weekend without any external call', async () => {
    jest.setSystemTime(new Date('2026-12-26T16:00:00Z'));
    const f = tiingoFixture(null);
    // Friday 2026-12-25 16:58:30 EST (21:58:30Z), healthy within 3 min before official 17:00 EST close.
    f.add(tiingoName, new Date('2026-12-25T21:58:30Z'));
    for (const workflow of [
      'orders_quote',
      'orders_execute',
      'fx_execute',
    ] as const)
      expect(await f.service.prepare(workflow)).toMatchObject({
        result: 'already_fresh',
      });
    expect(f.tiingo.refresh).not.toHaveBeenCalled();
  });

  it('does not reactivate a pre-close outage quote at the weekend and fails over to a valid notice instead', async () => {
    jest.setSystemTime(new Date('2026-12-26T16:00:00Z'));
    const f = tiingoFixture(null);
    // Friday 2026-12-25 16:50 EST (21:50Z): already in outage before 17:00 EST close!
    f.add(tiingoName, new Date('2026-12-25T21:50:00Z'), '1400');
    expect(await f.service.prepare('fx_execute')).toMatchObject({
      result: 'unavailable',
    });

    // With a valid Dec 24 Korea EXIM notice within 20 bps, backup failover serves weekend trades.
    f.add(exim, new Date('2026-12-23T15:00:00Z'), '1401');
    expect(await f.service.prepare('fx_execute')).toMatchObject({
      result: 'already_fresh',
    });
  });
});
