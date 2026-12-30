jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { Prisma } from '../generated/prisma/client';
import { assignRankingTier } from '../ranking/ranking-tier.policy';
import { rankEntries, SeasonRankingService } from './season-ranking.service';

const D = (value: string | number) => new Prisma.Decimal(value);
const entry = (id: string, change: Record<string, unknown> = {}) => ({
  id,
  userId: `user-${id}`,
  baselineKrw: D(10_000_000) as Prisma.Decimal | null,
  returnRate: D(0) as Prisma.Decimal | null,
  maxDrawdown: D(0),
  totalFillCount: 0,
  reachedReturnAt: new Date(0),
  excludedAt: null as Date | null,
  user: { status: 'active' },
  tradingAccount: { status: 'active', mode: 'general' },
  ...change,
});
const ids = (entries: ReturnType<typeof entry>[]) =>
  rankEntries(entries).map((row) => row.id);

describe('general season ranking', () => {
  it('orders by the season return only', () => {
    expect(
      ids([
        entry('small-account', { returnRate: D(30), baselineKrw: D(1_000) }),
        entry('loss', { returnRate: D(-5) }),
        entry('large-account', {
          returnRate: D(20),
          baselineKrw: D(90_000_000),
        }),
        entry('flat'),
      ]),
    ).toEqual(['small-account', 'large-account', 'flat', 'loss']);
  });

  it('breaks ties as season mode does, and always the same way', () => {
    const rows = [
      entry('d', { reachedReturnAt: new Date(2) }),
      entry('a', { maxDrawdown: D(5) }),
      entry('c', { reachedReturnAt: new Date(1) }),
    ];
    const first = ids(rows);
    expect(first.at(-1)).toBe('a');
    expect(ids([...rows].reverse())).toEqual(first);
  });

  it('needs no trade, but a positive baseline and an active account', () => {
    expect(
      ids([
        entry('never-traded'),
        entry('no-baseline', { baselineKrw: null }),
        entry('zero-baseline', { baselineKrw: D(0), returnRate: null }),
        entry('excluded', { excludedAt: new Date(0) }),
        entry('suspended', {
          tradingAccount: { status: 'suspended', mode: 'general' },
        }),
        entry('left', { user: { status: 'suspended' } }),
        entry('season-mode', {
          tradingAccount: { status: 'active', mode: 'season' },
        }),
      ]),
    ).toEqual(['never-traded']);
  });

  it('gives a lone participant a valid tier', () => {
    expect(assignRankingTier(1, 1)).toBe('master');
  });
});

