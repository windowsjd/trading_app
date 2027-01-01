jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { Prisma } from '../generated/prisma/client';
import {
  buildGraph,
  buildHeadline,
  buildStandings,
  graphEntryIds,
  type StandingSource,
} from './league.views';

const D = (value: string | number) => new Prisma.Decimal(value);

function entry(
  id: string,
  rank: number | null,
  rate: string,
  patch: Partial<StandingSource> = {},
): StandingSource {
  return {
    id,
    userId: `user-${id}`,
    accountMode: 'general',
    startedAt: new Date(Number(id.replace(/\D/gu, '') || 0)),
    leftAt: null,
    currentRank: rank,
    previousDayRank: null,
    returnRate: D(rate),
    finalRank: null,
    finalReturnRate: null,
    finalizedAt: null,
    user: { nickname: `이름${id}`, profileImageUrl: null },
    ...patch,
  };
}

/** `count` ranked members, 1% apart: m1 leads. */
const league = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    entry(`m${i + 1}`, i + 1, String(count - i)),
  );

describe('standings', () => {
  it('lists ranks first, then members without a trade, without their return', () => {
    const rows = buildStandings(
      [
        entry('m4', null, '9'),
        entry('m2', 2, '1.234', { leftAt: new Date() }),
        entry('m1', 1, '4.4'),
        entry('m3', null, '9', { leftAt: new Date() }),
      ],
      'user-m4',
    );
    expect(
      rows.map((row) => [row.entryId, row.rank, row.returnRate, row.left]),
    ).toEqual([
      ['m1', 1, '4.40', false],
      ['m2', 2, '1.23', true],
      ['m4', null, null, false],
    ]);
    expect(rows[2].isMe).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('user-');
  });

  it('shows a deleted account as 탈퇴한 회원 and final numbers once final', () => {
    const [row] = buildStandings(
      [
        entry('m1', 9, '1', {
          userId: null,
          user: null,
          finalizedAt: new Date(),
          finalRank: 1,
          finalReturnRate: D('-0.001'),
        }),
      ],
      'user-m2',
    );
    expect(row).toMatchObject({
      nickname: '탈퇴한 회원',
      rank: 1,
      returnRate: '0.00',
      isMe: false,
    });
  });
});

describe('headline', () => {
  const head = (rows: StandingSource[], me: string) =>
    buildHeadline(buildStandings(rows, `user-${me}`));

  it('asks for a first trade before anything else', () => {
    expect(head([entry('m1', null, '0'), entry('m2', 1, '3')], 'm1')).toEqual({
      kind: 'not_traded',
    });
  });

  it('leads, alone, shared or without anyone else', () => {
    expect(head(league(3), 'm1')).toEqual({
      kind: 'leading',
      tied: false,
      next: { rank: 2, nickname: '이름m2', gap: '1.0' },
    });
    const shared = [
      entry('m1', 1, '3'),
      entry('m2', 1, '3'),
      entry('m3', 3, '2.95'),
    ];
    expect(head(shared, 'm2')).toEqual({
      kind: 'leading',
      tied: true,
      next: { rank: 3, nickname: '이름m3', gap: '0.05' },
    });
    expect(head(league(1), 'm1')).toEqual({
      kind: 'leading',
      tied: false,
      next: null,
    });
  });

  it('chases the leader, or the next one from fourth place in a large league', () => {
    expect(head(league(10), 'm9')).toMatchObject({
      target: 'leader',
      nickname: '이름m1',
      gap: '8.0',
    });
    expect(head(league(11), 'm9')).toMatchObject({
      target: 'above',
      nickname: '이름m8',
      gap: '1.0',
      rank: 9,
    });
    expect(head(league(11), 'm3')).toMatchObject({ target: 'leader' });
    // Someone tied with me is not ahead of me.
    const tied = league(11);
    tied[8] = entry('m9', 8, '4');
    expect(head(tied, 'm9')).toMatchObject({ nickname: '이름m7' });
  });

  it('is empty for someone without an entry', () => {
    expect(head(league(2), 'm9')).toBeNull();
  });
});

describe('graph', () => {
  const ids = (count: number, me: string) =>
    graphEntryIds(buildStandings(league(count), `user-${me}`));

  it('draws everyone up to ten members, then first, me and my neighbours', () => {
    expect(ids(10, 'm5')).toHaveLength(10);
    expect(ids(48, 'm17')).toEqual(['m1', 'm16', 'm17', 'm18']);
    expect(ids(48, 'm1')).toEqual(['m1', 'm2']);
    expect(ids(48, 'm48')).toEqual(['m1', 'm47', 'm48']);
    expect(ids(48, 'nobody')).toEqual(['m1', 'm2', 'm3']);
  });

  it('starts each line at 0% on the day its member joined', () => {
    const at = (text: string) => new Date(`${text}+09:00`);
    const graph = buildGraph({
      round: {
        startAt: at('2026-01-05T10:00:00'),
        endAt: at('2026-01-19T00:00:00'),
        status: 'running',
        rankingCapturedAt: at('2026-01-08T12:00:00'),
      },
      entries: [
        { id: 'm1', startedAt: at('2026-01-06T09:00:00'), returnRate: D(3) },
      ],
      records: [
        {
          entryId: 'm1',
          recordDate: new Date('2026-01-07'),
          returnRate: D('2.345'),
        },
        {
          entryId: 'm1',
          recordDate: new Date('2026-01-06'),
          returnRate: D('-1'),
        },
      ],
    });
    expect(graph.series[0].points).toEqual([
      { at: '2026-01-06T00:00:00.000Z', returnRate: '0.00' },
      { at: '2026-01-06T15:00:00.000Z', returnRate: '-1.00' },
      { at: '2026-01-07T15:00:00.000Z', returnRate: '2.35' },
      { at: '2026-01-08T03:00:00.000Z', returnRate: '3.00' },
    ]);
  });
});
