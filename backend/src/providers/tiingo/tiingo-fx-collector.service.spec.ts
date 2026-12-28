jest.mock('../../generated/prisma/client', () => {
  const { Decimal } = jest.requireActual<
    typeof import('@prisma/client/runtime/client')
  >('@prisma/client/runtime/client');
  return {
    AssetPriceSourceType: { provider_api: 'provider_api' },
    AssetType: { domestic_stock: 'domestic_stock', us_stock: 'us_stock' },
    CurrencyCode: { USD: 'USD', KRW: 'KRW' },
    FxRateSourceType: { provider_api: 'provider_api' },
    Prisma: { Decimal },
    PrismaClient: class PrismaClient {},
  };
});

import { Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { usdKrwCollectionStatus } from '../usd-krw-collection-status';
import { TiingoFxCollectorService } from './tiingo-fx-collector.service';

/** One Redis key, as SET NX/PX sees it. */
class FakeLocks {
  owner: string | null = null;
  down = false;
  private next = 0;
  acquire() {
    if (this.down) return Promise.resolve({ status: 'error' });
    if (this.owner) return Promise.resolve({ status: 'busy' });
    this.owner = String((this.next += 1));
    return Promise.resolve({ status: 'acquired', lock: { token: this.owner } });
  }
  extend(lock: { token: string }) {
    return Promise.resolve(!this.down && lock.token === this.owner);
  }
  release(lock: { token: string }) {
    if (lock.token === this.owner) this.owner = null;
    return Promise.resolve(true);
  }
}
type Row = { sourceName: string; effectiveAt: Date };
function setup(locks = new FakeLocks(), rows: Row[] = []) {
  const tiingo = {
    poll: jest.fn().mockResolvedValue('stored'),
    isConfirming: jest.fn().mockReturnValue(false),
  };
  const prisma = {
    fxRateSnapshot: {
      findMany: jest.fn(
        ({ where }: { where: { sourceName: string | { in: string[] } } }) =>
          Promise.resolve(
            rows
              .filter(({ sourceName }) =>
                typeof where.sourceName === 'string'
                  ? sourceName === where.sourceName
                  : where.sourceName.in.includes(sourceName),
              )
              .map((row, index) => ({
                id: String(index),
                sourceType: 'provider_api',
                rate: new Prisma.Decimal('1400'),
                capturedAt: row.effectiveAt,
                ...row,
              }))
              .sort(
                (a, b) => b.effectiveAt.getTime() - a.effectiveAt.getTime(),
              ),
          ),
      ),
    },
  };
  const collector = new TiingoFxCollectorService(
    tiingo as never,
    locks as never,
    prisma as never,
  );
  return { collector, tiingo, locks, rows };
}

describe('TiingoFxCollectorService', () => {
  const env = process.env;
  let warn: jest.SpyInstance;
  let log: jest.SpyInstance;
  beforeEach(() => {
    process.env = { ...env, TIINGO_FX_ENABLED: 'true' };
    jest.useFakeTimers().setSystemTime(new Date('2026-12-22T15:00:00Z'));
    usdKrwCollectionStatus.reset();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });
  afterEach(() => {
    process.env = env;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('reads at start-up and then every 30 s, faster only while confirming', async () => {
    const { collector, tiingo } = setup();
    collector.onModuleInit();
    await jest.advanceTimersByTimeAsync(0);
    expect(tiingo.poll).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(tiingo.poll).toHaveBeenCalledTimes(21);
    tiingo.isConfirming.mockReturnValue(true);
    await jest.advanceTimersByTimeAsync(30_000);
    tiingo.poll.mockClear();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(tiingo.poll).toHaveBeenCalledTimes(6);
    await collector.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(tiingo.poll).toHaveBeenCalledTimes(6);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('does nothing while switched off', async () => {
    process.env.TIINGO_FX_ENABLED = 'false';
    const { collector, tiingo } = setup();
    collector.onModuleInit();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(tiingo.poll).not.toHaveBeenCalled();
    await collector.onModuleDestroy();
  });

  it('collects on one of several servers, and another takes over', async () => {
    const locks = new FakeLocks();
    const [a, b] = [setup(locks), setup(locks)];
    for (let i = 0; i < 5; i += 1) {
      await a.collector.cycle();
      await b.collector.cycle();
    }
    expect(a.tiingo.poll).toHaveBeenCalledTimes(5);
    expect(b.tiingo.poll).not.toHaveBeenCalled();
    await a.collector.onModuleDestroy();
    await b.collector.cycle();
    expect(b.tiingo.poll).toHaveBeenCalledTimes(1);
  });

  it('keeps collecting without Redis', async () => {
    const f = setup();
    f.locks.down = true;
    await f.collector.cycle();
    expect(f.tiingo.poll).toHaveBeenCalledTimes(1);
  });

  it('survives a failing cycle', async () => {
    const f = setup();
    f.tiingo.poll.mockRejectedValueOnce(new Error('db down secret'));
    f.collector.onModuleInit();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(f.tiingo.poll).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
    await f.collector.onModuleDestroy();
  });

  it('goes quiet over the official weekend once the closing rate is stored, and resumes at reopen', async () => {
    jest.setSystemTime(new Date('2026-12-18T22:00:00Z'));
    const f = setup(new FakeLocks(), [
      {
        sourceName: 'tiingo_fx_usdkrw',
        effectiveAt: new Date('2026-12-18T21:59:50Z'),
      },
    ]);
    const until = async (end: string, stepSeconds: number) => {
      while (Date.now() < Date.parse(end)) {
        await f.collector.cycle();
        jest.setSystemTime(Date.now() + stepSeconds * 1000);
      }
    };
    await until('2026-12-18T23:30:00Z', 30);
    expect(f.tiingo.poll).toHaveBeenCalledTimes(18);
    expect(usdKrwCollectionStatus.read().state).toBe('market_closed');
    f.tiingo.poll.mockClear();
    await until('2026-12-21T01:00:00Z', 600);
    expect(f.tiingo.poll).not.toHaveBeenCalled();
    await f.collector.cycle();
    expect(f.tiingo.poll).toHaveBeenCalledTimes(1);
    // A closure is normal service: no outage line.
    expect(warn).not.toHaveBeenCalled();
    await f.collector.onModuleDestroy();
  });

  it('catches up a missing closing rate during a closure, at a low rate', async () => {
    jest.setSystemTime(new Date('2026-12-26T03:00:00Z'));
    const f = setup();
    f.collector.onModuleInit();
    await jest.advanceTimersByTimeAsync(0);
    expect(f.tiingo.poll).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(2 * 3_600_000 - 1);
    expect(f.tiingo.poll).toHaveBeenCalledTimes(4);
    await f.collector.onModuleDestroy();
  });

  it('records and logs a source switch and the return exactly once each', async () => {
    const f = setup(new FakeLocks(), [
      {
        sourceName: 'tiingo_fx_usdkrw',
        effectiveAt: new Date('2026-12-22T14:55:00Z'),
      },
      {
        sourceName: 'korea_exim_exchange_rate',
        effectiveAt: new Date('2026-12-21T15:00:00Z'),
      },
    ]);
    await f.collector.cycle();
    await f.collector.cycle();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(usdKrwCollectionStatus.read()).toMatchObject({
      state: 'backup_active',
      activeSource: 'korea_exim_exchange_rate',
      lastSwitch: { from: null, reason: 'fx_source_outage' },
    });
    f.rows.push({
      sourceName: 'tiingo_fx_usdkrw',
      effectiveAt: new Date('2026-12-22T14:59:59Z'),
    });
    await f.collector.cycle();
    await f.collector.cycle();
    expect(log).toHaveBeenCalledTimes(1);
    expect(usdKrwCollectionStatus.read()).toMatchObject({
      state: 'tiingo_healthy',
      activeSource: 'tiingo_fx_usdkrw',
      lastSwitch: {
        from: 'korea_exim_exchange_rate',
        reason: 'tiingo_recovered',
      },
    });
  });

  it('distinguishes transient failure, stale quote, reopen missing, recovery, and unavailable (no fake Tiingo active)', async () => {
    // Transient failure (< 3m with consecutiveFailures > 0).
    const f = setup(new FakeLocks(), [
      {
        sourceName: 'tiingo_fx_usdkrw',
        effectiveAt: new Date('2026-12-22T14:59:30Z'),
      },
    ]);
    usdKrwCollectionStatus.failed('tiingo', {
      code: 'PROVIDER_TIMEOUT',
      category: 'timeout',
      cause: 'ETIMEDOUT',
      httpStatus: null,
    });
    await f.collector.cycle();
    expect(usdKrwCollectionStatus.read()).toMatchObject({
      state: 'tiingo_transient_failure',
      activeSource: 'tiingo_fx_usdkrw',
    });

    // Stale (> 60s, <= 3m) takes precedence even when consecutiveFailures > 0,
    // because execution is already blocked by freshness.
    jest.setSystemTime(new Date('2026-12-22T15:01:30Z'));
    await f.collector.cycle();
    expect(usdKrwCollectionStatus.read()).toMatchObject({
      state: 'tiingo_stale',
      activeSource: 'tiingo_fx_usdkrw',
    });

    // Stale (> 60s, <= 3m, 0 request failures).
    usdKrwCollectionStatus.succeeded('tiingo');
    await f.collector.cycle();
    expect(usdKrwCollectionStatus.read()).toMatchObject({
      state: 'tiingo_stale',
      activeSource: 'tiingo_fx_usdkrw',
    });

    // Outage (> 3m) with NO valid backup (even though Tiingo is < 7200s): must be unavailable, NOT active Tiingo.
    jest.setSystemTime(new Date('2026-12-22T15:05:00Z'));
    await f.collector.cycle();
    expect(usdKrwCollectionStatus.read()).toMatchObject({
      state: 'unavailable',
      activeSource: null,
      lastSwitch: { to: null, reason: 'fx_source_outage' },
    });

    // Recovering (confirmations > 0 during outage).
    usdKrwCollectionStatus.update({ tiingo: { confirmations: 2 } });
    await f.collector.cycle();
    expect(usdKrwCollectionStatus.read().state).toBe('tiingo_recovering');

    // Reopen grace expired without post-reopen quote.
    usdKrwCollectionStatus.reset();
    const reopened = setup(new FakeLocks(), [
      {
        sourceName: 'tiingo_fx_usdkrw',
        effectiveAt: new Date('2026-12-18T21:59:00Z'),
      },
    ]);
    jest.setSystemTime(new Date('2026-12-21T01:16:00Z'));
    await reopened.collector.cycle();
    expect(usdKrwCollectionStatus.read()).toMatchObject({
      state: 'reopen_quote_missing',
      activeSource: null,
      lastSwitch: { reason: 'fx_reopen_quote_missing' },
    });

    // Pre-close outage (Fri 21:50Z before 22:00Z close) at the weekend must NOT report market_closed/active Tiingo.
    usdKrwCollectionStatus.reset();
    const preClose = setup(new FakeLocks(), [
      {
        sourceName: 'tiingo_fx_usdkrw',
        effectiveAt: new Date('2026-12-18T21:50:00Z'),
      },
    ]);
    jest.setSystemTime(new Date('2026-12-19T12:00:00Z'));
    await preClose.collector.cycle();
    expect(usdKrwCollectionStatus.read()).toMatchObject({
      state: 'unavailable',
      activeSource: null,
      lastSwitch: { to: null, reason: 'fx_pre_close_outage' },
    });
  });
});
