import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { isEntityId } from '../community/community-text';
import { readSeasonTimeline } from '../general-seasons/general-season-state';
import { PrismaService } from '../prisma/prisma.service';
import { LeagueChatReadService } from './chat-read.service';
import { leagueError } from './league.errors';
import { requireMember } from './league-store';
import {
  dateText,
  kstDateColumn,
  LEAGUE_MAX_MEMBERS,
  LEAGUE_MAX_PER_MEMBER,
  roundDaysLeft,
} from './league.policy';
import {
  buildGraph,
  buildHeadline,
  buildStandings,
  graphEntryIds,
  headlineRival,
  isLargeLeague,
  rateText,
  roundView,
  STANDING_SELECT,
  type StandingView,
} from './league.views';

type Tx = Prisma.TransactionClient;

const ROUND_VIEW_SELECT = {
  id: true,
  roundNo: true,
  status: true,
  startAt: true,
  endAt: true,
  rankedCount: true,
  rankingCapturedAt: true,
  winnerText: true,
} satisfies Prisma.FriendLeagueRoundSelect;
type RoundSource = Prisma.FriendLeagueRoundGetPayload<{
  select: typeof ROUND_VIEW_SELECT;
}>;

/** Finished rounds listed at once: four years of one league. */
const ROUND_LIST_LIMIT = 104;

/**
 * League reads. They never value an account: everything shown was stored by
 * the five-minute refresh. Someone who is not an active member gets the same
 * 404 as for a league that does not exist; only finished rounds stay readable
 * for a former member who took part in them.
 */
