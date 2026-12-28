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
  CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES,
  fxMarketOpenMsBetween,
  resolveFxMarketState,
  type FxSpecialClosure,
} from './fx-market-calendar';
import {
  FX_USD_KRW_LEGACY_SOURCE_PRIORITY,
  FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
  isPositiveDecimal,
} from './source-eligibility.policy';
import {
  TIINGO_FX_CLOSING_RATE_WINDOW_MS,
  TIINGO_FX_OUTAGE_MS,
  TIINGO_FX_REOPEN_GRACE_MS,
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
  specialClosures?: readonly FxSpecialClosure[],
) =>
  selectUsdKrwProviderSnapshot({
    workflow,
    candidates,
    expectedSourceNames: FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
    now,
    freshnessThresholdSeconds,
    isPositiveValue: ({ rate }) => isPositiveDecimal(rate),
    specialClosures,
  });
const chosen = (selection: ReturnType<typeof pick>) =>
  selection.state === 'selected'
    ? selection.snapshot.sourceName
    : selection.decision.rejectedProviderReason;

// Tuesday 2026-12-22 is an ordinary open day (15:00Z = 10:00 New York).
const OPEN = t('2026-12-22T15:00:00Z');
/** Dec 22 notice: a KRX business day, published ~11:00 KST. */
const NOTICE_1222 = t('2026-12-21T15:00:00Z');
/** Ordinary winter weekend: Fri 2026-12-18 17:00 EST (22:00Z) -> Sun 2026-12-20 20:00 EST (Mon 01:00Z). */
const FRI_CLOSE = t('2026-12-18T22:00:00Z');
const MON_REOPEN = t('2026-12-21T01:00:00Z');

describe('FX market calendar (Tiingo FX official hours, New York wall time)', () => {
  it('keeps outage wait (3 min), closing window (15 min), and reopen grace (15 min) independent', () => {
    expect(TIINGO_FX_OUTAGE_MS).toBe(3 * 60_000);
    expect(TIINGO_FX_CLOSING_RATE_WINDOW_MS).toBe(15 * 60_000);
    expect(TIINGO_FX_REOPEN_GRACE_MS).toBe(15 * 60_000);
    expect(CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES).toEqual([]);
  });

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
    // Korean holiday (Seollal 2026-02-17) and US equity holiday (Thanksgiving 2026-11-26) do NOT close FX.
    ['2026-02-17T05:00:00Z', 'open'],
    ['2026-11-26T16:00:00Z', 'open'],
    // Unconfirmed recurring holiday guesses (12/24, 12/25 before Fri 22:00Z, 12/31, 01/01) are NOT assumed closed.
    ['2026-12-24T21:30:00Z', 'open'],
    ['2026-12-25T15:00:00Z', 'open'],
    ['2026-12-25T22:00:00Z', 'closed'],
    ['2025-12-31T21:30:00Z', 'open'],
    ['2026-01-01T12:00:00Z', 'open'],
  ])('%s is %s', (at, state) => {
    expect(resolveFxMarketState(t(at)).state).toBe(state);
  });

  it('merges an officially confirmed special closure with an adjacent weekend and subtracts closed time', () => {
    const confirmed: FxSpecialClosure[] = [
      {
        start: '2026-12-24T21:00:00Z',
        end: '2026-12-26T01:00:00Z',
        reason: 'tiingo_official_christmas_notice',
        source: 'test-confirmed',
      },
    ];
    const closed = {
      state: 'closed',
      closedAt: t('2026-12-24T21:00:00Z'),
      reopensAt: t('2026-12-28T01:00:00Z'),
    };
    for (const at of [
      '2026-12-24T21:00:00Z',
      '2026-12-26T00:30:00Z',
      '2026-12-28T00:59:59Z',
    ])
      expect(resolveFxMarketState(t(at), confirmed)).toEqual(closed);
    expect(resolveFxMarketState(t('2026-12-24T20:59:59Z'), confirmed).state).toBe(
      'open',
    );
    expect(
      fxMarketOpenMsBetween(
        t('2026-12-24T20:50:00Z'),
        t('2026-12-28T01:05:00Z'),
        confirmed,
      ),
    ).toBe(15 * 60_000);
    expect(fxMarketOpenMsBetween(OPEN, OPEN)).toBe(0);
  });
});

