jest.mock('../generated/prisma/client', () => {
  const { Decimal } = jest.requireActual('@prisma/client/runtime/client');
  return {
    CurrencyCode: { KRW: 'KRW', USD: 'USD' },
    FxRateSourceType: {
      provider_api: 'provider_api',
      admin_manual: 'admin_manual',
      official_batch: 'official_batch',
    },
    Prisma: { Decimal },
  };
});

import { FxRateSourceType, Prisma } from '../generated/prisma/client';
import {
  findUsdKrwProviderSnapshotCandidates,
  findUsdKrwRatesAtOrBefore,
} from './fx-rate-snapshot-query';
import {
  FX_USD_KRW_LEGACY_SOURCE_PRIORITY,
  FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
} from './source-eligibility.policy';
import { usdKrwCollectionStatus } from './usd-krw-collection-status';
import { selectUsdKrwAtOrBefore } from './usd-krw-rate.policy';

describe('findUsdKrwProviderSnapshotCandidates', () => {
  const observedAt = new Date('2026-09-10T00:00:00.000Z');
  const snapshot = (id: string, sourceName: string) => ({
    id,
    baseCurrency: 'USD',
    quoteCurrency: 'KRW',
    rate: new Prisma.Decimal('1390'),
    sourceType: FxRateSourceType.provider_api,
    sourceName,
    effectiveAt: observedAt,
    capturedAt: observedAt,
    createdAt: observedAt,
    approvedByUserId: null,
  });

  it('adds a bounded source-specific read when a global page is starved by one provider', async () => {
    const eximRows = Array.from({ length: 10 }, (_, index) =>
      snapshot(`exim-${index}`, 'korea_exim_exchange_rate'),
    );
    const exchangeRateRow = snapshot('fallback-1', 'exchange_rate_api');
    const findMany = jest
      .fn()
      .mockResolvedValueOnce(eximRows)
      .mockResolvedValueOnce([exchangeRateRow]);

    const candidates = await findUsdKrwProviderSnapshotCandidates(
      { fxRateSnapshot: { findMany } } as never,
      {
        sourceNames: FX_USD_KRW_LEGACY_SOURCE_PRIORITY,
        take: 10,
      },
    );

    expect(candidates).toContainEqual(exchangeRateRow);
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({ sourceName: 'exchange_rate_api' }),
        take: 10,
      }),
    );
  });

  it('keeps the common path to one query when both provider sources are present', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([
        snapshot('exim-1', 'korea_exim_exchange_rate'),
        snapshot('fallback-1', 'exchange_rate_api'),
      ]);

    await findUsdKrwProviderSnapshotCandidates(
      { fxRateSnapshot: { findMany } } as never,
      {
        sourceNames: FX_USD_KRW_LEGACY_SOURCE_PRIORITY,
        take: 10,
      },
    );

    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('bounds Tiingo queries to <= closedAt during an official weekend closure', async () => {
    const saturday = new Date('2026-12-19T12:00:00.000Z');
    const fridayClose = new Date('2026-12-18T22:00:00.000Z');
    const closingRow = {
      ...snapshot('tiingo-close', 'tiingo_fx_usdkrw'),
      effectiveAt: new Date('2026-12-18T21:59:00.000Z'),
      capturedAt: new Date('2026-12-18T21:59:05.000Z'),
    };
    const findMany = jest.fn().mockResolvedValueOnce([closingRow]);

    const candidates = await findUsdKrwProviderSnapshotCandidates(
      { fxRateSnapshot: { findMany } } as never,
      {
        sourceNames: FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
        at: saturday,
      },
    );

    expect(candidates).toEqual([closingRow]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          sourceName: 'tiingo_fx_usdkrw',
          effectiveAt: expect.objectContaining({ lte: fridayClose }),
          capturedAt: { lte: saturday },
        }),
      }),
    );
  });

  it('excludes mid-closure Tiingo rows when querying during an open market session', async () => {
    const mondayReopenGrace = new Date('2026-12-21T01:05:00.000Z');
    const fridayClose = new Date('2026-12-18T22:00:00.000Z');
    const mondayOpen = new Date('2026-12-21T01:00:00.000Z');
    const closingRow = {
      ...snapshot('tiingo-close', 'tiingo_fx_usdkrw'),
      effectiveAt: new Date('2026-12-18T21:59:00.000Z'),
      capturedAt: new Date('2026-12-18T21:59:05.000Z'),
    };
    const findMany = jest.fn().mockResolvedValueOnce([closingRow]);

    const candidates = await findUsdKrwProviderSnapshotCandidates(
      { fxRateSnapshot: { findMany } } as never,
      {
        sourceNames: FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
        at: mondayReopenGrace,
      },
    );

    expect(candidates).toEqual([closingRow]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          sourceName: 'tiingo_fx_usdkrw',
          NOT: {
            effectiveAt: { gt: fridayClose, lt: mondayOpen },
          },
        }),
      }),
    );
  });
});

