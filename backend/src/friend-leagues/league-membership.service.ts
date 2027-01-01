import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { isClientRequestId, isEntityId } from '../community/community-text';
import { PrismaService } from '../prisma/prisma.service';
import { LeagueEventsService } from './league-events.service';
import { type AccountIndex, LeagueIndexService } from './league-index.service';
import { roundLineData, startNextRound } from './league-round.service';
import {
  advanceEntry,
  LeagueStandingsService,
} from './league-standings.service';
import { leagueError } from './league.errors';
import {
  LEAGUE_MAX_MEMBERS,
  LEAGUE_MAX_PER_MEMBER,
  normalizeLeagueName,
  roundEndAt,
} from './league.policy';
import {
  appendSystemLines,
  depart,
  endInvitations,
  eraseEntry,
  hasFillBetween,
  type LeagueRow,
  lockEntries,
  lockLeague,
  lockRunningRound,
  lockUser,
  markFirstTrades,
  rerank,
} from './league-store';

type Tx = Prisma.TransactionClient;

const ACCOUNT_SELECT = {
  id: true,
  userId: true,
  mode: true,
  initialCapitalKrw: true,
  seasonParticipant: { select: { id: true } },
} satisfies Prisma.TradingAccountSelect;

const TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

/** Whoever lets a user in re-checks it here, under the league lock. */
export type LeagueAdmission = (tx: Tx) => Promise<void>;

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/**
 * Who is in a league, with which account, and who owns it
 * (docs/friend-league-contract.md §3, §7). Lock order: users ->
 * trading_accounts -> league -> round -> entries -> chat. An account is
 * always valued before the league row is locked, so one slow valuation never
 * holds up the other 49 members.
 */
@Injectable()
export class LeagueMembershipService {
  private readonly logger = new Logger(LeagueMembershipService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly index: LeagueIndexService,
    private readonly standings: LeagueStandingsService,
    private readonly events: LeagueEventsService,
  ) {}

  async create(
    userId: string,
    body: {
      name?: unknown;
      tradingAccountId?: unknown;
      clientRequestId?: unknown;
    },
  ): Promise<{ leagueId: string; created: boolean }> {
    const name = normalizeLeagueName(body.name);
    if (!name) throw leagueError('INVALID_FRIEND_LEAGUE_NAME');
    const { tradingAccountId, clientRequestId } = body;
    if (!isClientRequestId(clientRequestId) || !isEntityId(tradingAccountId))
      throw leagueError('INVALID_FRIEND_LEAGUE_REQUEST');
    const replay = await this.createdBefore(userId, clientRequestId, name);
    if (replay) return replay;
    try {
      const leagueId = await this.prisma.$transaction(async (tx) => {
        await lockUser(tx, userId);
        await this.assertBelowLimit(tx, userId);
        const { account, value } = await this.startingValue(
          tx,
          userId,
          tradingAccountId,
        );
        const now = new Date();
        const endAt = roundEndAt(now);
        const league = await tx.friendLeague.create({
          data: {
            name,
            ownerUserId: userId,
            createdByUserId: userId,
            createRequestId: clientRequestId,
            currentRoundNo: 1,
            createdAt: now,
            chat: { create: {} },
            members: {
              create: {
                userId,
                tradingAccountId: account.id,
                joinedAt: now,
                lastReadSeq: 1,
                messagePushSeq: 1,
                lastViewedAt: now,
              },
            },
            rounds: {
              create: {
                roundNo: 1,
                startAt: now,
                endAt,
                entries: {
                  create: {
                    userId,
                    tradingAccountId: account.id,
                    accountMode: account.mode,
                    startedAt: now,
                    ...startingEntry(value),
                  },
                },
              },
            },
          },
          select: { id: true },
        });
        await appendSystemLines(
          tx,
          league.id,
          [
            {
              event: 'round_started',
              data: roundLineData({ roundNo: 1, startAt: now, endAt }),
            },
          ],
          now,
        );
        return league.id;
      }, TX_OPTIONS);
      return { leagueId, created: true };
    } catch (error) {
      if (isUniqueViolation(error)) {
        const winner = await this.createdBefore(userId, clientRequestId, name);
        if (winner) return winner;
      }
      throw error;
    }
  }

