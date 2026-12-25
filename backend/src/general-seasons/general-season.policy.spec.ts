jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { Prisma, type GeneralSeasonStatus } from '../generated/prisma/client';
import {
  advanceStanding,
  assertSeasonSchedule,
  firstRankingWaitMs,
  FIRST_RANKING_WAIT_MS,
  generalSeasonPhase,
  isChoiceOpen,
  rankingRefreshMs,
  RANKING_REFRESH_MS,
  seasonReturnRate,
} from './general-season.policy';

const D = (value: string | number) => new Prisma.Decimal(value);
// The planned first season: KST midnights, the end exclusive.
const startAt = new Date('2027-01-02T00:00:00+09:00');
const endAt = new Date('2027-04-01T00:00:00+09:00');
const at = (instant: Date, ms: number) => new Date(instant.getTime() + ms);
const season = (status: GeneralSeasonStatus) => ({ status, startAt, endAt });

describe('general season phase', () => {
  it('starts at the start instant and ends at the end instant, exactly', () => {
    const approved = season('scheduled');
    expect(generalSeasonPhase(approved, at(startAt, -1))).toBe('scheduled');
    expect(generalSeasonPhase(approved, startAt)).toBe('active');
    expect(generalSeasonPhase(approved, at(endAt, -1))).toBe('active');
    expect(generalSeasonPhase(approved, endAt)).toBe('ended');
  });

  it('keeps UTC instants of KST midnights', () => {
    expect(startAt.toISOString()).toBe('2027-01-01T15:00:00.000Z');
    expect(endAt.toISOString()).toBe('2027-03-31T15:00:00.000Z');
  });

  it('never opens an unapproved or canceled season, whatever the date', () => {
    for (const status of ['draft', 'canceled'] as const)
      for (const now of [at(startAt, -1), startAt, endAt])
        expect(generalSeasonPhase(season(status), now)).toBe('inactive');
  });

  it('judges by the clock when the worker is late, and stays settled', () => {
    expect(generalSeasonPhase(season('active'), endAt)).toBe('ended');
    expect(generalSeasonPhase(season('settled'), startAt)).toBe('settled');
  });

  it('opens the choice from its own instant until the start', () => {
    const upcoming = {
      ...season('scheduled'),
      choiceOpensAt: at(startAt, -86_400_000),
    };
    expect(isChoiceOpen(upcoming, at(upcoming.choiceOpensAt, -1))).toBe(false);
    expect(isChoiceOpen(upcoming, upcoming.choiceOpensAt)).toBe(true);
    expect(isChoiceOpen(upcoming, at(startAt, -1))).toBe(true);
    expect(isChoiceOpen(upcoming, startAt)).toBe(false);
    expect(
      isChoiceOpen({ ...upcoming, status: 'draft' }, at(startAt, -1)),
    ).toBe(false);
  });
});

describe('season return', () => {
  it('measures from the season baseline, not from the initial capital', () => {
    expect(seasonReturnRate(D(18_000_000), D(15_000_000))?.toFixed(8)).toBe(
      '20.00000000',
    );
    expect(seasonReturnRate(D(9_000_000), D(10_000_000))?.toFixed(8)).toBe(
      '-10.00000000',
    );
  });

  it('separates an actual 0% from a baseline nothing can be measured from', () => {
    expect(seasonReturnRate(D(10), D(10))?.toFixed(8)).toBe('0.00000000');
    expect(seasonReturnRate(D(0), D(10))?.toFixed(8)).toBe('-100.00000000');
    expect(seasonReturnRate(D(10), D(0))).toBeNull();
    expect(seasonReturnRate(D(10), D(-5))).toBeNull();
    expect(seasonReturnRate(D(10), null)).toBeNull();
  });
});

describe('tie-break evidence', () => {
  const start = {
    peakTotalKrw: D(100),
    maxDrawdown: D(0),
    returnRate: D(0),
    reachedReturnAt: startAt,
  };
  const value = (totalKrw: number, ms: number) => ({
    totalKrw: D(totalKrw),
    baselineKrw: D(100),
    at: at(startAt, ms),
  });

  it('keeps the peak, the worst drawdown and when the return was reached', () => {
    const up = advanceStanding(start, value(200, 1));
    const down = advanceStanding(up, value(150, 2));
    const same = advanceStanding(down, value(150, 3));
    const back = advanceStanding(same, value(200, 4));
    expect(down.maxDrawdown.toFixed(2)).toBe('25.00');
    expect(same.reachedReturnAt).toEqual(at(startAt, 2));
    expect([
      back.peakTotalKrw?.toFixed(0),
      back.maxDrawdown.toFixed(2),
      back.returnRate?.toFixed(2),
      back.reachedReturnAt?.getTime(),
    ]).toEqual(['200', '25.00', '100.00', at(startAt, 4).getTime()]);
  });
});

describe('ranking cadence', () => {
  const lasting = (minutes: number) => ({
    ...season('active'),
    endAt: at(startAt, minutes * 60_000),
  });

  it('uses the fixed intervals for a real season', () => {
    expect(rankingRefreshMs(season('active'))).toBe(RANKING_REFRESH_MS);
    expect(firstRankingWaitMs(season('active'))).toBe(FIRST_RANKING_WAIT_MS);
  });

  it('is fast enough to look at in a ten-minute development season', () => {
    expect(rankingRefreshMs(lasting(10))).toBe(30_000);
    expect(firstRankingWaitMs(lasting(10))).toBe(120_000);
  });
});

describe('season schedule input', () => {
  const valid = {
    name: '첫 정규 시즌',
    startAt,
    endAt,
    choiceOpensAt: at(startAt, -1),
  };
  it.each([
    ['an empty name', { name: ' ' }],
    ['an end before the start', { endAt: startAt }],
    ['a choice after the start', { choiceOpensAt: at(startAt, 1) }],
    ['an unreadable instant', { startAt: new Date('x') }],
  ])('refuses %s', (_label, change) => {
    expect(() => assertSeasonSchedule({ ...valid, ...change })).toThrow();
  });
  it('accepts the planned first season', () => {
    expect(() => assertSeasonSchedule(valid)).not.toThrow();
  });
});
