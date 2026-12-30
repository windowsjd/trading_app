jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { createApiError } from '../common/api-error';
import { GeneralSeasonCycleService } from './general-season-cycle.service';
import { SeasonBoundaryService } from './season-boundary.service';

const MINUTE = 60_000;
const from = (minutes: number) => new Date(Date.now() + minutes * MINUTE);

/** The real cycle and boundary services on a database that records writes. */
function harness(startAt: Date, endAt: Date) {
  const season = {
    id: 's1',
    status: 'scheduled',
    startAt,
    endAt,
    rankingCapturedAt: null,
  };
  const seasons = [season];
  const entryWrites = jest.fn();
  const prisma = {
    $executeRaw: entryWrites,
    generalSeason: {
      findMany: jest.fn().mockResolvedValue(seasons),
      updateMany: jest.fn(({ data }: { data: { status?: string } }) => {
        const changed = data.status && data.status !== season.status;
        if (data.status) season.status = data.status;
        return Promise.resolve({ count: changed ? 1 : 0 });
      }),
    },
    generalSeasonEntry: {
      findMany: jest.fn().mockResolvedValue([]),
      create: entryWrites,
      createMany: entryWrites,
      upsert: entryWrites,
      update: entryWrites,
    },
    $transaction: entryWrites,
  };
  const ranking = {
    refresh: jest.fn().mockResolvedValue(null),
    finalize: jest.fn().mockResolvedValue(0),
    hasUnrankedEntrants: jest.fn().mockResolvedValue(false),
    republish: jest.fn(),
  };
  const cycle = new GeneralSeasonCycleService(
    prisma as never,
    new SeasonBoundaryService(prisma as never, {} as never),
    ranking as never,
  );
  return { cycle, entryWrites, ranking, seasons };
}

describe('GeneralSeasonCycleService', () => {
  it('never enters anyone, however often it passes over a running season', async () => {
    const { cycle, entryWrites, ranking } = harness(from(-10), from(10));
    const passes = [await cycle.run(), await cycle.run(), await cycle.run()];
    expect(passes.map((pass) => pass.started)).toEqual([['s1'], [], []]);
    expect(entryWrites).not.toHaveBeenCalled();
    expect(ranking.finalize).not.toHaveBeenCalled();
  });

  it('settles an ended season without waiting for accounts that never entered', async () => {
    const { cycle, entryWrites, ranking } = harness(from(-20), from(-10));
    const pass = await cycle.run();
    expect([pass.ended, pass.settledSeasons]).toEqual([['s1'], ['s1']]);
    expect(pass.boundaryAccountsWaiting).toBe(0);
    expect(ranking.finalize).toHaveBeenCalledTimes(1);
    expect(entryWrites).not.toHaveBeenCalled();
  });

  it('reports damaged evidence of an ended season and keeps the running one going', async () => {
    const { cycle, seasons, ranking } = harness(from(-20), from(-10));
    seasons.push({
      id: 's2',
      status: 'active',
      startAt: from(-5),
      endAt: from(10),
      rankingCapturedAt: null,
    });
    ranking.finalize.mockRejectedValue(
      createApiError('RANKING_QUALIFICATION_FX_EVIDENCE_MISSING', 'x', 500),
    );
    const pass = await cycle.run();
    expect(pass.settledSeasons).toEqual([]);
    expect(pass.failedSeasons).toEqual([
      { seasonId: 's1', code: 'RANKING_QUALIFICATION_FX_EVIDENCE_MISSING' },
    ]);
    expect(ranking.refresh).toHaveBeenCalledWith('s2');
  });
});