  /** Same member + request id: the league that request made. */
  private async createdBefore(userId: string, requestId: string, name: string) {
    const league = await this.prisma.friendLeague.findUnique({
      where: {
        createdByUserId_createRequestId: {
          createdByUserId: userId,
          createRequestId: requestId,
        },
      },
      select: { id: true, name: true },
    });
    if (!league) return null;
    if (league.name !== name)
      throw leagueError('FRIEND_LEAGUE_IDEMPOTENCY_CONFLICT');
    return { leagueId: league.id, created: false };
  }

  /**
   * Joins a league an invite named. A member who left earlier in the same
   * round continues from the original base with the same account, so leaving
   * never erases a loss.
   */
  async join(input: {
    userId: string;
    leagueId: string;
    tradingAccountId: unknown;
    admit: LeagueAdmission;
  }): Promise<{ leagueId: string; joined: boolean }> {
    const { userId, leagueId, tradingAccountId, admit } = input;
    if (!isEntityId(tradingAccountId))
      throw leagueError('INVALID_FRIEND_LEAGUE_REQUEST');
    const seq = await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, userId);
      const status = await this.memberStatus(tx, leagueId, userId);
      if (status === 'active') return null;
      if (status === 'kicked') throw leagueError('FRIEND_LEAGUE_REMOVED');
      // Refused before anything is valued; decided again under the locks.
      await admit(tx);
      await this.assertBelowLimit(tx, userId);
      const returning = await tx.friendLeagueEntry.findFirst({
        where: { userId, round: { leagueId, status: 'running' } },
        select: { id: true, tradingAccountId: true },
      });
      if (returning && returning.tradingAccountId !== tradingAccountId)
        throw leagueError('FRIEND_LEAGUE_ACCOUNT_FIXED', {
          tradingAccountId: returning.tradingAccountId,
        });
      const start = returning
        ? null
        : await this.startingValue(tx, userId, tradingAccountId);

      const league = await lockLeague(tx, leagueId);
      if (!league || league.status === 'closed')
        throw leagueError('FRIEND_LEAGUE_INVITE_EXPIRED');
      await admit(tx);
      if ((await this.memberStatus(tx, leagueId, userId)) === 'kicked')
        throw leagueError('FRIEND_LEAGUE_REMOVED');
      const members = await tx.friendLeagueMember.count({
        where: { leagueId, status: 'active' },
      });
      if (members >= LEAGUE_MAX_MEMBERS)
        throw leagueError('FRIEND_LEAGUE_FULL');

