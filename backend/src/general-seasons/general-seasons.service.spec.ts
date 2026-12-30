jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { Prisma } from '../generated/prisma/client';
import { RankingService } from '../ranking/ranking.service';
import { GeneralSeasonsService } from './general-seasons.service';

const D = (value: string | number) => new Prisma.Decimal(value);
const MINUTE = 60_000;
const from = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
const season = (id: string, start: number, end: number) => ({
  id,
  name: `시즌 ${id}`,
  status: 'active',
  startAt: from(start),
  endAt: from(end),
  settledAt: null,
  rankingCapturedAt: null,
  rankedCount: 0,
});
type Season = ReturnType<typeof season>;

/** `/current` of a member whose account was opened `opened` minutes from now
 * and whose stored entry is `entry`. */
async function current({
  seasons,
  opened,
  entry = null,
}: {
  seasons: Season[];
  opened: number;
  entry?: Record<string, unknown> | null;
}) {
  const writes = jest.fn();
  const account = { id: 'account', status: 'active', openedAt: from(opened) };
  const tx = {
    generalSeason: {
      findMany: jest.fn(({ where }: { where: { endAt?: { lte: Date } } }) =>
        Promise.resolve(
          where.endAt
            ? seasons
                .filter((row) => row.endAt <= where.endAt!.lte)
                .map((row) => ({ endAt: row.endAt, entries: [] }))
            : seasons,
        ),
      ),
      findFirst: jest.fn().mockResolvedValue(null),
      create: writes,
    },
    tradingAccount: { findFirst: jest.fn().mockResolvedValue(account) },
    generalSeasonEntry: {
      findUnique: jest.fn().mockResolvedValue(entry),
      create: writes,
      upsert: writes,
      update: writes,
    },
    generalAccountReset: { count: jest.fn().mockResolvedValue(0) },
  };
  const service = new GeneralSeasonsService(
    {
      $transaction: (work: (client: typeof tx) => unknown) => work(tx),
    } as never,
    {} as never,
  );
  const { data } = await service.getCurrent('user');
  expect(writes).not.toHaveBeenCalled();
  return data;
}

