jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { Prisma } from '../generated/prisma/client';
import {
  carriedInvestments,
  entryCriteria,
  readEntryInstrumentCounts,
  resolveGeneralSeasonRule,
  type QualifiableEntry,
} from './season-qualification';

const D = (value: string | number) => new Prisma.Decimal(value);
const at = (minutes: number) => new Date(minutes * 60_000);
const RULE = { minInstrumentCount: 3, minInvestmentRatio: D('0.05') };
const SEASON = { id: 's1', endAt: at(100) };

const member = (change: Partial<QualifiableEntry> = {}): QualifiableEntry => ({
  id: 'entry',
  tradingAccountId: 'account',
  baselineKrw: D(10_000_000),
  baselineAt: at(10),
  baselineReason: 'carry_over',
  carriedInvestmentsJson: {},
  ...change,
});

type Fill = { minute: number; account?: string } & (
  | { asset: string; krw: string; side?: 'buy' | 'sell' }
  | { contract: string; usd: string; operation?: string; leverage?: number }
);

/** Answers the reads the way the database would: by account, side, operation
 * and window. USD fills are pinned at 1,000 KRW. */
function database(fills: Fill[]) {
  type Where = {
    tradingAccountId: { in: string[] };
    executedAt: { gte: Date; lt: Date } | null;
    side?: string;
    operation?: { in: string[] };
  };
  const inScope = (fill: Fill, where: Where) =>
    where.tradingAccountId.in.includes(fill.account ?? 'account') &&
    where.executedAt !== null &&
    at(fill.minute) >= where.executedAt.gte &&
    at(fill.minute) < where.executedAt.lt;
  return {
    $queryRaw: jest.fn(),
    order: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn(({ where }: { where: Where }) =>
        Promise.resolve(
          fills.flatMap((fill, index) =>
            'asset' in fill &&
            inScope(fill, where) &&
            (!where.side || where.side === (fill.side ?? 'buy'))
              ? [
                  {
                    id: `order-${index}`,
                    tradingAccountId: fill.account ?? 'account',
                    assetId: fill.asset,
                    currencyCode: 'KRW',
                    grossAmount: D(fill.krw),
                    executedAt: at(fill.minute),
                    fxRateSnapshot: null,
                  },
                ]
              : [],
          ),
        ),
      ),
    },
    futuresExecution: {
      findMany: jest.fn(({ where }: { where: Where }) =>
        Promise.resolve(
          fills.flatMap((fill, index) =>
            'contract' in fill &&
            inScope(fill, where) &&
            (!where.operation ||
              where.operation.in.includes(fill.operation ?? 'open'))
              ? [
                  {
                    id: `execution-${index}`,
                    tradingAccountId: fill.account ?? 'account',
                    instrumentId: fill.contract,
                    notional: D(fill.usd),
                    leverage: fill.leverage ?? 1,
                    executedAt: at(fill.minute),
                    fxRateSnapshot: {
                      id: 'fx',
                      baseCurrency: 'USD',
                      quoteCurrency: 'KRW',
                      rate: D(1_000),
                      effectiveAt: at(0),
                      capturedAt: at(0),
                    },
                  },
                ]
              : [],
          ),
        ),
      ),
    },
  };
}

async function count(fills: Fill[], entry = member()) {
  const counts = await readEntryInstrumentCounts(database(fills) as never, {
    season: SEASON,
    rule: RULE,
    entries: [entry],
  });
  return counts.get(entry.id);
}

