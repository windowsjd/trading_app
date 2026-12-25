jest.mock('../../generated/prisma/client', () => {
  const { Decimal } = jest.requireActual('@prisma/client/runtime/client');

  return {
    CurrencyCode: {
      KRW: 'KRW',
      USD: 'USD',
    },
    FxRateSourceType: {
      admin_manual: 'admin_manual',
      official_batch: 'official_batch',
      provider_api: 'provider_api',
    },
    Prisma: {
      Decimal,
    },
    PrismaClient: class PrismaClient {},
  };
});

import { Logger } from '@nestjs/common';
import { CurrencyCode, Prisma } from '../../generated/prisma/client';
import { ProviderConfigService } from '../provider-config.service';
import { ProviderHttpError } from '../provider.types';
import {
  FX_USD_KRW_LEGACY_SOURCE_PRIORITY,
  selectFreshProviderSnapshotBySourcePriority,
} from '../source-eligibility.policy';
import { usdKrwCollectionStatus } from '../usd-krw-collection-status';
import { KoreaEximExchangeClient } from './korea-exim-exchange.client';
import {
  formatKstSearchDate,
  KoreaEximExchangeIngestionService,
  kstSearchDateToUtcMidnight,
  parseKoreaEximUsdKrwRate,
} from './korea-exim-exchange.ingestion.service';