describe('final settlement', () => {
  /** The database holds a general account opened during the season without an
   * entry, and says so to any query about the accounts. */
  const settle = async (
    entries: Array<Record<string, unknown>>,
    {
      rule = null as { count: number; ratio: string } | null,
      buys = [] as Array<Record<string, unknown>>,
    } = {},
  ) => {
    const results: unknown[][] = [];
    const tx = {
      $queryRaw: jest.fn((strings: TemplateStringsArray) =>
        Promise.resolve(
          strings.join('?').includes('"trading_accounts"')
            ? [{ missing: true, id: 'opened-during-the-season' }]
            : [{ id: 'locked' }],
        ),
      ),
      $executeRaw: jest.fn((_sql: TemplateStringsArray, ...values: unknown[]) =>
        Promise.resolve(results.push(values)),
      ),
      generalSeason: {
        findUnique: jest.fn().mockResolvedValue({
          id: 's1',
          status: 'ended',
          startAt: new Date(0),
          endAt: new Date(1_000),
          finalRankingMinInstruments: rule?.count ?? null,
          finalRankingMinInvestmentRatio: rule ? D(rule.ratio) : null,
        }),
        update: jest.fn().mockResolvedValue({ id: 's1' }),
      },
      generalSeasonEntry: {
        findMany: jest.fn().mockResolvedValue(entries),
      },
      order: {
        findMany: jest.fn().mockResolvedValue(buys),
        count: jest.fn().mockResolvedValue(0),
      },
      futuresExecution: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new SeasonRankingService(
      {
        $transaction: (work: (client: typeof tx) => unknown) => work(tx),
      } as never,
      {} as never,
    );
    const settled = service.finalize('s1');
    return { ranked: await settled.catch(() => 'failed'), results, tx };
  };
  const closed = (id: string, total: number) =>
    entry(id, { closingTotalKrw: D(total) });

  it('settles although a member who opened an account during it never entered', async () => {
    const { ranked, results, tx } = await settle([
      closed('winner', 12_000_000),
      closed('flat', 10_000_000),
    ]);
    expect(ranked).toBe(2);
    expect(tx.generalSeason.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'settled',
          rankedCount: 2,
        }) as unknown,
      }),
    );
    // Results are written for the entries only.
    expect(results).toHaveLength(1);
    expect(results[0][1]).toEqual(['winner', 'flat']);
  });

  it('settles a season nobody entered, with no result at all', async () => {
    const { ranked, results } = await settle([]);
    expect(ranked).toBe(0);
    expect(results[0][1]).toEqual([]);
  });

  it('still waits for a participant whose closing total is missing', async () => {
    const { ranked, results, tx } = await settle([
      closed('winner', 12_000_000),
      entry('waiting', { closingTotalKrw: null }),
    ]);
    expect(ranked).toBeNull();
    expect(results).toEqual([]);
    expect(tx.generalSeason.update).not.toHaveBeenCalled();
  });

  it('settles an old automatic entry like any other', async () => {
    const { ranked } = await settle([
      entry('opened-by-an-old-version', {
        baselineReason: 'account_opened',
        closingTotalKrw: D(10_500_000),
      }),
    ]);
    expect(ranked).toBe(1);
  });

  describe('with a final-ranking rule', () => {
    const rule = { count: 3, ratio: '0.05' };
    /** Took part from the start; `carried` is what they brought in. */
    const member = (
      id: string,
      total: number,
      carried: Record<string, string> = {},
      change: Record<string, unknown> = {},
    ) =>
      entry(id, {
        tradingAccountId: `account-${id}`,
        baselineAt: new Date(0),
        baselineReason: 'carry_over',
        carriedInvestmentsJson: carried,
        closingTotalKrw: D(total),
        ...change,
      });
    const buy = (id: string, assetId: string, krw: string) => ({
      id: `${id}-${assetId}-${krw}`,
      tradingAccountId: `account-${id}`,
      assetId,
      currencyCode: 'KRW',
      grossAmount: D(krw),
      executedAt: new Date(500),
      fxRateSnapshot: null,
    });
    const diversified = {
      'spot:a': '500000.00000000',
      'spot:b': '500000.00000000',
      'futures:c': '500000.00000000',
    };
    /** The columns of the one result statement, by entry id. */
    const resultOf = (results: unknown[][], id: string) => {
      const values = results[0].filter(Array.isArray) as unknown[][];
      const [ids, pnl, rate, rank, tier, qualified, instruments] = values;
      const row = ids.indexOf(id);
      return {
        pnl: pnl[row],
        rate: rate[row],
        rank: rank[row],
        tier: tier[row],
        qualified: qualified[row],
        instruments: instruments[row],
      };
    };

    it('leaves out a member who never traded, whom the live ranking shows', async () => {
      const entries = [
        member('never-traded', 13_000_000),
        member('investor', 11_000_000, diversified),
      ];
      expect(rankEntries(entries)).toHaveLength(2);

      const { ranked, results, tx } = await settle(entries, { rule });
      expect(ranked).toBe(1);
      // The result stays; only the rank and the tier are missing.
      expect(resultOf(results, 'never-traded')).toEqual({
        pnl: '3000000.00000000',
        rate: '30.00000000',
        rank: null,
        tier: null,
        qualified: false,
        instruments: 0,
      });
      expect(resultOf(results, 'investor')).toEqual({
        pnl: '1000000.00000000',
        rate: '10.00000000',
        rank: 1,
        tier: 'master',
        qualified: true,
        instruments: 3,
      });
      // "N명 중" is the number that qualified.
      expect(tx.generalSeason.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ rankedCount: 1 }) as unknown,
        }),
      );
    });

    it('takes tier shares from the qualified members only', async () => {
      const qualified = Array.from({ length: 10 }, (_, index) =>
        member(`q${index}`, 12_000_000 - index * 1_000, diversified),
      );
      const others = Array.from({ length: 90 }, (_, index) =>
        member(`u${index}`, 20_000_000 + index),
      );
      const { ranked, results } = await settle([...others, ...qualified], {
        rule,
      });
      expect(ranked).toBe(10);
      expect(
        qualified.map((row) => {
          const { rank, tier } = resultOf(results, row.id);
          return [rank, tier];
        }),
      ).toEqual(
        qualified.map((_, index) => [
          index + 1,
          assignRankingTier(index + 1, 10),
        ]),
      );
    });

    it('adds what was bought to what was carried in', async () => {
      const carried = {
        ...diversified,
        'futures:c': '300000.00000000',
      };
      const short = await settle([member('m', 11_000_000, carried)], { rule });
      expect(resultOf(short.results, 'm')).toMatchObject({
        qualified: false,
        instruments: 2,
      });
      const carriedSpot = { ...diversified, 'spot:b': '300000.00000000' };
      const bought = await settle([member('m', 11_000_000, carriedSpot)], {
        rule,
        buys: [buy('m', 'b', '150000'), buy('m', 'b', '50000')],
      });
      expect(resultOf(bought.results, 'm')).toMatchObject({
        qualified: true,
        instruments: 3,
      });
    });

    it('settles normally when nobody qualifies', async () => {
      const { ranked, results, tx } = await settle(
        [member('a', 12_000_000), member('b', 9_000_000)],
        { rule },
      );
      expect(ranked).toBe(0);
      expect(
        ['a', 'b'].map((id) => {
          const { rank, tier, qualified } = resultOf(results, id);
          return [rank, tier, qualified];
        }),
      ).toEqual([
        [null, null, false],
        [null, null, false],
      ]);
      expect(tx.generalSeason.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'settled',
            rankedCount: 0,
          }) as unknown,
        }),
      );
    });

    it('judges nobody an operator excluded', async () => {
      const { results } = await settle(
        [
          member('investor', 11_000_000, diversified),
          member('excluded', 0, diversified, {
            closingTotalKrw: null,
            excludedAt: new Date(700),
          }),
        ],
        { rule },
      );
      expect(resultOf(results, 'excluded')).toEqual({
        pnl: null,
        rate: null,
        rank: null,
        tier: null,
        qualified: null,
        instruments: null,
      });
    });

    it('writes nothing at all when the evidence is damaged', async () => {
      const { ranked, results, tx } = await settle(
        [
          member('investor', 11_000_000, diversified),
          member('damaged', 12_000_000, {}, { carriedInvestmentsJson: null }),
        ],
        { rule },
      );
      expect(ranked).toBe('failed');
      expect(results).toEqual([]);
      expect(tx.generalSeason.update).not.toHaveBeenCalled();
    });
  });

  it('judges nobody in a season from before the rule', async () => {
    const { ranked, results, tx } = await settle([
      closed('never-traded', 11_000_000),
    ]);
    expect(ranked).toBe(1);
    expect(tx.order.findMany).not.toHaveBeenCalled();
    const values = results[0].filter(Array.isArray) as unknown[][];
    expect(values.slice(5)).toEqual([[null], [null]]);
  });
});
