import { Injectable, Logger } from '@nestjs/common';
import { databaseFailureKind } from '../common/database-failure';
import { Prisma, type FriendLeagueEntry } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { LeagueEpochRepairService } from './league-epoch-repair.service';
import { type LeagueEvent, LeagueEventsService } from './league-events.service';
import { type AccountIndex, LeagueIndexService } from './league-index.service';
import { advanceEntry } from './league-standings.service';
import { leagueError } from './league.errors';
import {
  dateText,
  kstDateColumn,
  LEAGUE_BOUNDARY_GRACE_MS,
  LEAGUE_CLOSING_RETRY_MS,
  LEAGUE_IDLE_ROUND_LIMIT,
  leagueReturnRate,
  roundEndAt,
  winnerText,
} from './league.policy';
import {
  appendSystemLines,
  type LeagueRow,
  lockEntries,
  lockLeague,
  lockRound,
  markFirstTrades,
  rankedEntries,
  ROUND_SELECT,
  type RoundRow,
  type SystemLine,
  writeDailyRecords,
} from './league-store';

type Tx = Prisma.TransactionClient;

/** Rounds handled per pass; every league ends at the same midnight. */
const ROLL_BATCH = 100;
const CLOSING_BATCH = 100;
/** Leagues whose accounts are valued together. */
const CLOSING_CHUNK = 10;
/** How far back a winning streak is counted (over two years of rounds). */
const STREAK_LIMIT = 60;

export type RoundPassResult = {
  rolled: number;
  paused: number;
  finalized: number;
  /** Members closed with the last stored value after 30 minutes. */
  closedWithLastValue: number;
  /** Rounds still waiting for a member's closing value. */
  waiting: number;
  failed: number;
};

/** The dates a chat line shows for a round. */
export function roundLineData(round: {
  roundNo: number;
  startAt: Date;
  endAt: Date;
}): Prisma.InputJsonObject {
  return {
    roundNo: round.roundNo,
    startDate: dateText(kstDateColumn(round.startAt)),
    endDate: dateText(kstDateColumn(new Date(round.endAt.getTime() - 1))),
  };
}

/**
 * The next round of a league with an entry for every current member, on the
 * account they had: until their first trade they may still pick another one.
 * Their starting values follow: from the closing value of the round before
 * when this one starts where that ended, else from a first valuation.
 *
 * Each entry refers to its member's account, so storing them waits for an
 * order or a reset going on there, and meanwhile the other members' orders
 * would wait for the league. The league gives way after half a second and is
 * tried again later. Call it as late in a transaction as possible.
 */
export async function startNextRound(
  tx: Tx,
  league: LeagueRow,
  startAt: Date,
): Promise<RoundRow> {
  const round = await tx.friendLeagueRound.create({
    data: {
      leagueId: league.id,
      roundNo: league.currentRoundNo + 1,
      startAt,
      endAt: roundEndAt(startAt),
    },
    select: ROUND_SELECT,
  });
  const members = await tx.friendLeagueMember.findMany({
    where: { leagueId: league.id, status: 'active' },
    orderBy: { joinedAt: 'asc' },
    select: {
      userId: true,
      tradingAccountId: true,
      tradingAccount: { select: { mode: true } },
    },
  });
  const epochs = await tx.generalAccountReset.groupBy({
    by: ['tradingAccountId'],
    where: {
      tradingAccountId: { in: members.map((row) => row.tradingAccountId) },
    },
    _max: { sequence: true },
  });
  const epochOf = new Map(
    epochs.map((row) => [row.tradingAccountId, row._max.sequence ?? 0]),
  );
  await tx.$executeRaw`SET LOCAL statement_timeout = '500ms'`;
  try {
    await tx.friendLeagueEntry.createMany({
      data: members.map((member) => ({
        roundId: round.id,
        userId: member.userId,
        tradingAccountId: member.tradingAccountId,
        accountMode: member.tradingAccount.mode,
        continued: true,
        startedAt: startAt,
        epochSequence: epochOf.get(member.tradingAccountId) ?? 0,
      })),
    });
  } catch (error) {
    throw databaseFailureKind(error) === 'statement_timeout'
      ? leagueError('FRIEND_LEAGUE_ROUND_CHANGING')
      : error;
  }
  await tx.$executeRaw`SET LOCAL statement_timeout = DEFAULT`;
  return round;
}

