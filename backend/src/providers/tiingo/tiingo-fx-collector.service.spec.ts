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

  it('goes quiet over Christmas once the closing rate is stored, and resumes at the reopen', async () => {
    jest.setSystemTime(new Date('2026-12-24T21:00:00Z'));
    const f = setup(new FakeLocks(), [
      {
        sourceName: 'tiingo_fx_usdkrw',
        effectiveAt: new Date('2026-12-24T20:59:50Z'),
      },
    ]);
    const until = async (end: string, stepSeconds: number) => {
      while (Date.now() < Date.parse(end)) {
        await f.collector.cycle();
        jest.setSystemTime(Date.now() + stepSeconds * 1000);
      }
    };
    await until('2026-12-24T22:30:00Z', 30);
    expect(f.tiingo.poll).toHaveBeenCalledTimes(18);
    f.tiingo.poll.mockClear();
    await until('2026-12-28T01:00:00Z', 600);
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
        effectiveAt: new Date('2026-12-22T14:40:00Z'),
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
      activeSource: 'tiingo_fx_usdkrw',
      lastSwitch: { from: 'korea_exim_exchange_rate', reason: null },
    });
  });
});