describe('the current season of a member', () => {
  it.each([
    ['long before the season', -500],
    ['at its start', -10],
    ['during it', -1],
  ])('asks an account opened %s to enter', async (_label, opened) => {
    const data = await current({ seasons: [season('s1', -10, 10)], opened });
    expect([
      data.state,
      data.me?.state,
      data.me?.reason,
      data.me?.entryId,
    ]).toEqual(['active', 'entry_required', 'ENTRY_REQUIRED', null]);
    expect(data.entry).toEqual({
      resetAvailable: true,
      resetReason: null,
      targetKrwBalance: '10000000.00000000',
    });
    expect([data.reset?.available, data.reset?.reason]).toEqual([
      false,
      'ENTRY_REQUIRED',
    ]);
  });

  it('asks for nothing before a season and between two', async () => {
    const before = await current({
      seasons: [season('s1', 10, 20)],
      opened: -1,
    });
    expect([before.state, before.me, before.entry]).toEqual([
      'upcoming',
      null,
      null,
    ]);
    const between = await current({
      seasons: [season('s1', -20, -10), season('s2', 10, 20)],
      opened: -15,
    });
    expect([between.state, between.entry, between.me?.reason]).toEqual([
      'settling',
      null,
      'SEASON_SETTLING',
    ]);
  });

  it.each(['carry_over', 'account_opened'])(
    'reads an entry with the baseline %s, waiting for its first rank',
    async (baselineReason) => {
      const data = await current({
        seasons: [season('s1', -10, 10)],
        opened: -5,
        entry: {
          id: 'entry',
          baselineKrw: D(10_000_000),
          baselineAt: from(-5),
          baselineReason,
          totalAssetKrw: D(10_000_000),
          returnRate: D(0),
          currentRank: null,
          excludedAt: null,
          valuedAt: from(-5),
        },
      });
      expect([
        data.me?.state,
        data.me?.reason,
        data.me?.baselineReason,
        data.me?.rankingCapturedAt,
        data.entry,
      ]).toEqual(['preparing', 'RANKING_PENDING', baselineReason, null, null]);
    },
  );

  it('exposes the active season rankingCapturedAt apart from entry valuedAt, matching getRanking', async () => {
    const valuedAt = from(-15);
    const rankingCapturedAt = new Date(from(-10).getTime() + 1);
    const activeSeason = {
      ...season('s1', -30, 30),
      rankingCapturedAt,
      rankedCount: 10,
    };
    const rankedEntry = {
      id: 'entry-1',
      userId: 'user',
      baselineKrw: D(10_000_000),
      baselineAt: from(-25),
      baselineReason: 'carry_over',
      totalAssetKrw: D(10_001_751),
      returnRate: D('0.01751000'),
      maxDrawdown: D(0),
      totalFillCount: 1,
      reachedReturnAt: valuedAt,
      currentRank: 3,
      excludedAt: null,
      valuedAt,
    };
    const data = await current({
      seasons: [activeSeason],
      opened: -100,
      entry: rankedEntry,
    });
    expect(data.me).toMatchObject({
      state: 'ranked',
      rank: 3,
      participantCount: 10,
      tier: 'platinum',
      returnRate: '0.01751000',
      totalAssetKrw: '10001751.00000000',
      valuedAt: valuedAt.toISOString(),
      rankingCapturedAt: rankingCapturedAt.toISOString(),
    });
    const tx = {
      generalSeason: {
        findMany: jest.fn().mockResolvedValue([activeSeason]),
        findUnique: jest.fn().mockResolvedValue(activeSeason),
      },
      generalSeasonEntry: {
        findFirst: jest.fn().mockResolvedValue(rankedEntry),
        count: jest.fn().mockResolvedValue(10),
        findMany: jest.fn().mockResolvedValue([
          {
            ...rankedEntry,
            user: { nickname: 'mic', profileImageUrl: null },
          },
        ]),
      },
    };
    const prisma = {
      $transaction: (work: (client: typeof tx) => unknown) => work(tx),
    } as never;
    const ranking = await new GeneralSeasonsService(
      prisma,
      new RankingService(prisma),
    ).getRanking('user', {
      scope: 'all',
      seasonId: 's1',
      limit: '3',
      offset: '0',
    });
    expect(ranking.data.capturedAt).toBe(data.me?.rankingCapturedAt);
    expect(ranking.data.myRanking).toMatchObject({
      state: 'available',
      rank: data.me?.rank,
      provisionalTier: data.me?.tier,
      returnRate: data.me?.returnRate,
      totalAssetKrw: data.me?.totalAssetKrw,
      capturedAt: data.me?.rankingCapturedAt,
    });
  });

  it('returns null rankingCapturedAt while a season is settling', async () => {
    const ended = {
      ...season('s1', -30, -5),
      rankingCapturedAt: from(-10),
      rankedCount: 10,
    };
    const data = await current({ seasons: [ended], opened: -100 });
    expect(data.state).toBe('settling');
    expect(data.me?.rankingCapturedAt).toBeNull();
  });
});