/**
 * Ends rounds, once (docs/friend-league-contract.md §6). Three steps, each
 * finding its own work in the database, so a pass may be repeated, interrupted
 * or late:
 *   1. roll: at 00:00 KST (plus a minute for late commits) the round stops and
 *      the next one starts, or the league pauses after two idle rounds;
 *   2. close: every member is valued once; that index is written as the old
 *      round's closing value AND the new round's base in one transaction, so
 *      nothing is lost or counted twice;
 *   3. finalize: when everyone is closed, or after 30 minutes with the last
 *      stored values, ranks and the winner's sentence are stored for good.
 */
@Injectable()
export class LeagueRoundService {
  private readonly logger = new Logger(LeagueRoundService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly index: LeagueIndexService,
    private readonly repair: LeagueEpochRepairService,
    private readonly events: LeagueEventsService,
  ) {}

  async hasWork(now: Date): Promise<boolean> {
    const round = await this.prisma.friendLeagueRound.findFirst({
      where: {
        OR: [
          { status: 'closing' },
          {
            status: 'running',
            endAt: { lte: new Date(now.getTime() - LEAGUE_BOUNDARY_GRACE_MS) },
          },
        ],
      },
      select: { id: true },
    });
    return round !== null;
  }

  async run(shouldStop: () => boolean = () => false): Promise<RoundPassResult> {
    const result: RoundPassResult = {
      rolled: 0,
      paused: 0,
      finalized: 0,
      closedWithLastValue: 0,
      waiting: 0,
      failed: 0,
    };
    const due = await this.prisma.friendLeagueRound.findMany({
      where: {
        status: 'running',
        endAt: { lte: new Date(Date.now() - LEAGUE_BOUNDARY_GRACE_MS) },
      },
      orderBy: [{ endAt: 'asc' }, { id: 'asc' }],
      take: ROLL_BATCH,
      select: { id: true, leagueId: true },
    });
    for (const round of due) {
      if (shouldStop()) return result;
      try {
        const rolled = await this.roll(round.leagueId, round.id);
        if (!rolled) continue;
        result.rolled++;
        if (rolled.paused) result.paused++;
      } catch {
        this.fail(result, 'friend_league_roll_failed', round.id);
      }
    }

    const closing = await this.prisma.friendLeagueRound.findMany({
      where: { status: 'closing' },
      orderBy: [{ endAt: 'asc' }, { id: 'asc' }],
      take: CLOSING_BATCH,
      select: { id: true, leagueId: true },
    });
    // One value per account for the whole pass, also across chunks.
    const values = new Map<string, AccountIndex>();
    const tried = new Set<string>();
    for (let start = 0; start < closing.length; start += CLOSING_CHUNK) {
      if (shouldStop()) return result;
      const chunk = closing.slice(start, start + CLOSING_CHUNK);
      const open = await this.prisma.friendLeagueEntry.findMany({
        where: {
          roundId: { in: chunk.map((round) => round.id) },
          closingAt: null,
          leftAt: null,
          tradingAccountId: { not: null },
        },
        select: { tradingAccountId: true },
      });
      const accounts = [
        ...new Set(open.map((entry) => entry.tradingAccountId!)),
      ].filter((id) => !tried.has(id));
      accounts.forEach((id) => tried.add(id));
      for (const [id, value] of await this.index.valueMany(
        accounts,
        new Date(),
        shouldStop,
      ))
        values.set(id, value);
      for (const round of chunk) {
        try {
          const closed = await this.close(round.leagueId, round.id, values);
          if (!closed) continue;
          result.closedWithLastValue += closed.withLastValue;
          if (closed.finalized) result.finalized++;
          else result.waiting++;
          if (closed.outdated.length > 0)
            await this.repair.repair(closed.outdated);
        } catch {
          this.fail(result, 'friend_league_close_failed', round.id);
        }
      }
    }
    return result;
  }

  private fail(result: RoundPassResult, event: string, roundId: string) {
    result.failed++;
    this.logger.error(JSON.stringify({ event, roundId }));
  }

