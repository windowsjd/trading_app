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
    status = 'ended',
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
          status,
          startAt: new Date(0),
          endAt: new Date(1_000),
        }),
        update: jest.fn().mockResolvedValue({ id: 's1' }),
      },
      generalSeasonEntry: {
        findMany: jest.fn().mockResolvedValue(entries),
      },
    };
    const service = new SeasonRankingService(
      {
        $transaction: (work: (client: typeof tx) => unknown) => work(tx),
      } as never,
      {} as never,
    );
    return { ranked: await service.finalize('s1'), results, tx };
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
});
