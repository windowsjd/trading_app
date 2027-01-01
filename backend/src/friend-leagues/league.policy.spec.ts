jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { Prisma } from '../generated/prisma/client';
import {
  carryOverReset,
  type DailyStanding,
  dateText,
  formatGap,
  kstDateColumn,
  leagueReturnRate,
  nextLeaderState,
  normalizeLeagueName,
  rankByReturn,
  roundDayNumber,
  roundDaysLeft,
  roundEndAt,
  winnerText,
} from './league.policy';

const D = (value: string | number) => new Prisma.Decimal(value);
const kst = (text: string) => new Date(`${text}+09:00`);
const START = kst('2026-01-05T15:30:00');
const END = roundEndAt(START);
const DAY = 86_400_000;
/** DATE column value of the n-th KST day of the round (1-14). */
const day = (n: number) =>
  new Date(kstDateColumn(START).getTime() + (n - 1) * DAY);

describe('league name', () => {
  it('trims, collapses spaces and allows 1-20 characters', () => {
    expect(normalizeLeagueName('  주식   처음방 ')).toBe('주식 처음방');
    expect(normalizeLeagueName('가'.repeat(20))).toHaveLength(20);
    expect(normalizeLeagueName('👨‍👩‍👧 리그')).toBe('👨‍👩‍👧 리그');
    for (const bad of [
      '',
      '   ',
      '가'.repeat(21),
      'a\u202eb',
      'a\u0000b',
      '\u200b',
      7,
      null,
    ])
      expect(normalizeLeagueName(bad)).toBeNull();
  });
});

describe('round dates', () => {
  it('runs 14 KST days including the first: 5 January to the end of the 18th', () => {
    expect(END.toISOString()).toBe('2026-01-18T15:00:00.000Z');
    expect(dateText(kstDateColumn(new Date(END.getTime() - 1)))).toBe(
      '2026-01-18',
    );
    // The next round starts at that midnight and is exactly 14 days.
    expect(roundEndAt(END).getTime() - END.getTime()).toBe(14 * DAY);
    // Created one minute before or after a KST midnight.
    expect(roundEndAt(kst('2026-01-05T23:59:59')).getTime()).toBe(
      END.getTime(),
    );
    expect(roundEndAt(kst('2026-01-06T00:00:00')).getTime()).toBe(
      END.getTime() + DAY,
    );
  });

  it('counts days left to the last day', () => {
    expect(roundDaysLeft(END, START)).toBe(13);
    expect(roundDaysLeft(END, kst('2026-01-18T00:00:01'))).toBe(0);
    expect(roundDaysLeft(END, kst('2026-01-20T00:00:00'))).toBe(0);
    expect(roundDayNumber(START, day(1))).toBe(1);
    expect(roundDayNumber(START, day(14))).toBe(14);
  });
});

describe('league return', () => {
  it('starts at 0% whatever the account did before', () => {
    expect(
      leagueReturnRate({
        carryIndex: D(1),
        baseIndex: D('1.734'),
        index: D('1.734'),
      }).toFixed(2),
    ).toBe('0.00');
  });

  it('carries a loss over a reset: -40% then +10% is -34%', () => {
    const carryIndex = carryOverReset({
      carryIndex: D(1),
      baseIndex: D('1.25'),
      closingIndex: D('0.75'),
    });
    expect(carryIndex.toString()).toBe('0.6');
    expect(
      leagueReturnRate({
        carryIndex,
        baseIndex: D(1),
        index: D('1.1'),
      }).toFixed(2),
    ).toBe('-34.00');
  });

  it('shares ranks of returns that are equal at two places (1, 1, 3)', () => {
    const rows = [
      { id: 'c', returnRate: D('1.004') },
      { id: 'a', returnRate: D('4.401') },
      { id: 'b', returnRate: D('4.399') },
      { id: 'd', returnRate: D('1.0049') },
      { id: 'e', returnRate: D('-3') },
    ];
    expect(
      rankByReturn(rows).map(({ entry, rank }) => [entry.id, rank]),
    ).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 3],
      ['d', 3],
      ['e', 5],
    ]);
  });
});

describe('leader line', () => {
  const none = {
    announcedLeaderEntryId: null,
    candidateLeaderEntryId: null,
    candidateLeaderCount: 0,
  };
  const step = (
    state: Parameters<typeof nextLeaderState>[0],
    leaders: string[],
  ) => nextLeaderState(state, leaders);

  it('announces a new sole leader after two refreshes in a row', () => {
    let state = step(step(none, ['a']), ['a']);
    // The first leader of a round overtook nobody.
    expect(state.announce).toBeNull();
    expect(state.announcedLeaderEntryId).toBe('a');
    state = step(state, ['b']);
    expect(state.announce).toBeNull();
    state = step(state, ['b']);
    expect(state.announce).toEqual({
      leaderEntryId: 'b',
      overtakenEntryId: 'a',
    });
    expect(step(state, ['b']).announce).toBeNull();
  });

  it('does not announce a flicker or a shared first place', () => {
    let state = step(step(none, ['a']), ['a']);
    state = step(state, ['b']);
    state = step(state, ['a']);
    state = step(state, ['b']);
    expect(state.announce).toBeNull();
    state = step(state, ['a', 'b']);
    expect(state.announce).toBeNull();
    expect(state.announcedLeaderEntryId).toBe('a');
    expect(state.candidateLeaderCount).toBe(0);
    expect(step(state, []).announcedLeaderEntryId).toBe('a');
  });
});