  private async roll(leagueId: string, roundId: string) {
    const rolled = await this.prisma.$transaction(
      async (tx) => {
        const league = await lockLeague(tx, leagueId);
        if (!league || league.status !== 'active') return null;
        const round = await lockRound(tx, roundId);
        if (round?.status !== 'running' || round.endAt > new Date())
          return null;
        await markFirstTrades(tx, {
          roundIds: [roundId],
          since: null,
          until: round.endAt,
        });
        const traded = await tx.friendLeagueEntry.findFirst({
          where: { roundId, firstTradedAt: { not: null } },
          select: { id: true },
        });
        const idleRoundCount = traded ? 0 : league.idleRoundCount + 1;
        const paused = idleRoundCount >= LEAGUE_IDLE_ROUND_LIMIT;
        await tx.friendLeagueRound.update({
          where: { id: roundId },
          data: { status: 'closing' },
          select: { id: true },
        });
        const lines: SystemLine[] = [
          { event: 'round_ended', data: roundLineData(round) },
        ];
        if (paused) lines.push({ event: 'paused' });
        else {
          const next = await startNextRound(tx, league, round.endAt);
          lines.push({ event: 'round_started', data: roundLineData(next) });
        }
        const now = new Date();
        await tx.friendLeague.update({
          where: { id: leagueId },
          data: {
            idleRoundCount,
            ...(paused
              ? { status: 'paused', pausedAt: now }
              : { currentRoundNo: round.roundNo + 1 }),
          },
          select: { id: true },
        });
        return {
          paused,
          seq: await appendSystemLines(tx, leagueId, lines, now),
        };
      },
      { timeout: 15_000, maxWait: 10_000 },
    );
    if (rolled) this.announce(leagueId, rolled.seq);
    return rolled;
  }