describe('the investment rule of a general season', () => {
  it('counts an instrument at exactly 5% and not one won below', async () => {
    expect(
      await count([
        { minute: 20, asset: 'exact', krw: '500000' },
        { minute: 20, asset: 'short', krw: '499999' },
      ]),
    ).toBe(1);
  });

  it('adds up several buys of one instrument', async () => {
    expect(
      await count([
        { minute: 20, asset: 'a', krw: '200000' },
        { minute: 30, asset: 'a', krw: '300000' },
        { minute: 20, asset: 'b', krw: '499999' },
      ]),
    ).toBe(1);
  });

  it('ignores sells, reductions, closes and liquidations', async () => {
    expect(
      await count([
        { minute: 20, asset: 'a', krw: '9000000', side: 'sell' },
        { minute: 20, contract: 'c1', usd: '9000', operation: 'reduce' },
        { minute: 20, contract: 'c2', usd: '9000', operation: 'close' },
        { minute: 20, contract: 'c3', usd: '9000', operation: 'liquidation' },
      ]),
    ).toBe(0);
  });

  it('takes the Futures position amount, never divided by leverage', async () => {
    expect(
      await count([{ minute: 20, contract: 'c', usd: '500', leverage: 100 }]),
    ).toBe(1);
  });

  it('counts BTC Spot and BTC Futures as two', async () => {
    expect(
      await count([
        { minute: 20, asset: 'btc', krw: '500000' },
        { minute: 20, contract: 'btc', usd: '500' },
      ]),
    ).toBe(2);
  });

  it('starts at the baseline: a buy before a reset is gone', async () => {
    const fills: Fill[] = [
      { minute: 20, asset: 'before', krw: '5000000' },
      { minute: 40, asset: 'after', krw: '500000' },
      { minute: 100, asset: 'at-the-end', krw: '500000' },
    ];
    expect(await count(fills)).toBe(2);
    expect(
      await count(
        fills,
        member({
          baselineAt: at(30),
          baselineReason: 'season_reset',
          // Whatever the row still says, a reset has nothing carried in.
          carriedInvestmentsJson: { 'spot:old': '9000000.00000000' },
        }),
      ),
    ).toBe(1);
  });

  it('gives each member of one batch their own baseline', async () => {
    const early = member({ id: 'early', tradingAccountId: 'early' });
    const late = member({
      id: 'late',
      tradingAccountId: 'late',
      baselineAt: at(50),
    });
    const counts = await readEntryInstrumentCounts(
      database([
        { minute: 20, asset: 'a', krw: '500000', account: 'early' },
        { minute: 20, asset: 'a', krw: '500000', account: 'late' },
      ]) as never,
      { season: SEASON, rule: RULE, entries: [early, late] },
    );
    expect([...counts]).toEqual([
      ['early', 1],
      ['late', 0],
    ]);
  });

  it('recognizes what was carried in, without a new buy and after a sale', async () => {
    const entry = member({
      carriedInvestmentsJson: {
        'spot:a': '500000.00000000',
        'futures:b': '700000.00000000',
        'spot:c': '499999.99999999',
      },
    });
    expect(await count([], entry)).toBe(2);
    expect(
      await count(
        [{ minute: 20, asset: 'a', krw: '500000', side: 'sell' }],
        entry,
      ),
    ).toBe(2);
  });

  it('adds a new buy to the carried amount: 300,000 + 200,000', async () => {
    const entry = member({
      carriedInvestmentsJson: { 'spot:a': '300000.00000000' },
    });
    expect(await count([], entry)).toBe(0);
    expect(
      await count([{ minute: 20, asset: 'a', krw: '199999' }], entry),
    ).toBe(0);
    expect(
      await count([{ minute: 20, asset: 'a', krw: '200000' }], entry),
    ).toBe(1);
  });

  it('recognizes nothing on a baseline of zero or below', async () => {
    const fills: Fill[] = [{ minute: 20, asset: 'a', krw: '500000' }];
    expect(await count(fills, member({ baselineKrw: D(0) }))).toBe(0);
    expect(await count(fills, member({ baselineKrw: null }))).toBe(0);
  });

  it.each([
    ['a missing record', null],
    ['a list', [] as never],
    ['a number instead of a string', { 'spot:a': 500_000 }],
    ['a negative amount', { 'spot:a': '-1.00000000' }],
  ])('refuses to judge on %s', async (_label, carriedInvestmentsJson) => {
    await expect(
      count([], member({ carriedInvestmentsJson })),
    ).rejects.toMatchObject({
      response: {
        error: { code: 'RANKING_QUALIFICATION_EXECUTION_EVIDENCE_INVALID' },
      },
    });
  });
});

describe('the stored rule', () => {
  const season = (count: number | null, ratio: string | null) => ({
    finalRankingMinInstruments: count,
    finalRankingMinInvestmentRatio: ratio === null ? null : D(ratio),
  });

  it('is absent for an older season and refused when half of it is', () => {
    expect(resolveGeneralSeasonRule(season(null, null))).toBeNull();
    for (const damaged of [
      season(3, null),
      season(null, '0.05'),
      season(0, '0.05'),
      season(3, '0'),
    ])
      expect(() => resolveGeneralSeasonRule(damaged)).toThrow();
  });

  it("is 5% of the member's own baseline, rounded up to the money grid", () => {
    const { minInvestmentKrw, minTradedInstrumentCount } = entryCriteria(
      RULE,
      D('12345678.90123457'),
    );
    expect([minTradedInstrumentCount, minInvestmentKrw.toFixed()]).toEqual([
      3,
      '617283.94506173',
    ]);
  });
});

describe('what a carry-over records', () => {
  const position = (
    direction: string,
    quantity: string,
    markPrice: string,
  ) => ({
    instrumentId: 'btc',
    direction,
    quantity,
    averageEntryPrice: '1.00000000',
    markPrice,
  });

  it('uses the prices and the rate of the baseline valuation', () => {
    expect(
      carriedInvestments({
        positionValues: [
          { assetId: 'samsung', valueKrw: '300000.00000000' },
        ] as never,
        futuresValuationJson: {
          positions: [
            position('long', '0.10000000', '50000.00000000'),
            position('short', '0.02000000', '50000.00000000'),
          ],
        } as never,
        usdKrwRate: '1400.00000000',
      }),
    ).toEqual({
      'spot:samsung': '300000.00000000',
      // Long and short added, at the Mark, not divided by leverage.
      'futures:btc': '8400000.00000000',
    });
  });

  it('records nothing for an account with cash only', () => {
    expect(
      carriedInvestments({ positionValues: [], futuresValuationJson: null }),
    ).toEqual({});
  });
});
