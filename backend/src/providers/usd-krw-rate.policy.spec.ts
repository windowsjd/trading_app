jest.mock('../generated/prisma/client', () => {
  const { Decimal } = jest.requireActual<
    typeof import('@prisma/client/runtime/client')
  >('@prisma/client/runtime/client');
  return {
    AssetPriceSourceType: {
      provider_api: 'provider_api',
      admin_manual: 'admin_manual',
    },
    AssetType: {
      domestic_stock: 'domestic_stock',
      us_stock: 'us_stock',
      crypto: 'crypto',
    },
    CurrencyCode: { USD: 'USD', KRW: 'KRW' },
    FxRateSourceType: {
      provider_api: 'provider_api',
      admin_manual: 'admin_manual',
    },
    Prisma: { Decimal },
  };
});

import { Prisma } from '../generated/prisma/client';
import {
  fxMarketOpenMsBetween,
  resolveFxMarketState,
} from './fx-market-calendar';
import {
  FX_USD_KRW_LEGACY_SOURCE_PRIORITY,
  FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
  isPositiveDecimal,
} from './source-eligibility.policy';
import {
  appliesFxClosingRate,
  explainUsdKrwSelection,
  fxClosingRateValidUntil,
  isKoreaEximNoticeCurrent,
  selectUsdKrwAtOrBefore,
  selectUsdKrwProviderSnapshot,
  tiingoFxInactiveReason,
} from './usd-krw-rate.policy';

const TIINGO = 'tiingo_fx_usdkrw';
const EXIM = 'korea_exim_exchange_rate';
const ERA = 'exchange_rate_api';
const t = (iso: string) => new Date(iso);
const before = (at: Date, seconds: number) =>
  new Date(at.getTime() - seconds * 1000);
const row = (
  sourceName: string,
  effectiveAt: Date,
  capturedAt = effectiveAt,
  rate = '1400',
  sourceType: 'provider_api' | 'admin_manual' = 'provider_api',
) => ({
  id: `${sourceName}@${effectiveAt.toISOString()}/${capturedAt.toISOString()}`,
  sourceName,
  sourceType,
  effectiveAt,
  capturedAt,
  rate: new Prisma.Decimal(rate),
});
type Row = ReturnType<typeof row>;
const pick = (
  candidates: Row[],
  now: Date,
  workflow: Parameters<
    typeof selectUsdKrwProviderSnapshot<Row>
  >[0]['workflow'] = 'orders_execute',
  freshnessThresholdSeconds = 60,
) =>
  selectUsdKrwProviderSnapshot({
    workflow,
    candidates,
    expectedSourceNames: FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
    now,
    freshnessThresholdSeconds,
    isPositiveValue: ({ rate }) => isPositiveDecimal(rate),
  });
const chosen = (selection: ReturnType<typeof pick>) =>
  selection.state === 'selected'
    ? selection.snapshot.sourceName
    : selection.decision.rejectedProviderReason;

// Tuesday 2026-12-22 is an ordinary open day (15:00Z = 10:00 New York).
const OPEN = t('2026-12-22T15:00:00Z');
/** Dec 22 notice: a KRX business day, published ~11:00 KST. */
const NOTICE_1222 = t('2026-12-21T15:00:00Z');