describe('findUsdKrwRatesAtOrBefore (batch SQL parity with selectUsdKrwAtOrBefore)', () => {
  const TIINGO = 'tiingo_fx_usdkrw';
  const EXIM = 'korea_exim_exchange_rate';
  const ERA = 'exchange_rate_api';

  type RowFixture = {
    id: string;
    sourceType: 'provider_api' | 'admin_manual';
    sourceName: string | null;
    rate: string;
    effectiveAt: Date;
    capturedAt: Date;
    approvedByUserId?: string | null;
  };

  function batchClient(
    rows: readonly RowFixture[],
    modes: readonly { tiingoEnabled: boolean; effectiveAt: Date; recordedAt?: Date }[] = [],
  ) {
    const $queryRaw = jest.fn(
      (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join('?');
        const instants = values[0] as string[];
        if (sql.includes("'admin_manual'")) {
          return Promise.resolve(
            instants.flatMap((at) => {
              const atMs = Date.parse(at);
              const best = rows
                .filter(
                  (r) =>
                    r.sourceType === 'admin_manual' &&
                    r.approvedByUserId &&
                    r.effectiveAt.getTime() <= atMs &&
                    r.capturedAt.getTime() <= atMs &&
                    new Prisma.Decimal(r.rate).gt(0),
                )
                .sort(
                  (a, b) =>
                    b.effectiveAt.getTime() - a.effectiveAt.getTime() ||
                    b.capturedAt.getTime() - a.capturedAt.getTime(),
                )[0];
              return best
                ? [
                    {
                      at,
                      id: best.id,
                      rate: best.rate,
                      effective_at: best.effectiveAt,
                      captured_at: best.capturedAt,
                    },
                  ]
                : [];
            }),
          );
        }
        const sourceName = values[1] as string;
        if (sourceName === TIINGO) {
          const maxEffs = values[2] as string[];
          return Promise.resolve(
            instants.flatMap((at, idx) => {
              const atMs = Date.parse(at);
              const maxEffMs = Date.parse(maxEffs[idx]);
              const best = rows
                .filter(
                  (r) =>
                    r.sourceType === 'provider_api' &&
                    r.sourceName === TIINGO &&
                    r.effectiveAt.getTime() <= maxEffMs &&
                    r.capturedAt.getTime() <= atMs &&
                    new Prisma.Decimal(r.rate).gt(0),
                )
                .sort(
                  (a, b) =>
                    b.effectiveAt.getTime() - a.effectiveAt.getTime() ||
                    b.capturedAt.getTime() - a.capturedAt.getTime(),
                )[0];
              const mode = modes
                .filter((m) => m.effectiveAt.getTime() <= atMs)
                .sort(
                  (a, b) =>
                    b.effectiveAt.getTime() - a.effectiveAt.getTime() ||
                    (b.recordedAt ?? b.effectiveAt).getTime() -
                      (a.recordedAt ?? a.effectiveAt).getTime(),
                )[0];
              if (!best && !mode) return [];
              return [
                {
                  at,
                  id: best?.id ?? null,
                  rate: best?.rate ?? null,
                  effective_at: best?.effectiveAt ?? null,
                  captured_at: best?.capturedAt ?? null,
                  tiingo_enabled: mode ? mode.tiingoEnabled : null,
                  mode_recorded_at: mode
                    ? (mode.recordedAt ?? mode.effectiveAt)
                    : null,
                },
              ];
            }),
          );
        }
        return Promise.resolve(
          instants.flatMap((at) => {
            const atMs = Date.parse(at);
            const best = rows
              .filter(
                (r) =>
                  r.sourceType === 'provider_api' &&
                  r.sourceName === sourceName &&
                  r.effectiveAt.getTime() <= atMs &&
                  r.capturedAt.getTime() <= atMs &&
                  new Prisma.Decimal(r.rate).gt(0),
              )
              .sort(
                (a, b) =>
                  b.effectiveAt.getTime() - a.effectiveAt.getTime() ||
                  b.capturedAt.getTime() - a.capturedAt.getTime(),
              )[0];
            return best
              ? [
                  {
                    at,
                    id: best.id,
                    rate: best.rate,
                    effective_at: best.effectiveAt,
                    captured_at: best.capturedAt,
                  },
                ]
              : [];
          }),
        );
      },
    );
    return { $queryRaw };
  }

  it('matches single-instant selectUsdKrwAtOrBefore across outage, deviation, outdated EXIM, missing evidence, and mode rollback', async () => {
    const tOutageDeviatingExim = '2026-12-22T15:00:00.000Z';
    const tLongOutageNoValid = '2026-12-22T19:00:00.000Z';
    const tRolledBack = '2026-12-23T15:00:00.000Z';

    const rows: RowFixture[] = [
      {
        id: 'tiingo-1400',
        sourceType: 'provider_api',
        sourceName: TIINGO,
        rate: '1400',
        effectiveAt: new Date('2026-12-22T14:50:00.000Z'),
        capturedAt: new Date('2026-12-22T14:50:01.000Z'),
      },
      // Deviates +714 bps (> 200 bps) from Tiingo 1400: rejected in Tiingo mode, accepted after rollback!
      {
        id: 'exim-1500',
        sourceType: 'provider_api',
        sourceName: EXIM,
        rate: '1500',
        effectiveAt: new Date('2026-12-21T15:00:00.000Z'),
        capturedAt: new Date('2026-12-22T02:05:00.000Z'),
      },
      {
        id: 'era-1402',
        sourceType: 'provider_api',
        sourceName: ERA,
        rate: '1402',
        effectiveAt: new Date('2026-12-22T14:59:00.000Z'),
        capturedAt: new Date('2026-12-22T14:59:05.000Z'),
      },
    ];
    const modes = [
      { tiingoEnabled: true, effectiveAt: new Date('2026-12-22T00:00:00.000Z') },
      { tiingoEnabled: false, effectiveAt: new Date('2026-12-23T00:00:00.000Z') },
    ];

    const client = batchClient(rows, modes);
    const batch = await findUsdKrwRatesAtOrBefore(client, [
      tOutageDeviatingExim,
      tLongOutageNoValid,
      tRolledBack,
    ]);

    // 1. Outage + deviating EXIM + fresh ERA -> ERA
    expect(batch.get(tOutageDeviatingExim)?.snapshotId).toBe('era-1402');
    // 2. Long outage (> 7200s for both Tiingo & ERA) + deviating EXIM -> absent (fail closed!)
    expect(batch.has(tLongOutageNoValid)).toBe(false);
    // 3. Rolled back to legacy mode -> ignores Tiingo & deviation, picks EXIM!
    expect(batch.get(tRolledBack)?.snapshotId).toBe('exim-1500');

    // Verify 1:1 parity with single-instant `selectUsdKrwAtOrBefore` for every instant.
    const providerCandidates = rows.map((r) => ({
      ...r,
      rate: new Prisma.Decimal(r.rate),
    }));
    for (const [iso, tiingoModeAtInstant] of [
      [tOutageDeviatingExim, true],
      [tLongOutageNoValid, true],
      [tRolledBack, false],
    ] as const) {
      const single = selectUsdKrwAtOrBefore({
        candidates: providerCandidates,
        valuationAt: new Date(iso),
        tiingoModeAtInstant,
        isPositiveValue: ({ rate }) => rate.gt(0),
      });
      const singleId = single.state === 'selected' ? single.snapshot.id : null;
      expect(batch.get(iso)?.snapshotId ?? null).toBe(singleId);
    }
  });

  it('fails closed (skipping admin_manual) inside delayed mode-history gaps, active sync failures, and pre-close outages', async () => {
    const tPreCloseOutageSat = '2026-12-19T12:00:00.000Z';
    const tDelayedGap = '2026-12-23T00:02:00.000Z';
    const tConfirmedAfterDelay = '2026-12-23T00:05:00.000Z';
    const tActiveFailureWindow = '2026-12-24T10:01:00.000Z';

    const rows: RowFixture[] = [
      // Pre-close outage at Fri 16:50 EST (21:50Z) -> must NOT reactivate on Saturday!
      {
        id: 'tiingo-preclose-outage',
        sourceType: 'provider_api',
        sourceName: TIINGO,
        rate: '1400',
        effectiveAt: new Date('2026-12-18T21:50:00.000Z'),
        capturedAt: new Date('2026-12-18T21:50:01.000Z'),
      },
      {
        id: 'exim-rollback',
        sourceType: 'provider_api',
        sourceName: EXIM,
        rate: '1480',
        effectiveAt: new Date('2026-12-22T15:00:00.000Z'),
        capturedAt: new Date('2026-12-22T15:00:01.000Z'),
      },
      // Old approved manual row must NOT be used when mode history is unverified!
      {
        id: 'manual-old',
        sourceType: 'admin_manual',
        sourceName: null,
        rate: '1300',
        effectiveAt: new Date('2026-12-20T00:00:00.000Z'),
        capturedAt: new Date('2026-12-20T00:00:00.000Z'),
        approvedByUserId: 'admin-1',
      },
    ];
    const modes = [
      {
        tiingoEnabled: true,
        effectiveAt: new Date('2026-12-18T00:00:00.000Z'),
        recordedAt: new Date('2026-12-18T00:00:00.000Z'),
      },
      {
        tiingoEnabled: false,
        effectiveAt: new Date('2026-12-23T00:00:00.000Z'),
        recordedAt: new Date('2026-12-23T00:05:00.000Z'),
      },
    ];

    try {
      usdKrwCollectionStatus.reset();
      usdKrwCollectionStatus.update({
        modeHistory: {
          state: 'failed',
          failedSince: '2026-12-24T10:00:00.000Z',
        },
      });
      const client = batchClient(rows, modes);
      const batch = await findUsdKrwRatesAtOrBefore(client, [
        tPreCloseOutageSat,
        tDelayedGap,
        tConfirmedAfterDelay,
        tActiveFailureWindow,
      ]);

      // Pre-close outage at 21:50Z does NOT reactivate on Saturday (no manual row at Dec 19 yet).
      expect(batch.has(tPreCloseOutageSat)).toBe(false);
      // Delayed write gap [00:00, 00:05): fails closed, does NOT fall back to admin_manual!
      expect(batch.has(tDelayedGap)).toBe(false);
      // Confirmed after recordedAt: selects legacy EXIM cleanly.
      expect(batch.get(tConfirmedAfterDelay)?.snapshotId).toBe('exim-rollback');
      // Ongoing in-process sync failure window (>= 2026-12-24T10:00Z): fails closed!
      expect(batch.has(tActiveFailureWindow)).toBe(false);
    } finally {
      usdKrwCollectionStatus.reset();
    }
  });
});