  /** The members' closing values, each written together with the base of the
   * next round; then the final result once nobody is left open. */
  private async close(
    leagueId: string,
    roundId: string,
    values: ReadonlyMap<string, AccountIndex>,
  ) {
    const closed = await this.prisma.$transaction(
      async (tx) => {
        const league = await lockLeague(tx, leagueId);
        if (!league) return null;
        const round = await lockRound(tx, roundId);
        if (round?.status !== 'closing') return null;
        const entries = await lockEntries(tx, roundId);
        const next = await tx.friendLeagueRound.findUnique({
          where: {
            leagueId_roundNo: { leagueId, roundNo: round.roundNo + 1 },
          },
          select: { id: true, status: true, startAt: true },
        });
        // A round its owner started later has its own start, not this end.
        const nextEntries =
          next?.status === 'running' &&
          next.startAt.getTime() === round.endAt.getTime()
            ? await lockEntries(tx, next.id)
            : [];

        const now = new Date();
        const giveUp =
          now.getTime() - round.endAt.getTime() >= LEAGUE_CLOSING_RETRY_MS;
        const outdated: string[] = [];
        let withLastValue = 0;
        for (const entry of entries) {
          if (entry.closingAt) continue;
          const value = entry.leftAt
            ? null
            : (values.get(entry.tradingAccountId ?? '') ?? null);
          const usable =
            value?.epochSequence === entry.epochSequence ? value : null;
          if (value && !usable) outdated.push(entry.id);
          if (!entry.leftAt && !usable) {
            if (!giveUp) continue;
            withLastValue++;
          }
          if (usable) Object.assign(entry, advanceEntry(entry, usable));
          entry.closingIndex = entry.lastIndex;
          entry.closingAt = now;
          await tx.friendLeagueEntry.update({
            where: { id: entry.id },
            data: {
              baseIndex: entry.baseIndex,
              lastIndex: entry.lastIndex,
              returnRate: entry.returnRate,
              valuedAt: usable?.valuedAt ?? entry.valuedAt,
              closingIndex: entry.closingIndex,
              closingAt: now,
            },
            select: { id: true },
          });
          await this.startFromClosing(tx, entry, nextEntries);
        }

        if (entries.some((entry) => !entry.closingAt))
          return { finalized: false, outdated, withLastValue };
        await this.finalize(tx, league, round, entries, now);
        return { finalized: true, outdated: [], withLastValue };
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    if (closed?.finalized) this.events.publish({ type: 'updated', leagueId });
    return closed;
  }

  /** The closing index IS the next base: one number, one epoch, one commit. */
  private async startFromClosing(
    tx: Tx,
    entry: FriendLeagueEntry,
    nextEntries: readonly FriendLeagueEntry[],
  ): Promise<void> {
    const next = nextEntries.find(
      (row) =>
        row.userId === entry.userId &&
        row.tradingAccountId === entry.tradingAccountId &&
        row.continued,
    );
    if (!next) return;
    const index = entry.closingIndex;
    const base = index?.gt(0) ? index : null;
    await tx.friendLeagueEntry.update({
      where: { id: next.id },
      data: {
        baseIndex: base,
        lastIndex: index,
        epochSequence: entry.epochSequence,
        valuedAt: entry.valuedAt,
        returnRate:
          base && index
            ? leagueReturnRate({
                carryIndex: next.carryIndex,
                baseIndex: base,
                index,
              })
            : null,
      },
      select: { id: true },
    });
  }

  private async finalize(
    tx: Tx,
    league: LeagueRow,
    round: RoundRow,
    entries: FriendLeagueEntry[],
    now: Date,
  ): Promise<void> {
    const ranked = rankedEntries(entries);
    const lastDay = new Date(round.endAt.getTime() - 1);
    await writeDailyRecords(tx, {
      roundId: round.id,
      day: lastDay,
      capturedAt: now,
      entries,
    });
    const winners = ranked.filter((row) => row.rank === 1);
    const winner = winners.length === 1 ? winners[0].entry : null;
    const text =
      ranked.length < 2
        ? null
        : winnerText({
            ranked: ranked.map(({ entry, rank }) => ({
              entryId: entry.id,
              rank,
              returnRate: entry.returnRate,
            })),
            roundStartAt: round.startAt,
            roundEndAt: round.endAt,
            winnerStartedAt: winner?.startedAt ?? null,
            winningStreak: winner?.userId
              ? 1 +
                (await this.previousWins(tx, league.id, round, winner.userId))
              : 1,
            days: await tx.friendLeagueDailyRecord.findMany({
              where: { roundId: round.id },
              select: {
                entryId: true,
                recordDate: true,
                rank: true,
                rankedCount: true,
              },
            }),
          });
    await tx.$executeRaw`
      UPDATE "friend_league_entries" e SET
        "final_rank" = v.rank,
        "final_return_rate" = CASE WHEN v.rank IS NULL THEN NULL
          ELSE e."return_rate" END,
        "current_rank" = v.rank, "finalized_at" = ${now},
        "updated_at" = CURRENT_TIMESTAMP
      FROM (
        SELECT s."id", r.rank FROM "friend_league_entries" s
        LEFT JOIN unnest(
          ${ranked.map((row) => row.entry.id)}::text[],
          ${ranked.map((row) => row.rank)}::int[]
        ) AS r(id, rank) ON r.id = s."id"
        WHERE s."round_id" = ${round.id}
      ) v
      WHERE e."id" = v."id" AND e."finalized_at" IS NULL
    `;
    await tx.friendLeagueRound.update({
      where: { id: round.id },
      data: {
        status: 'finalized',
        finalizedAt: now,
        rankedCount: ranked.length,
        winnerText: text,
        rankingCapturedAt: now,
        dailyRecordedOn: kstDateColumn(lastDay),
      },
      select: { id: true },
    });
  }

  /** Rounds right before this one that the same member won, in a row. */
  private async previousWins(
    tx: Tx,
    leagueId: string,
    round: RoundRow,
    userId: string,
  ): Promise<number> {
    const earlier = await tx.friendLeagueRound.findMany({
      where: { leagueId, roundNo: { lt: round.roundNo } },
      orderBy: { roundNo: 'desc' },
      take: STREAK_LIMIT,
      select: { entries: { where: { userId }, select: { finalRank: true } } },
    });
    const broken = earlier.findIndex((row) => row.entries[0]?.finalRank !== 1);
    return broken === -1 ? earlier.length : broken;
  }

  private announce(leagueId: string, seq: number | null): void {
    const events: LeagueEvent[] = [{ type: 'updated', leagueId }];
    if (seq !== null) events.push({ type: 'message', leagueId, seq });
    this.events.publish(...events);
  }
}