describe('FX market calendar (Tiingo FX, New York wall time)', () => {
  it.each([
    // Winter (EST): Fri 22:00Z → Mon 01:00Z.
    ['2026-01-09T21:59:59Z', 'open'],
    ['2026-01-09T22:00:00Z', 'closed'],
    ['2026-01-12T00:59:59Z', 'closed'],
    ['2026-01-12T01:00:00Z', 'open'],
    // Summer (EDT): one hour earlier in UTC.
    ['2026-07-10T20:59:59Z', 'open'],
    ['2026-07-10T21:00:00Z', 'closed'],
    ['2026-07-12T23:59:59Z', 'closed'],
    ['2026-07-13T00:00:00Z', 'open'],
    // The weekend in which DST starts closes in EST and reopens in EDT.
    ['2026-03-06T22:00:00Z', 'closed'],
    ['2026-03-08T23:59:59Z', 'closed'],
    ['2026-03-09T00:00:00Z', 'open'],
    // …and the one in which it ends.
    ['2026-10-30T21:00:00Z', 'closed'],
    ['2026-11-02T00:59:59Z', 'closed'],
    ['2026-11-02T01:00:00Z', 'open'],
    // A Korean holiday (Seollal 2026-02-17) does not close the market.
    ['2026-02-17T05:00:00Z', 'open'],
  ])('%s is %s', (at, state) => {
    expect(resolveFxMarketState(t(at)).state).toBe(state);
  });

  it('joins Christmas 2026 (Friday) and its weekend into one closure', () => {
    const closed = {
      state: 'closed',
      closedAt: t('2026-12-24T21:00:00Z'),
      reopensAt: t('2026-12-28T01:00:00Z'),
    };
    for (const at of [
      '2026-12-24T21:00:00Z',
      '2026-12-26T00:30:00Z',
      '2026-12-26T01:30:00Z',
      '2026-12-28T00:59:59Z',
    ])
      expect(resolveFxMarketState(t(at))).toEqual(closed);
    expect(resolveFxMarketState(t('2026-12-24T20:59:59Z')).state).toBe('open');
  });

  it('closes for a midweek New Year and counts only open time', () => {
    // 2025-12-31 is a Wednesday.
    expect(resolveFxMarketState(t('2026-01-01T12:00:00Z'))).toEqual({
      state: 'closed',
      closedAt: t('2025-12-31T21:00:00Z'),
      reopensAt: t('2026-01-02T01:00:00Z'),
    });
    expect(
      fxMarketOpenMsBetween(
        t('2025-12-31T20:50:00Z'),
        t('2026-01-02T01:05:00Z'),
      ),
    ).toBe(15 * 60_000);
    expect(fxMarketOpenMsBetween(OPEN, OPEN)).toBe(0);
  });
});