describe('USD/KRW selection with Tiingo', () => {
  it.each([
    [60, 'orders_execute', 60, TIINGO],
    [61, 'orders_execute', 60, 'effective_at_stale'],
    [180, 'orders_execute', 60, 'effective_at_stale'],
    [181, 'orders_execute', 60, EXIM],
    [60, 'fx_execute', 60, TIINGO],
    [61, 'fx_execute', 60, 'effective_at_stale'],
    [180, 'fx_execute', 60, 'effective_at_stale'],
    [181, 'fx_execute', 60, EXIM],
    [180, 'orders_quote', 300, TIINGO],
    [181, 'orders_quote', 300, EXIM],
    [180, 'fx_quote', 300, TIINGO],
    [181, 'fx_quote', 300, EXIM],
  ] as const)(
    'open market: source quote %i s old for %s (limit %i) → %s',
    (age, workflow, limit, expected) => {
      const candidates = [
        // Received just now: only the source time makes it old.
        row(TIINGO, before(OPEN, age), before(OPEN, 1)),
        row(EXIM, NOTICE_1222),
      ];
      expect(chosen(pick(candidates, OPEN, workflow, limit))).toBe(expected);
    },
  );

  it('never serves an outaged Tiingo quote (>3m) to quotes even within the 5m quote threshold', () => {
    const outagedOnly = [row(TIINGO, before(OPEN, 240), before(OPEN, 1))];
    expect(chosen(pick(outagedOnly, OPEN, 'orders_quote', 300))).toBe(
      'fx_source_outage',
    );
    expect(chosen(pick(outagedOnly, OPEN, 'fx_quote', 300))).toBe(
      'fx_source_outage',
    );
    expect(chosen(pick(outagedOnly, OPEN, 'orders_execute', 60))).toBe(
      'fx_source_outage',
    );
    // Display/valuation/settlement keep display-window fallback (<= 7200s) when no backup exists.
    expect(chosen(pick(outagedOnly, OPEN, 'home_live_valuation', 7200))).toBe(
      TIINGO,
    );
  });

  it('treats an unconfirmed holiday data stop as an outage after 3 minutes, not a closure', () => {
    const christmasMorning = t('2026-12-25T15:00:00Z');
    const stoppedOnEve = row(TIINGO, t('2026-12-24T21:00:00Z'));
    const eximDec24 = row(EXIM, t('2026-12-23T15:00:00Z'));
    expect(
      tiingoFxInactiveReason(stoppedOnEve.effectiveAt, christmasMorning),
    ).toBe('fx_source_outage');
    expect(
      chosen(pick([stoppedOnEve, eximDec24], christmasMorning, 'orders_execute')),
    ).toBe(EXIM);
  });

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
    expect(tiingoFxInactiveReason(before(OPEN, -5), OPEN)).toBe(
      'effective_at_in_future',
    );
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

  it('serves the closing rate through a weekend and full 15-minute reopen grace (independent of 3m outage)', () => {
    const close = row(TIINGO, before(FRI_CLOSE, 10));
    for (const at of [
      '2026-12-18T22:10:00Z',
      '2026-12-19T12:00:00Z',
      '2026-12-21T00:59:59Z',
      '2026-12-21T01:05:00Z', // > 3m after reopen, still within 15m reopen grace!
      '2026-12-21T01:15:00Z', // exact end of 15m reopen grace
    ])
      expect(chosen(pick([close], t(at)))).toBe(TIINGO);
    expect(
      appliesFxClosingRate(close.effectiveAt, t('2026-12-19T12:00:00Z')),
    ).toBe(true);
    expect(fxClosingRateValidUntil(t('2026-12-19T12:00:00Z'))).toEqual(
      t('2026-12-21T01:15:00Z'),
    );
    // Reopened > 15m without any new quote: distinct reopen-missing outage reason.
    expect(chosen(pick([close], t('2026-12-21T01:15:01Z')))).toBe(
      'fx_reopen_quote_missing',
    );
    // First new quote after reopen: ordinary 60s execute / 3m outage rules immediately resume.
    const reopened = row(TIINGO, t('2026-12-21T01:02:00Z'));
    expect(chosen(pick([close, reopened], t('2026-12-21T01:02:30Z')))).toBe(
      TIINGO,
    );
    expect(chosen(pick([close, reopened], t('2026-12-21T01:04:00Z')))).toBe(
      'captured_at_stale',
    );
    expect(chosen(pick([close, reopened], t('2026-12-21T01:05:01Z')))).toBe(
      'fx_source_outage',
    );
  });

  it('validates closing rate with independent 15m window and pre-close non-outage guard, and handles delayed close receipt', () => {
    const saturday = t('2026-12-19T12:00:00Z');
    // Healthy pre-close quote (within 15m window AND <= 3m before close): valid.
    expect(
      tiingoFxInactiveReason(t('2026-12-18T21:57:00Z'), saturday),
    ).toBeNull();
    // Exact close timestamp is valid.
    expect(tiingoFxInactiveReason(FRI_CLOSE, saturday)).toBeNull();
    // Exact prompt scenario: 16:50 EST (21:50Z) -> outage at 16:55 EST (21:55Z) ->
    // market closes at 17:00 EST (22:00Z): MUST NOT auto-reactivate!
    const preCloseOutageQuote = row(
      TIINGO,
      t('2026-12-18T21:50:00Z'),
      t('2026-12-18T21:50:01Z'),
      '1400',
    );
    expect(
      tiingoFxInactiveReason(
        preCloseOutageQuote.effectiveAt,
        t('2026-12-18T21:55:00Z'),
      ),
    ).toBe('fx_source_outage');
    expect(
      tiingoFxInactiveReason(preCloseOutageQuote.effectiveAt, FRI_CLOSE),
    ).toBe('fx_pre_close_outage');
    expect(
      tiingoFxInactiveReason(preCloseOutageQuote.effectiveAt, saturday),
    ).toBe('fx_pre_close_outage');
    expect(
      appliesFxClosingRate(preCloseOutageQuote.effectiveAt, saturday),
    ).toBe(false);
    // Also stays rejected during the 15-minute reopen grace window!
    expect(
      tiingoFxInactiveReason(
        preCloseOutageQuote.effectiveAt,
        t('2026-12-21T01:05:00Z'),
      ),
    ).toBe('fx_pre_close_outage');
    expect(
      tiingoFxInactiveReason(
        preCloseOutageQuote.effectiveAt,
        t('2026-12-21T01:16:00Z'),
      ),
    ).toBe('fx_source_outage');
    // Boundary: 3m01s before close (inside 15m window, already in outage before close) -> fx_pre_close_outage.
    expect(tiingoFxInactiveReason(t('2026-12-18T21:56:59Z'), saturday)).toBe(
      'fx_pre_close_outage',
    );
    // Outage already underway > 15m before close -> distinct fx_closing_rate_stale.
    expect(tiingoFxInactiveReason(t('2026-12-18T21:44:59Z'), saturday)).toBe(
      'fx_closing_rate_stale',
    );
    expect(
      chosen(pick([row(TIINGO, t('2026-12-18T18:00:00Z'))], saturday)),
    ).toBe('fx_closing_rate_stale');
    // With pre-close outage at 21:50Z, closure fails over to valid backup (or blocks safely if none).
    const fridayNotice = row(
      EXIM,
      t('2026-12-17T15:00:00Z'),
      t('2026-12-18T02:05:00Z'),
      '1401',
    );
    expect(
      chosen(pick([preCloseOutageQuote], saturday, 'fx_execute', 60)),
    ).toBe('fx_pre_close_outage');
    expect(
      chosen(
        pick([preCloseOutageQuote, fridayNotice], saturday, 'fx_execute', 60),
      ),
    ).toBe(EXIM);
    // Delayed delivery after close: genuine 21:58:30Z quote received at 22:04:00Z.
    // Not retroactively valid before receipt (22:01Z), valid from receipt onward (22:05Z & Sat).
    const delayedClose = row(
      TIINGO,
      t('2026-12-18T21:58:30Z'),
      t('2026-12-18T22:04:00Z'),
      '1400',
    );
    expect(
      chosen(
        pick(
          [preCloseOutageQuote, delayedClose],
          t('2026-12-18T22:01:00Z'),
          'orders_execute',
          60,
        ),
      ),
    ).toBe('fx_pre_close_outage');
    expect(
      chosen(
        pick(
          [preCloseOutageQuote, delayedClose],
          t('2026-12-18T22:05:00Z'),
          'orders_execute',
          60,
        ),
      ),
    ).toBe(TIINGO);
    expect(
      chosen(
        pick([preCloseOutageQuote, delayedClose], saturday, 'orders_execute', 60),
      ),
    ).toBe(TIINGO);
    // Summer EDT boundary (Fri 2026-07-10 17:00 EDT = 21:00Z): same pre-close outage guard.
    const summerSat = t('2026-07-11T12:00:00Z');
    expect(
      tiingoFxInactiveReason(t('2026-07-10T20:50:00Z'), summerSat),
    ).toBe('fx_pre_close_outage');
    expect(
      tiingoFxInactiveReason(t('2026-07-10T20:58:00Z'), summerSat),
    ).toBeNull();
    // Post-close / mid-closure quote is NEVER accepted as closing rate (nor display fallback).
    const postClose = row(TIINGO, t('2026-12-19T11:50:00Z'));
    expect(tiingoFxInactiveReason(postClose.effectiveAt, saturday)).toBe(
      'fx_closing_rate_invalid',
    );
    expect(chosen(pick([postClose], saturday, 'orders_execute', 60))).toBe(
      'fx_closing_rate_invalid',
    );
    expect(chosen(pick([postClose], saturday, 'home_live_valuation', 7200))).toBe(
      'fx_closing_rate_invalid',
    );
    // Anomalous post-close quote never shadows a genuine pre-close closing rate.
    const validClose = row(TIINGO, t('2026-12-18T21:59:00Z'), t('2026-12-18T21:59:05Z'), '1395');
    const selection = pick([postClose, validClose], saturday, 'orders_execute', 60);
    expect(selection.state === 'selected' ? selection.snapshot.id : null).toBe(
      validClose.id,
    );
  });

  it('a short interruption (<= 3 min) refuses executions and does not switch source', () => {
    const candidates = [
      row(TIINGO, before(OPEN, 3 * 60)),
      row(EXIM, NOTICE_1222),
    ];
    expect(chosen(pick(candidates, OPEN, 'fx_execute', 60))).toBe(
      'captured_at_stale',
    );
  });

  it('after 3 minutes switches every workflow to the current notice, and returns on fresh Tiingo', () => {
    const outage = [
      row(TIINGO, before(OPEN, 3 * 60 + 1)),
      row(EXIM, NOTICE_1222, t('2026-12-22T02:05:00Z'), '1401'),
    ];
    for (const [workflow, limit] of [
      ['orders_execute', 60],
      ['fx_execute', 60],
      ['orders_quote', 300],
      ['fx_quote', 300],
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

  it('limits the backup by its distance from the last Tiingo rate and prevents cross-provider divergence', () => {
    const outage = (rate: string) => [
      row(TIINGO, before(OPEN, 3600), before(OPEN, 3600), '1000'),
      row(EXIM, NOTICE_1222, NOTICE_1222, rate),
    ];
    // 20 bps for exchanges (round trip cost at 0.1% fee)…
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

    // Consistency guard: EXIM is +50 bps (canonical backup for orders/valuation),
    // ERA is +10 bps. FX exchange blocks safely instead of switching to ERA!
    const mixed = [
      row(TIINGO, before(OPEN, 3600), before(OPEN, 3600), '1000'),
      row(EXIM, NOTICE_1222, NOTICE_1222, '1005'),
      row(ERA, before(OPEN, 10), before(OPEN, 10), '1001'),
    ];
    expect(chosen(pick(mixed, OPEN, 'orders_execute', 60))).toBe(EXIM);
    expect(chosen(pick(mixed, OPEN, 'home_live_valuation', 7200))).toBe(EXIM);
    expect(chosen(pick(mixed, OPEN, 'fx_execute', 60))).toBe('fx_source_outage');
    expect(chosen(pick(mixed, OPEN, 'fx_quote', 300))).toBe('fx_source_outage');
    expect(
      Object.fromEntries(
        explainUsdKrwSelection({
          workflow: 'fx_execute',
          candidates: mixed,
          expectedSourceNames: FX_USD_KRW_TIINGO_SOURCE_PRIORITY,
          now: OPEN,
          freshnessThresholdSeconds: 60,
          isPositiveValue: () => true,
        }),
      ),
    ).toEqual({
      [TIINGO]: 'fx_source_outage',
      [EXIM]: 'backup_rate_deviation_exceeded',
      [ERA]: 'higher_priority_backup_selected',
    });

    // When EXIM fails the canonical 200 bps sanity bound, ALL workflows select ERA consistently.
    const eximBroken = [
      row(TIINGO, before(OPEN, 3600), before(OPEN, 3600), '1000'),
      row(EXIM, NOTICE_1222, NOTICE_1222, '1030'),
      row(ERA, before(OPEN, 10), before(OPEN, 10), '1001'),
    ];
    expect(chosen(pick(eximBroken, OPEN, 'orders_execute', 60))).toBe(ERA);
    expect(chosen(pick(eximBroken, OPEN, 'fx_execute', 60))).toBe(ERA);
    expect(chosen(pick(eximBroken, OPEN, 'home_live_valuation', 7200))).toBe(ERA);
  });

  it('refuses money operations with every source down, while a display keeps the last rate within 7200s', () => {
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

describe('USD/KRW at a past instant (unified with live valuation)', () => {
  const at = t('2026-12-22T15:00:00Z');
  const select = (
    candidates: Row[],
    valuationAt = at,
    tiingoModeAtInstant?: boolean | null,
  ) => {
    const selection = selectUsdKrwAtOrBefore({
      candidates: [...candidates].sort(
        (a, b) =>
          b.effectiveAt.getTime() - a.effectiveAt.getTime() ||
          b.capturedAt.getTime() - a.capturedAt.getTime(),
      ),
      valuationAt,
      tiingoModeAtInstant,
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

  it('matches live valuation across outage, outdated EXIM, deviating EXIM, and missing valid evidence', () => {
    const stoppedWithinDisplay = row(TIINGO, before(at, 3600), before(at, 3600), '1400');
    const stoppedTooOld = row(TIINGO, before(at, 10_800), before(at, 10_800), '1400');
    const validExim = row(EXIM, NOTICE_1222, NOTICE_1222, '1410');
    const deviatingExim = row(EXIM, NOTICE_1222, NOTICE_1222, '1500');
    const outdatedExim = row(EXIM, t('2026-12-17T15:00:00Z'), t('2026-12-17T15:00:00Z'), '1405');
    const freshEra = row(ERA, before(at, 60), before(at, 60), '1402');

    const scenarios: Array<[string, Row[], string | null]> = [
      ['outage + valid EXIM', [stoppedWithinDisplay, validExim], validExim.id],
      ['outage + deviating EXIM + no ERA -> display Tiingo', [stoppedWithinDisplay, deviatingExim], stoppedWithinDisplay.id],
      ['outage + deviating EXIM + fresh ERA -> ERA', [stoppedWithinDisplay, deviatingExim, freshEra], freshEra.id],
      ['outage + outdated EXIM + no ERA -> display Tiingo', [stoppedWithinDisplay, outdatedExim], stoppedWithinDisplay.id],
      ['outage + outdated EXIM + fresh ERA -> ERA', [stoppedWithinDisplay, outdatedExim, freshEra], freshEra.id],
      ['long outage (>7200s) + deviating EXIM + no ERA -> fail closed', [stoppedTooOld, deviatingExim], null],
      ['long outage (>7200s) + outdated EXIM + no ERA -> fail closed', [stoppedTooOld, outdatedExim], null],
    ];
    for (const [_label, candidates, expectedId] of scenarios) {
      const past = select(candidates, at, true);
      const live = pick(candidates, at, 'live_portfolio_valuation', 7200);
      const liveId = live.state === 'selected' ? live.snapshot.id : null;
      expect(past?.id ?? null).toBe(expectedId);
      expect(past?.id ?? null).toBe(liveId);
    }
  });

  it('honors historical Tiingo disablement (rollback) and enablement without Tiingo rows', () => {
    const oldTiingo = row(TIINGO, before(at, 60), before(at, 60), '1300');
    const eximFar = row(EXIM, NOTICE_1222, before(at, 30), '1450');
    const outdatedExim = row(EXIM, t('2026-12-17T15:00:00Z'));

    // Rolled back to legacy: ignores Tiingo completely (even 60s old) and applies legacy priority.
    expect(select([oldTiingo, eximFar], at, false)?.id).toBe(eximFar.id);
    // Explicitly enabled with no Tiingo rows yet: rejects outdated EXIM rather than falling back blindly.
    expect(select([outdatedExim], at, true)).toBeNull();
    expect(select([eximFar], at, true)?.id).toBe(eximFar.id);
  });

  it('settles a season that ends in an official weekend closure at the closing rate, and rejects pre-close outage or unverified mode history', () => {
    const close = row(TIINGO, before(FRI_CLOSE, 10));
    expect(
      select(
        [close, row(EXIM, t('2026-12-17T15:00:00Z'))],
        t('2026-12-19T12:00:00Z'),
      )?.id,
    ).toBe(close.id);
    // Pre-close outage at 21:50Z is NOT reactivated for weekend settlement either.
    const preCloseOutage = row(
      TIINGO,
      t('2026-12-18T21:50:00Z'),
      t('2026-12-18T21:50:01Z'),
      '1400',
    );
    expect(
      selectUsdKrwAtOrBefore({
        candidates: [preCloseOutage],
        valuationAt: t('2026-12-19T12:00:00Z'),
        tiingoModeAtInstant: true,
        isPositiveValue: () => true,
      }),
    ).toMatchObject({
      state: 'not_selected',
      decision: { rejectedProviderReason: 'fx_pre_close_outage' },
    });
    // Unverified mode history fails closed without guessing either policy.
    expect(
      selectUsdKrwAtOrBefore({
        candidates: [close],
        valuationAt: t('2026-12-19T12:00:00Z'),
        tiingoModeAtInstant: 'unverified',
        isPositiveValue: () => true,
      }),
    ).toMatchObject({
      state: 'not_selected',
      decision: { rejectedProviderReason: 'fx_mode_history_unverified' },
    });
    // Does not settle at a post-close quote.
    expect(
      select([row(TIINGO, t('2026-12-19T11:50:00Z'))], t('2026-12-19T12:00:00Z')),
    ).toBeNull();
  });
});