describe('KoreaEximExchangeIngestionService', () => {
  it.each(['scheduled', 'on-demand'])(
    'preserves an unchanged rate as a new %s observation and selects it as fresh',
    async (path) => {
      const oldAt = new Date('2026-06-19T00:00:00.000Z');
      const receivedAt = new Date('2026-06-19T01:00:00.000Z');
      const effectiveAt = new Date('2026-06-18T15:00:00.000Z');
      jest.useFakeTimers().setSystemTime(receivedAt);
      try {
        const prisma = createPrismaMock();
        const old = {
          id: 'old-observation',
          rate: new Prisma.Decimal('1390'),
          effectiveAt,
          capturedAt: oldAt,
          sourceType: 'provider_api',
          sourceName: 'korea_exim_exchange_rate',
        };
        const stored = [old];
        prisma.fxRateSnapshot.findFirst.mockImplementation(
          async ({ where }) => {
            // Freshness precheck excludes the old row; a rate/effectiveAt duplicate
            // lookup would return it and fail this regression test.
            if (where.capturedAt) return null;
            return old;
          },
        );
        prisma.fxRateSnapshot.create.mockImplementation(async ({ data }) => {
          const row = {
            ...data,
            id: 'new-observation',
            rate: new Prisma.Decimal(data.rate),
          };
          stored.push(row);
          return row;
        });
        const client = {
          fetchDailyExchangeRates: jest
            .fn()
            .mockResolvedValue({
              receivedAt,
              rows: [{ RESULT: 1, CUR_UNIT: 'USD', DEAL_BAS_R: '1390' }],
            }),
        };
        const redis = { publish: jest.fn().mockImplementation(async () => {
          expect(stored).toHaveLength(2);
          return 1;
        }) };
        const service = new KoreaEximExchangeIngestionService(
          prisma as never,
          createConfigService(),
          client as never,
          redis as never,
        );
        if (path === 'scheduled') {
          await expect(service.ingestUsdKrw()).resolves.toMatchObject({
            success: true,
            created: 1,
            skipped: 0,
          });
          expect(prisma.fxRateSnapshot.findFirst).not.toHaveBeenCalled();
        } else {
          await expect(
            service.ensureFreshUsdKrwSnapshot({
              now: receivedAt,
              maxAgeSeconds: 300,
            }),
          ).resolves.toMatchObject({
            snapshotId: 'new-observation',
            capturedAt: receivedAt,
            effectiveAt,
            reused: false,
          });
          expect(prisma.fxRateSnapshot.findFirst).toHaveBeenCalledTimes(1);
          expect(prisma.fxRateSnapshot.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({
              where: expect.objectContaining({
                capturedAt: {
                  gte: new Date(receivedAt.getTime() - 300_000),
                  lte: receivedAt,
                },
              }),
            }),
          );
        }
        expect(redis.publish).toHaveBeenCalledTimes(1);
        expect(redis.publish).toHaveBeenCalledWith('candles:live:v1:provider-price-fanout', JSON.stringify({ type: 'fx_rate_updated', pair: 'USD/KRW' }));
        expect(client.fetchDailyExchangeRates).toHaveBeenCalledTimes(1);
        expect(prisma.fxRateSnapshot.create).toHaveBeenCalledTimes(1);
        expect(stored).toHaveLength(2);
        expect(old.capturedAt).toEqual(oldAt);
        expect(stored[1]).toMatchObject({
          rate: new Prisma.Decimal('1390'),
          effectiveAt,
          capturedAt: receivedAt,
        });
        for (const freshnessThresholdSeconds of [300, 7200]) {
          expect(
            selectFreshProviderSnapshotBySourcePriority({
              candidates: [...stored].reverse(),
              expectedSourceNames: FX_USD_KRW_LEGACY_SOURCE_PRIORITY,
              now: receivedAt,
              freshnessThresholdSeconds,
              isPositiveValue: (row) => row.rate.gt(0),
            }),
          ).toMatchObject({
            state: 'selected',
            snapshot: { id: 'new-observation', capturedAt: receivedAt },
          });
        }
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('reports a same-rate observation as wouldCreate in dry-run without writing', async () => {
    const prisma = createPrismaMock();
    prisma.fxRateSnapshot.findFirst.mockResolvedValue({
      id: 'same-rate-existing',
    });
    const client = {
      fetchDailyExchangeRates: jest
        .fn()
        .mockResolvedValue({
          receivedAt: new Date(),
          rows: [{ RESULT: 1, CUR_UNIT: 'USD', DEAL_BAS_R: '1390' }],
        }),
    };
    const service = new KoreaEximExchangeIngestionService(
      prisma as never,
      createConfigService(),
      client as never,
    );
    await expect(service.ingestUsdKrw({ dryRun: true })).resolves.toMatchObject(
      { success: true, created: 0, skipped: 0, wouldCreate: 1 },
    );
    expect(prisma.fxRateSnapshot.create).not.toHaveBeenCalled();
  });

  it('parses lowercase response fields and comma-formatted USD DEAL_BAS_R', () => {
    const parsed = parseKoreaEximUsdKrwRate(
      [
        {
          result: '1',
          cur_unit: 'usd',
          cur_nm: '미국 달러',
          deal_bas_r: '1,389.50',
        },
      ],
      '20260619',
    );

    expect(parsed).toEqual({
      fromCurrency: CurrencyCode.USD,
      toCurrency: CurrencyCode.KRW,
      rate: '1389.50000000',
      searchDate: '20260619',
      effectiveAt: new Date('2026-06-18T15:00:00.000Z'),
      curUnit: 'usd',
      curName: '미국 달러',
      dealBasR: '1,389.50',
    });
  });

  it('parses uppercase response fields and USD-prefixed CUR_UNIT values', () => {
    const parsed = parseKoreaEximUsdKrwRate(
      [
        {
          RESULT: 1,
          CUR_UNIT: 'JPY(100)',
          CUR_NM: '일본 엔',
          DEAL_BAS_R: '960.00',
        },
        {
          RESULT: 1,
          CUR_UNIT: 'USD(미국 달러)',
          CUR_NM: '미국 달러',
          DEAL_BAS_R: '1400',
        },
      ],
      '20260619',
    );

    expect(parsed).toMatchObject({
      rate: '1400.00000000',
      curUnit: 'USD(미국 달러)',
      curName: '미국 달러',
      dealBasR: '1400',
    });
  });

  it('maps Korea EXIM RESULT error codes', () => {
    expectProviderCode(
      () => parseKoreaEximUsdKrwRate([{ RESULT: 2 }], '20260619'),
      'KOREA_EXIM_DATA_CODE_ERROR',
    );
    expectProviderCode(
      () => parseKoreaEximUsdKrwRate([{ RESULT: 3 }], '20260619'),
      'KOREA_EXIM_AUTH_CODE_ERROR',
    );
    expectProviderCode(
      () => parseKoreaEximUsdKrwRate([{ RESULT: 4 }], '20260619'),
      'KOREA_EXIM_DAILY_LIMIT_EXCEEDED',
    );
  });

  it('returns unavailable for a date when no USD row exists', () => {
    expect(
      parseKoreaEximUsdKrwRate(
        [
          {
            RESULT: 1,
            CUR_UNIT: 'EUR',
            DEAL_BAS_R: '1600.00',
          },
        ],
        '20260619',
      ),
    ).toBeNull();
  });

  it('formats KST search dates and effectiveAt timestamps', () => {
    const now = new Date('2026-06-18T15:30:00.000Z');

    expect(formatKstSearchDate(now)).toBe('20260619');
    expect(formatKstSearchDate(now, 1)).toBe('20260618');
    expect(kstSearchDateToUtcMidnight('20260619')).toEqual(
      new Date('2026-06-18T15:00:00.000Z'),
    );
  });

  it('looks back after today has no USD row and stores the previous available rate', async () => {
    const prisma = createPrismaMock();
    const client = {
      fetchDailyExchangeRates: jest
        .fn()
        .mockResolvedValueOnce({
          receivedAt: new Date('2026-06-19T00:00:10.000Z'),
          rows: [{ RESULT: 1, CUR_UNIT: 'EUR', DEAL_BAS_R: '1600.00' }],
        })
        .mockResolvedValueOnce({
          receivedAt: new Date('2026-06-19T00:00:20.000Z'),
          rows: [
            {
              RESULT: 1,
              CUR_UNIT: 'USD',
              CUR_NM: '미국 달러',
              DEAL_BAS_R: '1,389.50',
            },
          ],
        }),
    } as unknown as KoreaEximExchangeClient;
    const service = new KoreaEximExchangeIngestionService(
      prisma as never,
      createConfigService(),
      client,
    );

    const result = await service.ensureFreshUsdKrwSnapshot({
      now: new Date('2026-06-19T01:00:00.000Z'),
      maxAgeSeconds: 300,
      lookbackDays: 2,
    });

    expect(client.fetchDailyExchangeRates).toHaveBeenNthCalledWith(1, {
      searchDate: '20260619',
    });
    expect(client.fetchDailyExchangeRates).toHaveBeenNthCalledWith(2, {
      searchDate: '20260618',
    });
    expect(result).toMatchObject({
      snapshotId: 'fx-korea-exim-1',
      rate: '1389.50000000',
      sourceName: 'korea_exim_exchange_rate',
      searchDate: '20260618',
      effectiveAt: new Date('2026-06-17T15:00:00.000Z'),
      capturedAt: new Date('2026-06-19T00:00:20.000Z'),
      reused: false,
    });
    expect(prisma.fxRateSnapshot.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          baseCurrency: 'USD',
          quoteCurrency: 'KRW',
          rate: '1389.50000000',
          sourceType: 'provider_api',
          sourceName: 'korea_exim_exchange_rate',
          effectiveAt: new Date('2026-06-17T15:00:00.000Z'),
          capturedAt: new Date('2026-06-19T00:00:20.000Z'),
          approvedByUserId: null,
          rawPayloadJson: {
            provider: 'korea_exim_exchange_rate',
            searchDate: '20260618',
            curUnit: 'USD',
            curName: '미국 달러',
            dealBasR: '1,389.50',
          },
        }),
      }),
    );
  });

  it('reuses an existing fresh Korea EXIM snapshot without calling the external API', async () => {
    const prisma = createPrismaMock();
    prisma.fxRateSnapshot.findFirst.mockResolvedValueOnce({
      id: 'fx-korea-exim-existing',
      rate: new Prisma.Decimal('1389.50000000'),
      effectiveAt: new Date('2026-06-18T15:00:00.000Z'),
      capturedAt: new Date('2026-06-19T00:00:30.000Z'),
    });
    const client = {
      fetchDailyExchangeRates: jest.fn(),
    } as unknown as KoreaEximExchangeClient;
    const service = new KoreaEximExchangeIngestionService(
      prisma as never,
      createConfigService(),
      client,
    );

    await expect(
      service.ensureFreshUsdKrwSnapshot({
        now: new Date('2026-06-19T00:02:30.000Z'),
        maxAgeSeconds: 300,
      }),
    ).resolves.toMatchObject({
      snapshotId: 'fx-korea-exim-existing',
      rate: '1389.50000000',
      reused: true,
    });
    expect(client.fetchDailyExchangeRates).not.toHaveBeenCalled();
    expect(prisma.fxRateSnapshot.create).not.toHaveBeenCalled();
  });
});

