jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { Prisma } from '../generated/prisma/client';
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
        data.entry,
      ]).toEqual(['preparing', 'RANKING_PENDING', baselineReason, null]);
    },
  );
});