@Injectable()
export class LeagueReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chat: LeagueChatReadService,
  ) {}

  /** One consistent picture: the standings and the graph come from the same
   * publish. */
  private snapshot<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }

  /** The accounts a member can compete with, and why one cannot be chosen. */
  async accounts(userId: string) {
    const now = new Date();
    const [accounts, timeline] = await Promise.all([
      this.prisma.tradingAccount.findMany({
        where: {
          userId,
          status: 'active',
          mode: { in: ['general', 'beginner'] },
        },
        select: { id: true, mode: true },
      }),
      readSeasonTimeline(this.prisma, now),
    ]);
    const general = accounts.find((account) => account.mode === 'general');
    const entered =
      !general || !timeline.active
        ? true
        : (await this.prisma.generalSeasonEntry.findFirst({
            where: {
              generalSeasonId: timeline.active.id,
              tradingAccountId: general.id,
            },
            select: { id: true },
          })) !== null;
    return {
      accounts: (['general', 'beginner'] as const).map((mode) => ({
        mode,
        tradingAccountId:
          accounts.find((account) => account.mode === mode)?.id ?? null,
        // The account can be chosen, but cannot trade before its season entry.
        seasonEntryRequired: mode === 'general' && !entered,
      })),
      seasonRunning: timeline.active !== null,
    };
  }

  /** Every league the member is in, the last viewed first. */
  async list(userId: string) {
    const now = new Date();
    const members = await this.prisma.friendLeagueMember.findMany({
      where: { userId, status: 'active' },
      orderBy: [
        { lastViewedAt: { sort: 'desc', nulls: 'last' } },
        { joinedAt: 'desc' },
      ],
      select: {
        tradingAccountId: true,
        league: {
          select: {
            id: true,
            name: true,
            status: true,
            ownerUserId: true,
            _count: { select: { members: { where: { status: 'active' } } } },
            rounds: {
              where: { status: 'running' },
              take: 1,
              select: {
                endAt: true,
                entries: {
                  where: { userId },
                  select: { currentRank: true, returnRate: true },
                },
              },
            },
          },
        },
      },
    });
    return {
      leagues: members.map(({ league, tradingAccountId }) => {
        const round = league.rounds[0];
        const mine = round?.entries[0];
        // As in the standings: no return before the first trade.
        const ranked = mine?.currentRank != null && mine.returnRate !== null;
        return {
          leagueId: league.id,
          /** The member's own account here: whose trades this chat takes, and
           * whose reset does not touch this return. */
          tradingAccountId,
          name: league.name,
          status: league.status,
          isOwner: league.ownerUserId === userId,
          memberCount: league._count.members,
          daysLeft: round ? roundDaysLeft(round.endAt, now) : null,
          rank: mine?.currentRank ?? null,
          returnRate: ranked ? rateText(mine.returnRate!) : null,
        };
      }),
      maxLeagues: LEAGUE_MAX_PER_MEMBER,
      maxMembers: LEAGUE_MAX_MEMBERS,
      invites: await this.invites(userId, now),
      unseenResults: await this.unseenResults(userId),
      hasFormerResults: await this.hasFormerResults(userId),
    };
  }

  /** Direct invites waiting for an answer, one per league, the newest first. */
  private async invites(userId: string, now: Date) {
    const rows = await this.prisma.friendLeagueInvite.findMany({
      where: {
        inviteeUserId: userId,
        status: 'pending',
        expiresAt: { gt: now },
      },
      orderBy: [{ expiresAt: 'desc' }, { id: 'asc' }],
      select: {
        id: true,
        leagueId: true,
        league: { select: { name: true } },
        inviter: { select: { nickname: true } },
      },
    });
    const leagues = new Set<string>();
    return rows.flatMap((row) => {
      if (leagues.has(row.leagueId)) return [];
      leagues.add(row.leagueId);
      return {
        inviteId: row.id,
        leagueName: row.league.name,
        inviterNickname: row.inviter.nickname,
      };
    });
  }

  /** Whether `results` has rounds of leagues the member is no longer in. */
  private async hasFormerResults(userId: string): Promise<boolean> {
    const entry = await this.prisma.friendLeagueEntry.findFirst({
      where: {
        userId,
        finalizedAt: { not: null },
        round: {
          league: { members: { none: { userId, status: 'active' } } },
        },
      },
      select: { id: true },
    });
    return entry !== null;
  }

  /** The newest result of each league the member took part in to the end and
   * has not opened yet. */
  async unseenResults(userId: string) {
    const entries = await this.prisma.friendLeagueEntry.findMany({
      where: {
        userId,
        finalizedAt: { not: null },
        resultSeenAt: null,
        leftAt: null,
        round: {
          league: { members: { some: { userId, status: 'active' } } },
        },
      },
      orderBy: { finalizedAt: 'desc' },
      select: {
        round: {
          select: {
            id: true,
            rankedCount: true,
            leagueId: true,
            league: { select: { name: true } },
          },
        },
      },
    });
    const newest = new Map(
      [...entries].reverse().map(({ round }) => [round.leagueId, round]),
    );
    return [...newest.values()].map((round) => ({
      leagueId: round.leagueId,
      leagueName: round.league.name,
      roundId: round.id,
      rankedCount: round.rankedCount,
    }));
  }

  /** The league screen (01, 02). */
  async overview(userId: string, leagueId: string) {
    const now = new Date();
    return this.snapshot(async (tx) => {
      const member = await requireMember(tx, userId, leagueId);
      const { league } = member;
      const [memberCount, round, finished] = [
        await tx.friendLeagueMember.count({
          where: { leagueId, status: 'active' },
        }),
        await tx.friendLeagueRound.findUnique({
          where: {
            leagueId_roundNo: { leagueId, roundNo: league.currentRoundNo },
          },
          select: ROUND_VIEW_SELECT,
        }),
        await tx.friendLeagueRound.count({
          where: { leagueId, status: 'finalized' },
        }),
      ];
      const running = round?.status === 'running' ? round : null;
      const mine = running
        ? await tx.friendLeagueEntry.findUnique({
            where: { roundId_userId: { roundId: running.id, userId } },
            select: { continued: true, firstTradedAt: true },
          })
        : null;
      const result = running
        ? await this.standingsOf(tx, running, userId)
        : { standings: [] as StandingView[], graph: null, large: false };
      return {
        league: {
          leagueId: league.id,
          name: league.name,
          status: league.status,
          isOwner: league.ownerUserId === userId,
          memberCount,
          maxMembers: LEAGUE_MAX_MEMBERS,
        },
        round: running ? roundView(running, now) : null,
        headline: buildHeadline(result.standings),
        ...result,
        me: {
          memberId: member.id,
          tradingAccountId: member.tradingAccountId,
          /** Until the first trade of a round that took over the last account. */
          canChangeAccount: mine?.continued === true && !mine.firstTradedAt,
        },
        hasPastRounds: finished > 0,
        chat: await this.chat.card(tx, member, memberCount),
      };
    });
  }

  private async standingsOf(tx: Tx, round: RoundSource, userId: string) {
    const entries = await tx.friendLeagueEntry.findMany({
      where: { roundId: round.id },
      select: STANDING_SELECT,
    });
    const standings = buildStandings(entries, userId);
    const drawn = graphEntryIds(standings);
    const records = drawn.length
      ? await tx.friendLeagueDailyRecord.findMany({
          where: { roundId: round.id, entryId: { in: drawn } },
          select: { entryId: true, recordDate: true, returnRate: true },
        })
      : [];
    return {
      standings,
      large: isLargeLeague(standings),
      graph: buildGraph({
        round,
        entries: drawn.map((id) => entries.find((entry) => entry.id === id)!),
        records,
      }),
    };
  }

  /** The small card on the home screens (22). */
  async home(userId: string) {
    const now = new Date();
    const [unseen, member] = await Promise.all([
      this.unseenResults(userId),
      this.prisma.friendLeagueMember.findFirst({
        where: { userId, status: 'active' },
        orderBy: [
          { lastViewedAt: { sort: 'desc', nulls: 'last' } },
          { joinedAt: 'desc' },
        ],
        select: {
          league: {
            select: {
              id: true,
              name: true,
              status: true,
              rounds: {
                where: { status: 'running' },
                take: 1,
                select: ROUND_VIEW_SELECT,
              },
            },
          },
        },
      }),
    ]);
    if (!member) return { result: unseen[0] ?? null, league: null };
    const { league } = member;
    const round = league.rounds[0] ?? null;
    const shown = round
      ? await this.snapshot(async (tx) => {
          const entries = await tx.friendLeagueEntry.findMany({
            where: { roundId: round.id },
            select: STANDING_SELECT,
          });
          const standings = buildStandings(entries, userId);
          const mine = standings.find((row) => row.isMe && row.rank !== null);
          // My line and the line of the member the sentence names.
          const drawn = mine
            ? [mine, headlineRival(standings)].flatMap(
                (row) =>
                  entries.find((entry) => entry.id === row?.entryId) ?? [],
              )
            : [];
          const records = drawn.length
            ? await tx.friendLeagueDailyRecord.findMany({
                where: { entryId: { in: drawn.map((entry) => entry.id) } },
                select: { entryId: true, recordDate: true, returnRate: true },
              })
            : [];
          const { series } = buildGraph({ round, entries: drawn, records });
          return {
            headline: buildHeadline(standings),
            points: series[0]?.points ?? [],
            rivalPoints: series[1]?.points ?? [],
          };
        })
      : { headline: null, points: [], rivalPoints: [] };
    return {
      result: unseen[0] ?? null,
      league: {
        leagueId: league.id,
        name: league.name,
        status: league.status,
        daysLeft: round ? roundDaysLeft(round.endAt, now) : null,
        ...shown,
      },
    };
  }

  /** The member list (10); the removed members only for the owner. */
  async members(userId: string, leagueId: string) {
    const { league } = await requireMember(this.prisma, userId, leagueId);
    const isOwner = league.ownerUserId === userId;
    const rows = await this.prisma.friendLeagueMember.findMany({
      where: {
        leagueId,
        status: { in: isOwner ? ['active', 'kicked'] : ['active'] },
      },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        userId: true,
        status: true,
        leftAt: true,
        tradingAccount: { select: { mode: true } },
        user: { select: { nickname: true, profileImageUrl: true } },
      },
    });
    const active = rows.filter((row) => row.status === 'active');
    // My own blocks by nickname, so the list can offer to undo one.
    const blocks = new Map(
      (
        await this.prisma.userBlock.findMany({
          where: {
            blockerUserId: userId,
            blockedUserId: { in: active.map((row) => row.userId) },
            kind: 'member',
          },
          select: { id: true, blockedUserId: true },
        })
      ).map((block) => [block.blockedUserId, block.id]),
    );
    const view = (row: (typeof rows)[number]) => ({
      memberId: row.id,
      nickname: row.user.nickname,
      profileImageUrl: row.user.profileImageUrl,
    });
    return {
      isOwner,
      members: active
        // Me first, then the owner, then in the order they joined.
        .sort(
          (a, b) =>
            Number(b.userId === userId) - Number(a.userId === userId) ||
            Number(b.userId === league.ownerUserId) -
              Number(a.userId === league.ownerUserId),
        )
        .map((row) => ({
          ...view(row),
          isMe: row.userId === userId,
          isOwner: row.userId === league.ownerUserId,
          accountMode: row.tradingAccount.mode,
          blockId: blocks.get(row.userId) ?? null,
        })),
      removed: rows
        .filter((row) => row.status === 'kicked')
        .map((row) => ({
          ...view(row),
          removedOn: row.leftAt ? dateText(kstDateColumn(row.leftAt)) : null,
        })),
    };
  }

  /** Finished rounds of one league. */
  async rounds(userId: string, leagueId: string) {
    const { league } = await requireMember(this.prisma, userId, leagueId);
    return {
      leagueName: league.name,
      rounds: await this.finishedRounds({ leagueId }, userId),
    };
  }

  /** Every finished round the member took part in, also of leagues that were
   * closed or left. */
  async results(userId: string) {
    return {
      rounds: await this.finishedRounds(
        { entries: { some: { userId } } },
        userId,
      ),
    };
  }

  private async finishedRounds(
    where: Prisma.FriendLeagueRoundWhereInput,
    userId: string,
  ) {
    const now = new Date();
    const rounds = await this.prisma.friendLeagueRound.findMany({
      where: { ...where, status: 'finalized' },
      orderBy: [{ endAt: 'desc' }, { id: 'desc' }],
      take: ROUND_LIST_LIMIT,
      select: {
        ...ROUND_VIEW_SELECT,
        league: { select: { id: true, name: true } },
        entries: {
          where: { OR: [{ userId }, { finalRank: 1 }] },
          orderBy: { id: 'asc' },
          select: STANDING_SELECT,
        },
      },
    });
    return rounds.map((round) => {
      const rows = buildStandings(round.entries, userId);
      const mine = rows.find((row) => row.isMe);
      return {
        leagueId: round.league.id,
        leagueName: round.league.name,
        ...roundView(round, now),
        myRank: mine?.rank ?? null,
        myReturnRate: mine?.returnRate ?? null,
        winners: rows
          .filter((row) => row.rank === 1)
          .map((row) => row.nickname),
      };
    });
  }

  /** The final result of one round (19, 20, 21). */
  async result(userId: string, leagueId: string, roundId: string) {
    if (!isEntityId(leagueId) || !isEntityId(roundId))
      throw leagueError('FRIEND_LEAGUE_NOT_FOUND');
    const now = new Date();
    return this.snapshot(async (tx) => {
      const member = await tx.friendLeagueMember.findUnique({
        where: { leagueId_userId: { leagueId, userId } },
        select: { status: true },
      });
      const isMember = member?.status === 'active';
      const round = await tx.friendLeagueRound.findFirst({
        where: {
          id: roundId,
          leagueId,
          status: 'finalized',
          ...(isMember ? {} : { entries: { some: { userId } } }),
        },
        select: {
          ...ROUND_VIEW_SELECT,
          league: {
            select: {
              id: true,
              name: true,
              status: true,
              ownerUserId: true,
            },
          },
        },
      });
      if (!round)
        throw leagueError(
          isMember
            ? 'FRIEND_LEAGUE_ROUND_NOT_FOUND'
            : 'FRIEND_LEAGUE_NOT_FOUND',
        );
      const { league, ...source } = round;
      const shown = await this.standingsOf(tx, source, userId);
      const mine = await tx.friendLeagueEntry.findFirst({
        where: { roundId, userId },
        select: { resultSeenAt: true },
      });
      return {
        league: {
          leagueId: league.id,
          name: league.name,
          status: league.status,
          isMember,
          isOwner: isMember && league.ownerUserId === userId,
        },
        round: roundView(source, now),
        headline: buildHeadline(shown.standings),
        ...shown,
        /** The winner screen (19) opens once per round and member. */
        resultSeen: !mine || mine.resultSeenAt !== null,
      };
    });
  }
}