function expectProviderCode(callback: () => unknown, code: string) {
  try {
    callback();
  } catch (error) {
    expect(error).toMatchObject({ code });
    return;
  }

  throw new Error(`Expected provider error ${code}`);
}

function createConfigService(): ProviderConfigService {
  return {
    getConfig: () => ({
      common: {
        providerIngestionEnabled: true,
        httpTimeoutMs: 5000,
        rawPayloadMaxBytes: 12000,
      },
      exchangeRateApi: {
        enabled: false,
        baseUrl: 'https://example.test/v6',
      },
      koreaEximExchange: {
        enabled: true,
        authKey: 'test-auth-key',
        baseUrl: 'https://example.test',
        data: 'AP01',
        lookbackDays: 7,
      },
      binance: {
        enabled: false,
        restBaseUrl: 'https://example.test',
        wsMarketDataBaseUrl: 'wss://example.test',
        symbols: [],
        usdtAsUsdEquivalent: true,
      },
      kis: {
        enabled: false,
        wsCustType: 'P',
        wsDomesticTrId: 'H0STCNT0',
        wsOverseasDelayedTrId: 'HDFSCNT0',
        wsSnapshotThrottleMs: 5000,
        wsMaxRuntimeMs: 30000,
        wsAllowUsDelayed: true,
        maxWatchlistSize: 41,
        domesticSymbols: [],
        usSymbols: [],
        allSymbols: [],
        canCallRestLive: false,
        canCallWebSocketLive: false,
      },
    }),
  } as unknown as ProviderConfigService;
}