describe('the final-ranking eligibility of a member', () => {
  const RULE = {
    finalRankingMinInstruments: 3 as number | null,
    finalRankingMinInvestmentRatio: D('0.05') as Prisma.Decimal | null,
  };
  const NO_RULE = {
    finalRankingMinInstruments: null,
    finalRankingMinInvestmentRatio: null,
  };
  const entry = (change: Record<string, unknown> = {}) => ({
    id: 'entry',
    userId: 'user',
    tradingAccountId: 'account',
    baselineKrw: D(10_000_000) as Prisma.Decimal | null,
    baselineAt: from(-9),
    baselineReason: 'carry_over',
    carriedInvestmentsJson: { 'spot:a': '700000.00000000' },
    excludedAt: null,
    finalQualified: null as boolean | null,
    finalRecognizedInstrumentCount: null as number | null,
    ...change,
  });

  function service(row: Record<string, unknown>, mine: unknown) {
    const reads = jest.fn().mockResolvedValue([]);
    const tx = {
      generalSeason: {
        findMany: jest.fn().mockResolvedValue([row]),
        findUnique: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(where.id === row.id ? row : null),
        ),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      generalSeasonEntry: {
        findFirst: jest.fn(
          ({ where }: { where: { finalQualified?: boolean } }) => {
            const found = mine as { finalQualified: boolean | null } | null;
            return Promise.resolve(
              where.finalQualified === undefined ||
                found?.finalQualified === where.finalQualified
                ? found
                : null,
            );
          },
        ),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      order: { findMany: reads, count: jest.fn().mockResolvedValue(0) },
      futuresExecution: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = {
      $transaction: (work: (client: typeof tx) => unknown) => work(tx),
    } as never;
    return {
      reads,
      service: new GeneralSeasonsService(prisma, new RankingService(prisma)),
    };
  }
  const running = (rule: object = RULE) => ({
    ...season('s1', -10, 10),
    ...rule,
  });
  const settled = (rankedCount: number, rule: object = RULE) => ({
    ...season('s1', -30, -10),
    status: 'settled',
    settledAt: from(-5),
    rankingCapturedAt: from(-10),
    rankedCount,
    ...rule,
  });

  it("answers in season mode's shape, from the member's own baseline", async () => {
    const h = service(running(), entry());
    const { data } = await h.service.getQualification('user');
    expect(data).toMatchObject({
      state: 'available',
      basis: 'provisional',
      season: { id: 's1', status: 'active' },
      criteria: {
        rule: 'investment',
        minTradedInstrumentCount: 3,
        minInvestmentRatio: '0.0500',
        minInvestmentKrw: '500000.00000000',
        minTurnoverRatio: null,
        minRecognizedTurnoverKrw: null,
      },
      tradedInstrumentCount: 1,
      remainingTradedInstrumentCount: 2,
      tradedInstrumentRequirementMet: false,
      recognizedTurnoverKrw: null,
      remainingRecognizedTurnoverKrw: null,
      turnoverRequirementMet: null,
      qualified: false,
    });
    // Only this member's own account was read.
    const [{ where }] = h.reads.mock.calls[0] as [
      { where: { tradingAccountId: { in: string[] } } },
    ];
    expect(where.tradingAccountId.in).toEqual(['account']);
  });

  it.each([
    ['not_applicable', running(NO_RULE), entry()],
    ['not_joined', running(), null],
    ['unavailable', running(), entry({ excludedAt: from(-1) })],
    ['unavailable', running(), entry({ baselineKrw: D(0) })],
  ])('is %s without reading any fill', async (state, row, mine) => {
    const h = service(row, mine);
    const { data } = await h.service.getQualification('user');
    expect([data.state, data.qualified, data.criteria]).toEqual([
      state,
      null,
      null,
    ]);
    expect(h.reads).not.toHaveBeenCalled();
  });

  it('reads the stored verdict once the season is settled', async () => {
    const h = service(
      settled(4),
      entry({ finalQualified: false, finalRecognizedInstrumentCount: 2 }),
    );
    const { data } = await h.service.getQualification('user', {
      seasonId: 's1',
    });
    expect([data.basis, data.tradedInstrumentCount, data.qualified]).toEqual([
      'final',
      2,
      false,
    ]);
    expect(h.reads).not.toHaveBeenCalled();
    // A verdict its own count contradicts is never shown.
    await expect(
      service(
        settled(4),
        entry({ finalQualified: true, finalRecognizedInstrumentCount: 2 }),
      ).service.getQualification('user', { seasonId: 's1' }),
    ).rejects.toMatchObject({
      response: { error: { code: 'FINAL_RESULTS_INTEGRITY' } },
    });
  });

  it('tells the settled ranking apart: not qualified, nobody qualified, no rule', async () => {
    const read = async (row: object, mine: unknown) => {
      const { data } = await service(row as never, mine).service.getRanking(
        'user',
        { seasonId: 's1' },
      );
      return [
        data.state,
        'reason' in data ? data.reason : null,
        'reason' in data.myRanking ? data.myRanking.reason : null,
      ];
    };
    const missed = entry({
      finalQualified: false,
      finalRecognizedInstrumentCount: 0,
    });
    expect(await read(settled(0), missed)).toEqual([
      'unavailable',
      'NO_QUALIFIED_PARTICIPANTS',
      'FINAL_RANKING_NOT_QUALIFIED',
    ]);
    expect(await read(settled(0, NO_RULE), null)).toEqual([
      'available',
      null,
      'MY_RANKING_UNAVAILABLE',
    ]);
  });
});
