import { randomBytes, randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { blockBetween, holdUsers, lockUserPair } from '../blocks/user-pair';
import { isEntityId } from '../community/community-text';
import { friendshipPair } from '../friends/friendship.policy';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { inviteUrl, LINK_TOKEN } from './league-link.config';
import {
  type LeagueAdmission,
  LeagueMembershipService,
} from './league-membership.service';
import { leagueError } from './league.errors';
import {
  LEAGUE_CODE_TRIES,
  LEAGUE_CODE_WINDOW_MS,
  LEAGUE_DIRECT_INVITE_MS,
  LEAGUE_LINK_MS,
  LEAGUE_MAX_MEMBERS,
  LEAGUE_MAX_PER_MEMBER,
  roundDaysLeft,
} from './league.policy';
import { holdLeague, lockUser, requireMember } from './league-store';

type Tx = Prisma.TransactionClient;
type Client = Pick<Tx, 'friendLeagueMember' | 'friendLeagueInvite'>;

/** Without 0, O, 1, I and L, which people mix up when they read a code aloud. */
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE = new RegExp(`^[${CODE_LETTERS}]{6}$`);
const newCode = () =>
  Array.from(
    { length: 6 },
    () => CODE_LETTERS[randomInt(CODE_LETTERS.length)],
  ).join('');

const LINK_SELECT = {
  id: true,
  leagueId: true,
  createdByUserId: true,
} satisfies Prisma.FriendLeagueInviteLinkSelect;

/** An invitation someone holds; `admit` refuses it once it has ended. */
type Invitation = {
  leagueId: string;
  inviterUserId: string;
  admit: LeagueAdmission;
};

/**
 * What an app friend's row says. `removed`: the owner has to allow them first.
 * A declined invite stays `invited` until its week is over: the member who
 * sent it is not told.
 */
export type InviteState = 'none' | 'invited' | 'member' | 'removed';

/**
 * How people get into a league (docs/friend-league-contract.md §9): a link
 * with its code, or an invite straight to an app friend. An invitation only
 * ever leads to the choice of an account; joining is its own request. It lasts
 * as long as its time runs and the member who made it stays in the league.
 */
@Injectable()
export class LeagueInviteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly membership: LeagueMembershipService,
  ) {}

  // ------------------------------------------------------------ sending

  /** The member's own link and code: the ones that still run, else new ones. */
  async link(userId: string, leagueId: string) {
    const link = await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, userId);
      await holdLeague(tx, leagueId);
      await requireMember(tx, userId, leagueId);
      const now = new Date();
      const running = await tx.friendLeagueInviteLink.findFirst({
        where: { leagueId, createdByUserId: userId, expiresAt: { gt: now } },
        orderBy: { expiresAt: 'desc' },
      });
      if (running) return running;
      for (;;) {
        // A code somebody already has is skipped, and another one drawn.
        const [made] = await tx.friendLeagueInviteLink.createManyAndReturn({
          data: [
            {
              leagueId,
              createdByUserId: userId,
              token: randomBytes(32).toString('base64url'),
              code: newCode(),
              createdAt: now,
              expiresAt: new Date(now.getTime() + LEAGUE_LINK_MS),
            },
          ],
          skipDuplicates: true,
        });
        if (made) return made;
      }
    });
    return {
      url: inviteUrl(link.token),
      code: link.code,
      expiresInSeconds: Math.max(
        0,
        Math.floor((link.expiresAt.getTime() - Date.now()) / 1_000),
      ),
    };
  }

  /** App friends who are not in the league, the newest friend first. */
  async friends(userId: string, leagueId: string) {
    await requireMember(this.prisma, userId, leagueId);
    const active = { status: 'active' } as const;
    const person = { id: true, nickname: true, profileImageUrl: true } as const;
    const rows = await this.prisma.friendship.findMany({
      where: {
        status: 'accepted',
        OR: [{ lowUserId: userId }, { highUserId: userId }],
        lowUser: active,
        highUser: active,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: { lowUser: { select: person }, highUser: { select: person } },
    });
    const friends = rows.map(({ lowUser, highUser }) =>
      lowUser.id === userId ? highUser : lowUser,
    );
    const states = await inviteStates(
      this.prisma,
      { userId, leagueId, now: new Date() },
      friends.map((friend) => friend.id),
    );
    return {
      friends: friends.flatMap(({ id, nickname, profileImageUrl }) => {
        const state = states.get(id) ?? 'none';
        return state === 'member'
          ? []
          : [{ userId: id, nickname, profileImageUrl, state }];
      }),
    };
  }

  /** Invites an app friend. Again within the week it changes nothing and sends
   * no second push. */
  async invite(
    userId: string,
    leagueId: string,
    friendId: unknown,
  ): Promise<{ userId: string; state: InviteState }> {
    if (!isEntityId(friendId) || friendId === userId)
      throw leagueError('FRIEND_LEAGUE_NOT_FRIEND');
    return this.prisma.$transaction(async (tx) => {
      if (!(await holdUsers(tx, [userId, friendId])))
        throw leagueError('FRIEND_LEAGUE_NOT_FRIEND');
      await lockUserPair(tx, userId, friendId);
      await holdLeague(tx, leagueId);
      const { league } = await requireMember(tx, userId, leagueId);
      const active = { status: 'active' } as const;
      const friendship = await tx.friendship.findFirst({
        where: {
          ...friendshipPair(userId, friendId),
          status: 'accepted',
          lowUser: active,
          highUser: active,
        },
        select: { id: true },
      });
      // A block, whoever made it, reads like not being friends.
      if (!friendship || (await blockBetween(tx, userId, friendId)))
        throw leagueError('FRIEND_LEAGUE_NOT_FRIEND');
      const now = new Date();
      const states = await inviteStates(tx, { userId, leagueId, now }, [
        friendId,
      ]);
      const state = states.get(friendId);
      if (state) return { userId: friendId, state };
      const members = await tx.friendLeagueMember.count({
        where: { leagueId: league.id, status: 'active' },
      });
      if (members >= LEAGUE_MAX_MEMBERS)
        throw leagueError('FRIEND_LEAGUE_FULL');
      const sent = {
        status: 'pending' as const,
        createdAt: now,
        expiresAt: new Date(now.getTime() + LEAGUE_DIRECT_INVITE_MS),
        respondedAt: null,
      };
      const pair = {
        leagueId,
        inviterUserId: userId,
        inviteeUserId: friendId,
      };
      await tx.friendLeagueInvite.upsert({
        where: { leagueId_inviterUserId_inviteeUserId: pair },
        create: { ...pair, ...sent },
        update: sent,
        select: { id: true },
      });
      return { userId: friendId, state: 'invited' };
    });
  }

  // ------------------------------------------------------------ receiving

  /** Where an invitation leads, before anyone joins; or why it leads nowhere. */
  async preview(userId: string, body: Record<string, unknown>) {
    const { leagueId, inviterUserId, admit } = await this.find(userId, body);
    const [league, member, joined, inviter] = await Promise.all([
      this.prisma.friendLeague.findUniqueOrThrow({
        where: { id: leagueId },
        select: {
          name: true,
          status: true,
          _count: { select: { members: { where: { status: 'active' } } } },
          rounds: {
            where: { status: 'running' },
            take: 1,
            select: {
              endAt: true,
              entries: {
                where: { userId },
                select: { tradingAccountId: true },
              },
            },
          },
        },
      }),
      this.prisma.friendLeagueMember.findUnique({
        where: { leagueId_userId: { leagueId, userId } },
        select: { status: true },
      }),
      this.prisma.friendLeagueMember.count({
        where: { userId, status: 'active' },
      }),
      this.prisma.user.findUnique({
        where: { id: inviterUserId },
        select: { nickname: true },
      }),
    ]);
    const isMember = member?.status === 'active';
    if (!isMember) {
      await admit(this.prisma);
      if (member?.status === 'kicked')
        throw leagueError('FRIEND_LEAGUE_REMOVED');
      if (joined >= LEAGUE_MAX_PER_MEMBER)
        throw leagueError('FRIEND_LEAGUE_LIMIT_REACHED');
      if (league._count.members >= LEAGUE_MAX_MEMBERS)
        throw leagueError('FRIEND_LEAGUE_FULL');
    }
    const [round] = league.rounds;
    return {
      league: {
        leagueId,
        name: league.name,
        status: league.status,
        memberCount: league._count.members,
      },
      daysLeft: round ? roundDaysLeft(round.endAt, new Date()) : null,
      inviterNickname: inviter?.nickname ?? null,
      isMember,
      lockedTradingAccountId: isMember
        ? null
        : (round?.entries[0]?.tradingAccountId ?? null),
    };
  }

  async join(userId: string, body: Record<string, unknown>) {
    const { leagueId, admit } = await this.find(userId, body);
    return this.membership.join({
      userId,
      leagueId,
      tradingAccountId: body.tradingAccountId,
      admit,
    });
  }

  /** Declines the league: every invite to it, whoever sent one. Nobody is told. */
  async decline(userId: string, inviteId: string): Promise<void> {
    const invite = isEntityId(inviteId)
      ? await this.prisma.friendLeagueInvite.findFirst({
          where: { id: inviteId, inviteeUserId: userId },
          select: { leagueId: true },
        })
      : null;
    if (!invite) throw leagueError('FRIEND_LEAGUE_INVITE_EXPIRED');
    await this.prisma.friendLeagueInvite.updateMany({
      where: {
        leagueId: invite.leagueId,
        inviteeUserId: userId,
        status: 'pending',
      },
      data: { status: 'declined', respondedAt: new Date() },
    });
  }

  /** The league a link leads to, for its page; null once the link has ended. */
  async leagueNameOf(token: string): Promise<string | null> {
    const link = await this.prisma.friendLeagueInviteLink.findFirst({
      where: { token, expiresAt: { gt: new Date() } },
      select: { league: { select: { name: true } } },
    });
    return link?.league.name ?? null;
  }

  // ------------------------------------------------------------ shared

  /** The invitation the request names: exactly one of code, link and invite. */
  private async find(
    userId: string,
    { code, token, inviteId }: Record<string, unknown>,
  ): Promise<Invitation> {
    const given = [code, token, inviteId].filter(
      (value) => value !== undefined,
    );
    if (given.length !== 1 || typeof given[0] !== 'string')
      throw leagueError('INVALID_FRIEND_LEAGUE_REQUEST');
    if (typeof inviteId === 'string')
      return this.directInvite(userId, inviteId);
    const link =
      typeof code === 'string'
        ? await this.linkOfCode(userId, code)
        : LINK_TOKEN.test(given[0])
          ? await this.prisma.friendLeagueInviteLink.findUnique({
              where: { token: given[0] },
              select: LINK_SELECT,
            })
          : null;
    if (!link) throw leagueError('FRIEND_LEAGUE_INVITE_EXPIRED');
    return {
      leagueId: link.leagueId,
      inviterUserId: link.createdByUserId,
      admit: async (tx) => {
        const running = await tx.friendLeagueInviteLink.count({
          where: { id: link.id, expiresAt: { gt: new Date() } },
        });
        if (running === 0) throw leagueError('FRIEND_LEAGUE_INVITE_EXPIRED');
      },
    };
  }

  private async directInvite(userId: string, id: string): Promise<Invitation> {
    const invite = isEntityId(id)
      ? await this.prisma.friendLeagueInvite.findFirst({
          where: { id, inviteeUserId: userId },
          select: { leagueId: true, inviterUserId: true },
        })
      : null;
    if (!invite) throw leagueError('FRIEND_LEAGUE_INVITE_EXPIRED');
    return {
      ...invite,
      admit: async (tx) => {
        const waiting = await tx.friendLeagueInvite.count({
          where: { id, status: 'pending', expiresAt: { gt: new Date() } },
        });
        if (waiting === 0) throw leagueError('FRIEND_LEAGUE_INVITE_EXPIRED');
      },
    };
  }

  /** Six letters can be guessed: a member who entered ten wrong codes in ten
   * minutes waits, also when the next one would be right. */
  private async linkOfCode(userId: string, typed: string) {
    const code = typed.trim().toUpperCase();
    const found = await this.prisma.$transaction(async (tx) => {
      // The member's codes are tried one by one, however many are sent at once.
      await lockUser(tx, userId);
      const now = new Date();
      const last = await tx.friendLeagueCodeAttempt.findUnique({
        where: { userId },
      });
      const window =
        last &&
        now.getTime() - last.windowStartedAt.getTime() < LEAGUE_CODE_WINDOW_MS
          ? last
          : null;
      if (window && window.failures >= LEAGUE_CODE_TRIES)
        return 'FRIEND_LEAGUE_TOO_MANY_CODES' as const;
      const link = CODE.test(code)
        ? await tx.friendLeagueInviteLink.findUnique({
            where: { code },
            select: LINK_SELECT,
          })
        : null;
      if (link) return link;
      const counted = {
        windowStartedAt: window?.windowStartedAt ?? now,
        failures: (window?.failures ?? 0) + 1,
      };
      await tx.friendLeagueCodeAttempt.upsert({
        where: { userId },
        create: { userId, ...counted },
        update: counted,
        select: { userId: true },
      });
      return 'FRIEND_LEAGUE_CODE_NOT_FOUND' as const;
    });
    // Outside the transaction: the wrong code stays counted.
    if (typeof found === 'string') throw leagueError(found);
    return found;
  }
}

/** Of these friends, whoever cannot simply be invited, and why. */
async function inviteStates(
  client: Client,
  { userId, leagueId, now }: { userId: string; leagueId: string; now: Date },
  friendIds: string[],
): Promise<Map<string, Exclude<InviteState, 'none'>>> {
  const [invites, members] = [
    await client.friendLeagueInvite.findMany({
      where: {
        leagueId,
        inviterUserId: userId,
        inviteeUserId: { in: friendIds },
        status: { in: ['pending', 'declined'] },
        expiresAt: { gt: now },
      },
      select: { inviteeUserId: true },
    }),
    await client.friendLeagueMember.findMany({
      where: {
        leagueId,
        userId: { in: friendIds },
        status: { in: ['active', 'kicked'] },
      },
      select: { userId: true, status: true },
    }),
  ];
  return new Map([
    ...invites.map((row) => [row.inviteeUserId, 'invited'] as const),
    ...members.map(
      (row) =>
        [row.userId, row.status === 'active' ? 'member' : 'removed'] as const,
    ),
  ]);
}
