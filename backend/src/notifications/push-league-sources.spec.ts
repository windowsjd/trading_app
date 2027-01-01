jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import {
  announceLeagueOvertakes,
  invalidLeagueSources,
  isLeagueQuietHour,
} from './push-league-sources';

const kst = (time: string) => new Date(`2026-12-31T${time}+09:00`);

describe('league rank pushes', () => {
  it.each([
    ['07:59:59', true],
    ['08:00:00', false],
    ['21:59:59', false],
    ['22:00:00', true],
    ['00:30:00', true],
  ])('at %s KST the night rule is %s', (time, quiet) => {
    expect(isLeagueQuietHour(kst(time))).toBe(quiet);
  });

  it('touches nothing at night: the three hours are not used up', async () => {
    const prisma = { $transaction: jest.fn() };
    await expect(
      announceLeagueOvertakes(
        prisma as never,
        [
          {
            leagueId: 'league-1',
            leagueName: '주식 처음방',
            userId: 'user-1',
            rank: 3,
            overtakenByUserIds: ['user-2'],
          },
        ],
        kst('23:00:00'),
      ),
    ).resolves.toBe(0);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('league pushes read again before the send', () => {
  const now = kst('12:00:00');
  const row = (
    type: string,
    userId: string,
    data: Record<string, unknown>,
    sourceKey = 'league_result:round-1',
  ) => ({
    id: `${type}:${userId}`,
    userId,
    type: type as never,
    sourceKey,
    data,
  });
  const member = (userId: string, over: Record<string, unknown> = {}) => ({
    leagueId: 'league-1',
    userId,
    status: 'active',
    lastReadSeq: 4,
    notifyMessages: null,
    notifyRank: true,
    ...over,
  });
  const reads = (members: unknown[], size: number) => ({
    friendLeagueMember: {
      findMany: jest.fn().mockResolvedValue(members),
      groupBy: jest
        .fn()
        .mockResolvedValue([{ leagueId: 'league-1', _count: size }]),
    },
    friendLeagueInvite: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'invite-1', inviteeUserId: 'invited' }]),
    },
  });
  const message = (userId: string, seq: number) =>
    row(
      'friend_league_message',
      userId,
      { leagueId: 'league-1' },
      `league_message:league-1:${seq}`,
    );

  it('drops what was read, turned off or left in between', async () => {
    const prisma = reads(
      [
        member('waiting'),
        member('has-read', { lastReadSeq: 9 }),
        member('turned-off', { notifyMessages: false }),
        member('left', { status: 'left' }),
        member('no-rank', { notifyRank: false }),
      ],
      5,
    );
    const dropped = await invalidLeagueSources(
      prisma as never,
      [
        message('waiting', 9),
        message('has-read', 9),
        message('turned-off', 9),
        message('left', 9),
        message('stranger', 9),
        row('friend_league_rank', 'no-rank', { leagueId: 'league-1' }),
        row('friend_league_result', 'waiting', { leagueId: 'league-1' }),
        row('friend_league_result', 'left', { leagueId: 'league-1' }),
      ],
      now,
    );
    expect(dropped.sort()).toEqual([
      'friend_league_message:has-read',
      'friend_league_message:left',
      'friend_league_message:stranger',
      'friend_league_message:turned-off',
      'friend_league_rank:no-rank',
      'friend_league_result:left',
    ]);
  });

  it('a room that grew past ten members is quiet unless a member chose otherwise', async () => {
    const prisma = reads(
      [member('by-default'), member('chosen', { notifyMessages: true })],
      11,
    );
    await expect(
      invalidLeagueSources(
        prisma as never,
        [message('by-default', 9), message('chosen', 9)],
        now,
      ),
    ).resolves.toEqual(['friend_league_message:by-default']);
  });

  it('an answered invite and a removal that was taken back are not told', async () => {
    const prisma = reads(
      [member('removed', { status: 'kicked' }), member('allowed-again')],
      5,
    );
    const invite = (inviteId: string, userId: string) =>
      row(
        'friend_league_invite',
        userId,
        { leagueId: 'league-1', inviteId },
        'x',
      );
    await expect(
      invalidLeagueSources(
        prisma as never,
        [
          invite('invite-1', 'invited'),
          invite('invite-1', 'someone-else'),
          invite('invite-2', 'answered'),
          row('friend_league_removed', 'removed', { leagueId: 'league-1' }),
          row('friend_league_removed', 'allowed-again', {
            leagueId: 'league-1',
          }),
        ],
        now,
      ),
    ).resolves.toEqual([
      'friend_league_invite:someone-else',
      'friend_league_invite:answered',
      'friend_league_removed:allowed-again',
    ]);
  });

  it('reads nothing when no league push is claimed', async () => {
    const prisma = reads([], 0);
    await expect(
      invalidLeagueSources(
        prisma as never,
        [row('trade_fill', 'user-1', {}, 'fill:1')],
        now,
      ),
    ).resolves.toEqual([]);
    expect(prisma.friendLeagueMember.findMany).not.toHaveBeenCalled();
  });
});