function createPrismaMock() {
  return {
    fxRateSnapshot: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({
        id: 'fx-korea-exim-1',
        rate: new Prisma.Decimal('1389.50000000'),
        effectiveAt: new Date('2026-06-17T15:00:00.000Z'),
        capturedAt: new Date('2026-06-19T00:00:20.000Z'),
      }),
    },
  };
}

describe('KoreaEximExchangeIngestionService.ensureDailyNotice (Tiingo mode)', () => {
  const kst = (date: string, time: string) => new Date(`${date}T${time}+09:00`);
  function setup(storedAt: Date | null) {
    const rows = storedAt ? [{ effectiveAt: storedAt }] : [];
    const prisma = {
      fxRateSnapshot: {
        findFirst: jest.fn(() => Promise.resolve(rows.at(-1) ?? null)),
        create: jest.fn(({ data }: { data: { effectiveAt: Date } }) => {
          rows.push(data);
          return Promise.resolve({ id: 'new' });
        }),
      },
    };
    const fetchDailyExchangeRates = jest.fn(
      ({ searchDate }: { searchDate: string }) =>
        Promise.resolve({
          receivedAt: new Date(),
          rows: [{ RESULT: 1, CUR_UNIT: 'USD', DEAL_BAS_R: '1,332.5' }],
          searchDate,
        }),
    );
    const service = new KoreaEximExchangeIngestionService(
      prisma as never,
      {} as never,
      { fetchDailyExchangeRates } as never,
    );
    const dates = () =>
      fetchDailyExchangeRates.mock.calls.map(([input]) => input.searchDate);
    return { service, prisma, fetchDailyExchangeRates, dates };
  }
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('stores a business day notice once and makes no further request that day', async () => {
    const f = setup(kst('2026-12-21', '00:00:00'));
    await f.service.ensureDailyNotice(kst('2026-12-22', '10:59:59'));
    expect(f.dates()).toEqual([]);
    await expect(
      f.service.ensureDailyNotice(kst('2026-12-22', '11:00:00')),
    ).resolves.toMatchObject({ success: true, created: 1 });
    for (const time of ['11:20:00', '15:00:00', '23:59:00'])
      await f.service.ensureDailyNotice(kst('2026-12-22', time));
    expect(f.dates()).toEqual(['20261222']);
    expect(f.prisma.fxRateSnapshot.create).toHaveBeenCalledTimes(1);
  });

  it('asks nothing over Christmas and the weekend once the last notice is stored', async () => {
    const f = setup(kst('2026-12-24', '00:00:00'));
    for (const date of ['2026-12-25', '2026-12-26', '2026-12-27'])
      await f.service.ensureDailyNotice(kst(date, '15:00:00'));
    expect(f.dates()).toEqual([]);
    await f.service.ensureDailyNotice(kst('2026-12-28', '11:05:00'));
    expect(f.dates()).toEqual(['20261228']);
  });

  it('catches up the latest business day when nothing is stored', async () => {
    const f = setup(null);
    await f.service.ensureDailyNotice(kst('2026-12-27', '09:00:00'));
    expect(f.dates()).toEqual(['20261224']);
  });

  it('waits 10 minutes after an unpublished or failed notice', async () => {
    const f = setup(kst('2026-12-21', '00:00:00'));
    f.fetchDailyExchangeRates.mockResolvedValueOnce({
      receivedAt: new Date(),
      rows: [],
      searchDate: '',
    });
    await expect(
      f.service.ensureDailyNotice(kst('2026-12-22', '11:00:00')),
    ).resolves.toMatchObject({ success: true, created: 0 });
    f.fetchDailyExchangeRates.mockRejectedValueOnce(
      new ProviderHttpError(
        'korea_exim_exchange_rate',
        'KOREA_EXIM_HTTP_ERROR',
        'x',
        undefined,
        undefined,
        { category: 'tls', cause: 'CERT_HAS_EXPIRED' },
      ),
    );
    await f.service.ensureDailyNotice(kst('2026-12-22', '11:09:59'));
    expect(f.dates()).toHaveLength(1);
    const failed = {
      success: false,
      errorCode: 'KOREA_EXIM_HTTP_ERROR',
    };
    await expect(
      f.service.ensureDailyNotice(kst('2026-12-22', '11:10:00')),
    ).resolves.toMatchObject(failed);
    await expect(
      f.service.ensureDailyNotice(kst('2026-12-22', '11:15:00')),
    ).resolves.toMatchObject(failed);
    expect(f.dates()).toHaveLength(2);
    expect(usdKrwCollectionStatus.read().koreaExim.lastFailure).toEqual({
      code: 'KOREA_EXIM_HTTP_ERROR',
      category: 'tls',
      cause: 'CERT_HAS_EXPIRED',
      httpStatus: null,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('tls, CERT_HAS_EXPIRED');
    await expect(
      f.service.ensureDailyNotice(kst('2026-12-22', '11:20:00')),
    ).resolves.toMatchObject({ created: 1 });
  });

  it('shares one request among concurrent callers', async () => {
    const f = setup(kst('2026-12-21', '00:00:00'));
    await Promise.all(
      Array.from({ length: 20 }, () =>
        f.service.ensureDailyNotice(kst('2026-12-22', '12:00:00')),
      ),
    );
    expect(f.dates()).toHaveLength(1);
  });
});