describe('winner sentence', () => {
  type Rates = Record<string, string>;
  const ranked = (rates: Rates) =>
    rankByReturn(
      Object.entries(rates).map(([id, rate]) => ({ id, returnRate: D(rate) })),
    ).map(({ entry, rank }) => ({
      entryId: entry.id,
      rank,
      returnRate: entry.returnRate,
    }));
  /** `order[n]` is who stood where on day n+1, best first. */
  const days = (orders: Record<number, string[]>): DailyStanding[] =>
    Object.entries(orders).flatMap(([number, order]) =>
      order.map((entryId, position) => ({
        entryId,
        recordDate: day(Number(number)),
        rank: position + 1,
        rankedCount: order.length,
      })),
    );
  /** Days 1-13 in one order, with some replaced. */
  const every = (order: string[], other: Record<number, string[]> = {}) =>
    days({
      ...Object.fromEntries(
        Array.from({ length: 13 }, (_, i) => [i + 1, order]),
      ),
      ...other,
    });
  const text = (
    rates: Rates,
    standings: DailyStanding[],
    extra: Partial<Parameters<typeof winnerText>[0]> = {},
  ) =>
    winnerText({
      ranked: ranked(rates),
      roundStartAt: START,
      roundEndAt: END,
      winnerStartedAt: START,
      winningStreak: 1,
      days: standings,
      ...extra,
    });
  const LATER = { winnerStartedAt: kst('2026-01-07T10:00:00') };

  it('1: a shared first place', () => {
    expect(text({ a: '3', b: '3', c: '1' }, every(['c', 'b', 'a']))).toBe(
      '수익률까지 똑같은 공동 우승이에요',
    );
    // Wins over a streak and a negative return.
    expect(
      text({ a: '-3', b: '-3' }, every(['a', 'b']), { winningStreak: 3 }),
    ).toBe('수익률까지 똑같은 공동 우승이에요');
  });

  it('2: a streak in the same league, before a negative return', () => {
    expect(
      text({ a: '-1', b: '-2' }, every(['a', 'b']), { winningStreak: 2 }),
    ).toBe('2번 연속 우승했어요');
    expect(
      text({ a: '5', b: '2' }, every(['b', 'a']), { winningStreak: 5 }),
    ).toBe('5번 연속 우승했어요');
  });

  it('3: a winner below zero, before a comeback on the last day', () => {
    expect(text({ a: '-1', b: '-2' }, every(['b', 'a']))).toBe(
      '모두 힘들었던 2주, 가장 잘 버텼어요',
    );
  });

  it('4: not first on the eve, before having been last', () => {
    expect(text({ a: '5', b: '4', c: '1' }, every(['b', 'c', 'a']))).toBe(
      '마지막 날 역전으로 1위에 올랐어요',
    );
    // The final day's own record never counts as the eve.
    expect(
      text({ a: '5', b: '1' }, every(['a', 'b'], { 14: ['b', 'a'] })),
    ).toBe('2주 내내 1위를 지켰어요');
  });

  it('5: last once among three or more, but not on the first day', () => {
    const comeback = every(['a', 'b', 'c'], { 6: ['b', 'c', 'a'] });
    expect(text({ a: '5', b: '4.9', c: '1' }, comeback)).toBe(
      '꼴찌에서 1위까지 올라왔어요',
    );
    // Last of two is not a story, and neither is the first day.
    const early = every(['a', 'b', 'c'], { 1: ['b', 'c', 'a'], 6: ['b', 'a'] });
    expect(text({ a: '5', b: '4.9', c: '1' }, early)).toBe(
      '단 0.1%p 차이로 이겼어요',
    );
  });

  it('6: first on every day from the start, before the gap', () => {
    expect(text({ a: '5', b: '4.9' }, every(['a', 'b']))).toBe(
      '2주 내내 1위를 지켰어요',
    );
    // Someone who joined later cannot have led all along.
    expect(text({ a: '5', b: '3' }, every(['a', 'b']), LATER)).not.toBe(
      '2주 내내 1위를 지켰어요',
    );
  });

  it('7: at most 0.5%p ahead', () => {
    const mixed = every(['a', 'b'], { 3: ['b', 'a'] });
    expect(text({ a: '5', b: '4.5' }, mixed)).toBe('단 0.5%p 차이로 이겼어요');
    expect(text({ a: '5', b: '4.96' }, mixed)).toBe(
      '단 0.04%p 차이로 이겼어요',
    );
  });

  it('8: at least 10%p ahead', () => {
    const mixed = every(['a', 'b'], { 3: ['b', 'a'] });
    expect(text({ a: '15', b: '5' }, mixed)).toBe(
      '2위를 10.0%p 차이로 따돌렸어요',
    );
    expect(text({ a: '14.99', b: '5' }, mixed)).not.toContain('따돌렸어요');
  });

  it('9: first from day n to the end', () => {
    const mixed = every(['a', 'b'], { 1: ['b', 'a'], 2: ['b', 'a'] });
    expect(text({ a: '5', b: '3' }, mixed)).toBe(
      '3일째부터 1위를 놓치지 않았어요',
    );
  });

  it('10: anything else, and nobody ranked', () => {
    // No daily record at all (a round nobody traded in before the last day).
    expect(text({ a: '5', b: '3' }, [])).toBe('가장 높은 수익률로 우승했어요');
    expect(text({ a: '5' }, [])).toBe('가장 높은 수익률로 우승했어요');
    expect(text({}, [])).toBeNull();
  });

  it('writes a gap below 0.1 with two places', () => {
    expect(formatGap(D('0.04'))).toBe('0.04');
    expect(formatGap(D('0.1'))).toBe('0.1');
    expect(formatGap(D('-1.25'))).toBe('1.3');
  });
});