describe('USD/KRW selection with Tiingo', () => {
  it.each([
    [60, 'orders_execute', 60, TIINGO],
    [61, 'orders_execute', 60, 'effective_at_stale'],
    [60, 'fx_execute', 60, TIINGO],
    [61, 'fx_execute', 60, 'effective_at_stale'],
    [300, 'orders_quote', 300, TIINGO],
    [301, 'orders_quote', 300, 'effective_at_stale'],
    [300, 'fx_quote', 300, TIINGO],
    [301, 'fx_quote', 300, 'effective_at_stale'],
  ] as const)(
    'open market: a source quote %i s old for %s (limit %i) → %s',
    (age, workflow, limit, expected) => {
      const candidates = [
        // Received just now: only the source time makes it old.
        row(TIINGO, before(OPEN, age), before(OPEN, 1)),
        row(EXIM, NOTICE_1222),
      ];
      expect(chosen(pick(candidates, OPEN, workflow, limit))).toBe(expected);
    },
  );

  it('uses the newest quote, never a later insert of an older one', () => {
    const newest = row(TIINGO, before(OPEN, 5), before(OPEN, 4), '1401');
    const selection = pick(
      [row(TIINGO, before(OPEN, 40), before(OPEN, 1), '1300'), newest],
      OPEN,
    );
    expect(selection.state === 'selected' ? selection.snapshot.id : null).toBe(
      newest.id,
    );
  });

  it('ignores a future, non-positive or manual row', () => {
    const at = before(OPEN, 5);
    expect(
      chosen(
        pick(
          [
            row(TIINGO, before(OPEN, -5)),
            row(TIINGO, at, at, '0'),
            row(TIINGO, at, at, '1400', 'admin_manual'),
          ],
          OPEN,
        ),
      ),
    ).toBe('provider_missing');
  });

  it('serves the closing rate through a weekend, Christmas and a short reopen grace', () => {
    // Christmas 2026: the quote the user observed.
    const close = row(TIINGO, t('2026-12-24T21:00:00.076Z'));
    for (const at of [
      '2026-12-24T21:10:00Z',
      '2026-12-26T03:00:00Z',
      '2026-12-28T00:59:00Z',
      '2026-12-28T01:15:00Z',
    ])
      expect(chosen(pick([close], t(at)))).toBe(TIINGO);
    expect(
      appliesFxClosingRate(close.effectiveAt, t('2026-12-26T03:00:00Z')),
    ).toBe(true);
    expect(fxClosingRateValidUntil(t('2026-12-26T03:00:00Z'))).toEqual(
      t('2026-12-28T01:15:00Z'),
    );
    // Reopened, but no quote ever came: no indefinite closing rate.
    expect(chosen(pick([close], t('2026-12-28T01:15:01Z')))).toBe(
      'fx_source_outage',
    );
    // First new quote after the reopen: ordinary freshness again.
    const reopened = row(TIINGO, t('2026-12-28T01:02:00Z'));
    expect(chosen(pick([close, reopened], t('2026-12-28T01:02:30Z')))).toBe(
      TIINGO,
    );
    expect(chosen(pick([close, reopened], t('2026-12-28T01:04:00Z')))).toBe(
      'captured_at_stale',
    );
  });

  it('does not accept a quote that was already old before the close', () => {
    const now = t('2026-12-26T03:00:00Z');
    expect(tiingoFxInactiveReason(t('2026-12-24T20:45:00Z'), now)).toBeNull();
    expect(tiingoFxInactiveReason(t('2026-12-24T20:44:59Z'), now)).toBe(
      'fx_closing_rate_stale',
    );
    expect(chosen(pick([row(TIINGO, t('2026-12-24T18:00:00Z'))], now))).toBe(
      'fx_closing_rate_stale',
    );
  });

  it('a short interruption refuses the execution and does not switch source', () => {
    const candidates = [
      row(TIINGO, before(OPEN, 14 * 60)),
      row(EXIM, NOTICE_1222),
    ];
    expect(chosen(pick(candidates, OPEN, 'fx_execute', 60))).toBe(
      'captured_at_stale',
    );
  });

  it('after 15 minutes switches everyone to the current notice, and back', () => {
    const outage = [
      row(TIINGO, before(OPEN, 15 * 60 + 1)),
      row(EXIM, NOTICE_1222, t('2026-12-22T02:05:00Z'), '1401'),
    ];
    for (const [workflow, limit] of [
      ['orders_execute', 60],
      ['fx_execute', 60],
      ['orders_quote', 300],
      ['home_live_valuation', 7200],
    ] as const) {
      const selection = pick(outage, OPEN, workflow, limit);
      expect(chosen(selection)).toBe(EXIM);
      expect(selection.decision).toMatchObject({
        fallbackUsed: true,
        fallbackReason: 'fx_source_outage',
      });
    }
    expect(chosen(pick([...outage, row(TIINGO, before(OPEN, 3))], OPEN))).toBe(
      TIINGO,
    );
  });

  it('limits the backup by its distance from the last Tiingo rate', () => {
    const outage = (rate: string) => [
      row(TIINGO, before(OPEN, 3600), before(OPEN, 3600), '1000'),
      row(EXIM, NOTICE_1222, NOTICE_1222, rate),
    ];
    // 20 bps for exchanges (a round trip costs at least 2 × 0.1%)…
    expect(chosen(pick(outage('1002'), OPEN, 'fx_execute'))).toBe(EXIM);
    expect(chosen(pick(outage('1002.01'), OPEN, 'fx_execute'))).toBe(
      'fx_source_outage',
    );
    expect(chosen(pick(outage('997.9'), OPEN, 'fx_quote', 300))).toBe(
      'fx_source_outage',
    );
    // …and 200 bps where no currency changes hands.
    expect(chosen(pick(outage('1020'), OPEN, 'orders_execute'))).toBe(EXIM);
    expect(chosen(pick(outage('1020.1'), OPEN, 'orders_execute'))).toBe(
      'fx_source_outage',
    );
  });

  it('refuses money operations with every source down, while a display keeps the last rate', () => {
    const last = [row(TIINGO, before(OPEN, 3600))];
    expect(chosen(pick(last, OPEN, 'orders_execute', 60))).toBe(
      'fx_source_outage',
    );
    expect(chosen(pick(last, OPEN, 'fx_quote', 300))).toBe('fx_source_outage');
    expect(chosen(pick(last, OPEN, 'home_live_valuation', 7200))).toBe(TIINGO);
    expect(
      chosen(pick(last, t('2026-12-22T17:00:01Z'), 'fx_current', 7200)),
    ).toBe('fx_source_outage');
    expect(chosen(pick([], OPEN))).toBe('provider_missing');
  });

  it('uses ExchangeRate-API only when it is recent and nothing better exists', () => {
    const last = row(TIINGO, before(OPEN, 3600));
    expect(chosen(pick([last, row(ERA, before(OPEN, 30))], OPEN))).toBe(ERA);
    expect(chosen(pick([last, row(ERA, before(OPEN, 61))], OPEN))).toBe(
      'fx_source_outage',
    );
    expect(
      chosen(
        pick([last, row(ERA, before(OPEN, 1)), row(EXIM, NOTICE_1222)], OPEN),
      ),
    ).toBe(EXIM);
  });

  it('explains every source for the admin diagnostic', () => {
    const reasons = explainUsdKrwSelection({
      workflow: 'fx_execute',
      candidates: [
        row(TIINGO, before(OPEN, 3600), before(OPEN, 3600), '1000'),
        row(EXIM, NOTICE_1222, NOTICE_1222, '1400'),
      ],
      expectedSourceNames: FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
      now: OPEN,
      freshnessThresholdSeconds: 60,
      isPositiveValue: () => true,
    });
    expect(Object.fromEntries(reasons)).toEqual({
      [TIINGO]: 'fx_source_outage',
      [EXIM]: 'backup_rate_deviation_exceeded',
      [ERA]: 'provider_missing',
    });
  });

  it('keeps the original policy unchanged without Tiingo', () => {
    const select = (age: number) =>
      selectUsdKrwProviderSnapshot({
        workflow: 'orders_execute',
        candidates: [row(EXIM, NOTICE_1222, before(OPEN, age))],
        expectedSourceNames: FX_USD_KRW_LEGACY_SOURCE_PRIORITY,
        now: OPEN,
        freshnessThresholdSeconds: 60,
        isPositiveValue: () => true,
      });
    expect(select(60).state).toBe('selected');
    expect(select(61).decision.rejectedProviderReason).toBe(
      'captured_at_stale',
    );
  });
});

