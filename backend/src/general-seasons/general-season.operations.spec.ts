jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import {
  approveGeneralSeason,
  prepareGeneralSeason,
  setGeneralSeasonRule,
} from './general-season.operations';

const DAY = 86_400_000;
const NOW = new Date('2026-12-31T00:00:00Z');
const RULE = {
  finalRankingMinInstruments: 3,
  finalRankingMinInvestmentRatio: '0.05',
};

function harness(change: Record<string, unknown> = {}) {
  const season = {
    id: 'gen_2027_s1',
    name: '일반시즌 1',
    status: 'draft',
    startAt: new Date(+NOW + 2 * DAY),
    endAt: new Date(+NOW + 30 * DAY),
    finalRankingMinInstruments: null,
    finalRankingMinInvestmentRatio: null,
    ...change,
  };
  const create = jest.fn();
  const update = jest.fn();
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    generalSeason: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === season.id ? season : null),
      ),
      findFirst: jest.fn().mockResolvedValue(null),
      create,
      update,
    },
  };
  return { tx: tx as never, season, create, update };
}
const schedule = {
  id: 'gen_2027_s2',
  name: '일반시즌 2',
  startAt: new Date(+NOW + 40 * DAY),
  endAt: new Date(+NOW + 70 * DAY),
};

describe('the final-ranking rule of a new general season', () => {
  it('is stored with the season when it is prepared', async () => {
    const h = harness();
    await prepareGeneralSeason(h.tx, schedule, NOW, true);
    expect(h.create).toHaveBeenCalledWith({
      data: expect.objectContaining(RULE) as unknown,
    });
  });

  it('must be there before the season can be approved', async () => {
    const without = harness();
    await expect(
      approveGeneralSeason(without.tx, 'gen_2027_s1', NOW, true),
    ).rejects.toThrow(/set-rule/);
    expect(without.update).not.toHaveBeenCalled();
    const { tx, update } = harness(RULE);
    await approveGeneralSeason(tx, 'gen_2027_s1', NOW, true);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each(['draft', 'scheduled'])(
    'can be put on an older %s season before its start',
    async (status) => {
      const h = harness({ status });
      await setGeneralSeasonRule(h.tx, 'gen_2027_s1', NOW, false);
      expect(h.update).not.toHaveBeenCalled();
      await setGeneralSeasonRule(h.tx, 'gen_2027_s1', NOW, true);
      expect(h.update).toHaveBeenCalledWith({
        where: { id: 'gen_2027_s1' },
        data: RULE,
      });
    },
  );

  it.each([
    ['running', { status: 'active', startAt: new Date(+NOW - DAY) }],
    ['settled', { status: 'settled', startAt: new Date(+NOW - DAY) }],
    [
      'started, though the worker is late',
      { status: 'scheduled', startAt: new Date(+NOW - 1) },
    ],
  ])('never changes for a season that is %s', async (_label, change) => {
    const h = harness(change);
    await expect(
      setGeneralSeasonRule(h.tx, 'gen_2027_s1', NOW, true),
    ).rejects.toThrow();
    expect(h.update).not.toHaveBeenCalled();
  });
});