      const now = new Date();
      if (league.status === 'active') {
        const round = await lockRunningRound(tx, leagueId);
        // Its last minute: the next round starts before anyone else joins.
        if (!round || round.endAt <= now)
          throw leagueError('FRIEND_LEAGUE_ROUND_CHANGING');
        const entry = await tx.friendLeagueEntry.findUnique({
          where: { roundId_userId: { roundId: round.id, userId } },
          select: { id: true },
        });
        if (entry?.id !== returning?.id)
          throw leagueError('FRIEND_LEAGUE_ROUND_CHANGING');
        if (entry) {
          await tx.friendLeagueEntry.update({
            where: { id: entry.id },
            data: { leftAt: null },
            select: { id: true },
          });
          // Trades made while away belong to the same return.
          await markFirstTrades(tx, {
            roundIds: [round.id],
            since: null,
            until: now,
          });
        } else if (start)
          await tx.friendLeagueEntry.create({
            data: {
              roundId: round.id,
              userId,
              tradingAccountId: start.account.id,
              accountMode: start.account.mode,
              startedAt: now,
              ...startingEntry(start.value),
            },
            select: { id: true },
          });
      }
      const chat = await tx.friendLeagueChat.findUniqueOrThrow({
        where: { leagueId },
        select: { lastSeq: true },
      });
      const position = {
        status: 'active' as const,
        tradingAccountId,
        joinedAt: now,
        leftAt: null,
        // What was said before this join stays with those who were there.
        visibleAfterSeq: chat.lastSeq,
        lastReadSeq: chat.lastSeq + 1,
        messagePushAt: null,
        messagePushSeq: chat.lastSeq + 1,
        lastViewedAt: now,
      };
      await tx.friendLeagueMember.upsert({
        where: { leagueId_userId: { leagueId, userId } },
        create: { leagueId, userId, ...position },
        update: position,
        select: { id: true },
      });
      await tx.friendLeagueInvite.updateMany({
        where: { leagueId, inviteeUserId: userId, status: 'pending' },
        data: { status: 'accepted', respondedAt: now },
      });
      return appendSystemLines(
        tx,
        leagueId,
        [{ event: 'joined', subjectUserId: userId }],
        now,
      );
    }, TX_OPTIONS);
    if (seq === null) return { leagueId, joined: false };
    this.announce(leagueId, seq);
    return { leagueId, joined: true };
  }

  async leave(userId: string, leagueId: string): Promise<{ closed: boolean }> {
    const accountId = await this.activeAccountOf(userId, leagueId);
    // The return of this moment when the account can be valued, else the last
    // stored one: leaving never waits for a price.
    const values = await this.index
      .valueMany([accountId], new Date())
      .catch(() => new Map<string, AccountIndex>());
    const result = await this.prisma.$transaction(async (tx) => {
      const league = await lockLeague(tx, leagueId);
      if (!league) throw leagueError('FRIEND_LEAGUE_NOT_FOUND');
      const round = await lockRunningRound(tx, leagueId);
      if ((await this.memberStatus(tx, leagueId, userId)) !== 'active')
        throw leagueError('FRIEND_LEAGUE_NOT_FOUND');
      const now = new Date();
      if (round) {
        await markFirstTrades(tx, {
          roundIds: [round.id],
          since: null,
          until: now < round.endAt ? now : round.endAt,
        });
        const entry = (await lockEntries(tx, round.id)).find(
          (row) => row.userId === userId,
        );
        if (entry && !entry.closingAt) {
          const value = values.get(entry.tradingAccountId ?? '');
          const live =
            value &&
            value.epochSequence === entry.epochSequence &&
            entry.startedAt < value.valuedAt &&
            value.valuedAt < round.endAt
              ? advanceEntry(entry, value)
              : {};
          await tx.friendLeagueEntry.update({
            where: { id: entry.id },
            data: { ...live, leftAt: now },
            select: { id: true },
          });
          await rerank(tx, round.id);
        }
      }
      return depart(tx, league, userId, round?.id ?? null, now);
    }, TX_OPTIONS);
    this.events.publish({ type: 'member_removed', leagueId, userId });
    this.announce(leagueId, result.seq);
    return { closed: result.closed };
  }

  /** Owner only: this round's performance is erased and nothing lets the
   * member back in until the owner allows it. */
  async remove(
    ownerId: string,
    leagueId: string,
    memberId: string,
  ): Promise<{ userId: string }> {
    const { userId, seq } = await this.prisma.$transaction(async (tx) => {
      const league = await this.lockOwned(tx, ownerId, leagueId);
      const round = await lockRunningRound(tx, leagueId);
      const target = await this.targetMember(tx, league, memberId, 'active');
      const now = new Date();
      if (round) {
        const entry = await tx.friendLeagueEntry.findUnique({
          where: {
            roundId_userId: { roundId: round.id, userId: target.userId },
          },
          select: { id: true },
        });
        if (entry) await eraseEntry(tx, round.id, entry.id);
      }
      await tx.friendLeagueMember.update({
        where: { id: target.id },
        data: { status: 'kicked', leftAt: now },
        select: { id: true },
      });
      await endInvitations(tx, leagueId, target.userId, now);
      return {
        userId: target.userId,
        seq: await appendSystemLines(
          tx,
          leagueId,
          [{ event: 'removed', subjectUserId: target.userId }],
          now,
        ),
      };
    }, TX_OPTIONS);
    this.events.publish({ type: 'member_removed', leagueId, userId });
    this.announce(leagueId, seq);
    return { userId };
  }

  /** Owner only: a removed member may join again, as someone new. */
  async allow(ownerId: string, leagueId: string, memberId: string) {
    await this.prisma.$transaction(async (tx) => {
      const league = await this.lockOwned(tx, ownerId, leagueId);
      const target = await this.targetMember(tx, league, memberId, 'kicked');
      await tx.friendLeagueMember.update({
        where: { id: target.id },
        data: { status: 'left' },
        select: { id: true },
      });
    }, TX_OPTIONS);
  }

  async transferOwner(ownerId: string, leagueId: string, memberId: string) {
    const seq = await this.prisma.$transaction(async (tx) => {
      const league = await this.lockOwned(tx, ownerId, leagueId);
      const target = await this.targetMember(tx, league, memberId, 'active');
      await tx.friendLeague.update({
        where: { id: leagueId },
        data: { ownerUserId: target.userId },
        select: { id: true },
      });
      return appendSystemLines(
        tx,
        leagueId,
        [{ event: 'owner_changed', subjectUserId: target.userId }],
        new Date(),
      );
    }, TX_OPTIONS);
    this.announce(leagueId, seq);
  }

  /** Owner only: a league paused after two idle rounds starts a new one now. */
  async restart(ownerId: string, leagueId: string): Promise<void> {
    const { roundId, seq } = await this.prisma.$transaction(async (tx) => {
      const league = await this.lockOwned(tx, ownerId, leagueId);
      if (league.status !== 'paused')
        throw leagueError('FRIEND_LEAGUE_NOT_PAUSED');
      const now = new Date();
      const round = await startNextRound(tx, league, now);
      await tx.friendLeague.update({
        where: { id: leagueId },
        data: {
          status: 'active',
          pausedAt: null,
          idleRoundCount: 0,
          currentRoundNo: round.roundNo,
        },
        select: { id: true },
      });
      return {
        roundId: round.id,
        seq: await appendSystemLines(
          tx,
          leagueId,
          [{ event: 'round_started', data: roundLineData(round) }],
          now,
        ),
      };
    }, TX_OPTIONS);
    this.announce(leagueId, seq);
    // Everyone starts from now, not from the next five-minute refresh. If this
    // is lost, that refresh takes the starting values.
    void this.standings.refresh({ roundIds: [roundId] }).catch(() =>
      this.logger.warn(
        JSON.stringify({
          event: 'friend_league_restart_not_valued',
          roundId,
        }),
      ),
    );
  }

  /**
   * Competes with another own account from now on: only in a round that took
   * over the account of the last one, before the first trade.
   */
  async changeAccount(
    userId: string,
    leagueId: string,
    tradingAccountId: unknown,
  ): Promise<void> {
    if (!isEntityId(tradingAccountId))
      throw leagueError('INVALID_FRIEND_LEAGUE_REQUEST');
    if ((await this.activeAccountOf(userId, leagueId)) === tradingAccountId)
      return;
    await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, userId);
      const { account, value } = await this.startingValue(
        tx,
        userId,
        tradingAccountId,
      );
      const league = await lockLeague(tx, leagueId);
      const round = league && (await lockRunningRound(tx, leagueId));
      const now = new Date();
      if (!round || round.endAt <= now)
        throw leagueError('FRIEND_LEAGUE_ROUND_CHANGING');
      if ((await this.memberStatus(tx, leagueId, userId)) !== 'active')
        throw leagueError('FRIEND_LEAGUE_NOT_FOUND');
      const entry = (await lockEntries(tx, round.id)).find(
        (row) => row.userId === userId,
      );
      if (
        !entry?.continued ||
        entry.firstTradedAt ||
        !entry.tradingAccountId ||
        (await hasFillBetween(tx, entry.tradingAccountId, entry.startedAt, now))
      )
        throw leagueError('FRIEND_LEAGUE_ACCOUNT_FIXED');
      // The last round still takes its closing value from the old account.
      const closing = await tx.friendLeagueEntry.findFirst({
        where: {
          userId,
          closingAt: null,
          round: { leagueId, status: 'closing' },
        },
        select: { id: true },
      });
      if (closing) throw leagueError('FRIEND_LEAGUE_ROUND_CHANGING');
      await tx.friendLeagueEntry.update({
        where: { id: entry.id },
        data: {
          tradingAccountId: account.id,
          accountMode: account.mode,
          startedAt: now,
          carryIndex: 1,
          ...startingEntry(value),
        },
        select: { id: true },
      });
      await tx.friendLeagueMember.update({
        where: { leagueId_userId: { leagueId, userId } },
        data: { tradingAccountId: account.id },
        select: { id: true },
      });
    }, TX_OPTIONS);
    this.events.publish({ type: 'updated', leagueId });
  }

  /** The league the member looked at last is the one the app opens first. */
  async markViewed(userId: string, leagueId: string): Promise<void> {
    const { count } = await this.prisma.friendLeagueMember.updateMany({
      where: { leagueId, userId, status: 'active' },
      data: { lastViewedAt: new Date() },
    });
    if (count === 0) throw leagueError('FRIEND_LEAGUE_NOT_FOUND');
  }

  /** The result of a round was shown; older ones of the league go with it. */
  async markResultSeen(
    userId: string,
    leagueId: string,
    roundId: string,
  ): Promise<void> {
    const round = await this.prisma.friendLeagueRound.findFirst({
      where: {
        id: roundId,
        leagueId,
        status: 'finalized',
        entries: { some: { userId } },
      },
      select: { roundNo: true },
    });
    if (!round) throw leagueError('FRIEND_LEAGUE_ROUND_NOT_FOUND');
    await this.prisma.friendLeagueEntry.updateMany({
      where: {
        userId,
        resultSeenAt: null,
        finalizedAt: { not: null },
        round: { leagueId, roundNo: { lte: round.roundNo } },
      },
      data: { resultSeenAt: new Date() },
    });
  }

  // ------------------------------------------------------------ shared

  private async assertBelowLimit(tx: Tx, userId: string): Promise<void> {
    const joined = await tx.friendLeagueMember.count({
      where: { userId, status: 'active' },
    });
    if (joined >= LEAGUE_MAX_PER_MEMBER)
      throw leagueError('FRIEND_LEAGUE_LIMIT_REACHED');
  }

  /** The account, locked, and the index the member starts from. Never a
   * guess: an account that cannot be valued, or is worth nothing, is refused. */
  private async startingValue(
    tx: Tx,
    userId: string,
    tradingAccountId: string,
  ) {
    await tx.$queryRaw`
      SELECT "id" FROM "trading_accounts"
      WHERE "id" = ${tradingAccountId} AND "user_id" = ${userId}
      FOR NO KEY UPDATE`;
    const account = await tx.tradingAccount.findFirst({
      where: {
        id: tradingAccountId,
        userId,
        status: 'active',
        mode: { in: ['general', 'beginner'] },
      },
      select: ACCOUNT_SELECT,
    });
    if (!account) throw leagueError('FRIEND_LEAGUE_ACCOUNT_NOT_ALLOWED');
    let value: AccountIndex;
    try {
      value = await this.index.valueForStart(account, tx);
    } catch {
      throw leagueError('FRIEND_LEAGUE_ACCOUNT_NOT_VALUED');
    }
    if (value.index.lte(0)) throw leagueError('FRIEND_LEAGUE_ACCOUNT_EMPTY');
    return { account, value };
  }

  private async memberStatus(tx: Tx, leagueId: string, userId: string) {
    const member = await tx.friendLeagueMember.findUnique({
      where: { leagueId_userId: { leagueId, userId } },
      select: { status: true },
    });
    return member?.status ?? null;
  }

  private async activeAccountOf(userId: string, leagueId: string) {
    const member = isEntityId(leagueId)
      ? await this.prisma.friendLeagueMember.findFirst({
          where: { leagueId, userId, status: 'active' },
          select: { tradingAccountId: true },
        })
      : null;
    if (!member) throw leagueError('FRIEND_LEAGUE_NOT_FOUND');
    return member.tradingAccountId;
  }

  private async lockOwned(
    tx: Tx,
    ownerId: string,
    leagueId: string,
  ): Promise<LeagueRow> {
    const league = isEntityId(leagueId) ? await lockLeague(tx, leagueId) : null;
    if (
      !league ||
      (await this.memberStatus(tx, leagueId, ownerId)) !== 'active'
    )
      throw leagueError('FRIEND_LEAGUE_NOT_FOUND');
    if (league.ownerUserId !== ownerId)
      throw leagueError('FRIEND_LEAGUE_OWNER_ONLY');
    return league;
  }

  private async targetMember(
    tx: Tx,
    league: LeagueRow,
    memberId: string,
    status: 'active' | 'kicked',
  ) {
    const member = isEntityId(memberId)
      ? await tx.friendLeagueMember.findFirst({
          where: {
            id: memberId,
            leagueId: league.id,
            status,
            userId: { not: league.ownerUserId ?? '' },
          },
          select: { id: true, userId: true },
        })
      : null;
    if (!member) throw leagueError('FRIEND_LEAGUE_MEMBER_NOT_FOUND');
    return member;
  }

  private announce(leagueId: string, seq: number | null): void {
    this.events.publish({ type: 'updated', leagueId });
    if (seq !== null) this.events.publish({ type: 'message', leagueId, seq });
  }
}

/** The stored values of someone who starts at `value`: 0%. */
function startingEntry(value: AccountIndex) {
  return {
    baseIndex: value.index,
    lastIndex: value.index,
    epochSequence: value.epochSequence,
    valuedAt: value.valuedAt,
    returnRate: new Prisma.Decimal(0),
  };
}