describe('Korea EXIM notice validity', () => {
  const kst = (date: string, time = '00:00:00') => t(`${date}T${time}+09:00`);
  it.each([
    // Yesterday's notice until 13:00 KST, then today's is required.
    ['2026-12-21', kst('2026-12-22', '12:59:59'), true],
    ['2026-12-21', kst('2026-12-22', '13:00:00'), false],
    ['2026-12-22', kst('2026-12-22', '13:00:00'), true],
    // Weekend and Christmas: the last business day's notice.
    ['2026-12-24', kst('2026-12-25', '18:00:00'), true],
    ['2026-12-24', kst('2026-12-27', '18:00:00'), true],
    ['2026-12-24', kst('2026-12-28', '12:59:00'), true],
    ['2026-12-24', kst('2026-12-28', '13:00:00'), false],
    ['2026-12-23', kst('2026-12-26', '09:00:00'), false],
  ])('%s at %s → %s', (notice, at, current) => {
    expect(isKoreaEximNoticeCurrent(kst(notice), at)).toBe(current);
  });
});

describe('USD/KRW at a past instant', () => {
  const at = t('2026-12-22T15:00:00Z');
  const select = (candidates: Row[], valuationAt = at) => {
    const selection = selectUsdKrwAtOrBefore({
      candidates: [...candidates].sort(
        (a, b) =>
          b.effectiveAt.getTime() - a.effectiveAt.getTime() ||
          b.capturedAt.getTime() - a.capturedAt.getTime(),
      ),
      valuationAt,
      isPositiveValue: ({ rate }) => isPositiveDecimal(rate),
    });
    return selection.state === 'selected' ? selection.snapshot : null;
  };

  it('uses only rows held at that instant', () => {
    const held = row(TIINGO, before(at, 20), before(at, 19));
    expect(
      select([
        held,
        // Quoted before the instant but received after it; and a later quote.
        row(TIINGO, before(at, 5), before(at, -2), '1500'),
        row(TIINGO, before(at, -10), before(at, -11), '1600'),
      ])?.id,
    ).toBe(held.id);
  });

  it('keeps the original priority before the first Tiingo row', () => {
    const exim = row(EXIM, t('2026-12-01T15:00:00Z'));
    const era = row(ERA, before(at, 60));
    expect(select([era, exim])?.sourceName).toBe(EXIM);
    expect(select([era])?.sourceName).toBe(ERA);
    expect(select([])).toBeNull();
  });

  it('prefers the current notice to a stopped Tiingo, and Tiingo to an outdated notice', () => {
    const stopped = row(TIINGO, before(at, 3600));
    expect(select([stopped, row(EXIM, NOTICE_1222)])?.sourceName).toBe(EXIM);
    expect(
      select([stopped, row(EXIM, t('2026-12-17T15:00:00Z'))])?.sourceName,
    ).toBe(TIINGO);
    expect(
      select([
        stopped,
        row(EXIM, t('2026-12-17T15:00:00Z')),
        row(ERA, before(at, 60)),
      ])?.sourceName,
      // The original priority ranks EXIM above ExchangeRate-API regardless.
    ).toBe(TIINGO);
  });

  it('settles a season that ends in a closure at the closing rate', () => {
    const close = row(TIINGO, t('2026-12-24T20:59:50Z'));
    expect(
      select(
        [close, row(EXIM, t('2026-12-23T15:00:00Z'))],
        t('2026-12-26T00:00:00Z'),
      )?.id,
    ).toBe(close.id);
  });
});
