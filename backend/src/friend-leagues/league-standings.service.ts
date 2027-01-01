import { Injectable, Logger } from '@nestjs/common';
import { Prisma, type FriendLeagueEntry } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { LeagueEventsService } from './league-events.service';
import { type AccountIndex, LeagueIndexService } from './league-index.service';
import { LeagueEpochRepairService } from './league-epoch-repair.service';
import {
  kstDateColumn,
  LEAGUE_REFRESH_MS,
  leagueReturnRate,
  nextLeaderState,
} from './league.policy';
import {
  appendSystemLines,
  type EntryValueUpdate,
  isAbove,
  lockEntries,
  lockLeague,
  lockRound,
  markFirstTrades,
  rankedEntries,
  ROUND_SELECT,
  type RoundRow,
  writeDailyRecords,
  writeEntryValues,
  writeRanks,
} from './league-store';

/** Fills already looked at are looked at again this far back: a fill may
 * commit well after the instant it is stamped with. */
const TRADE_LOOKBACK_MS = 10 * 60_000;

/** One member who dropped in the standings, and who went past them. */
export type Overtake = {
  leagueId: string;
  leagueName: string;
  userId: string;
  rank: number;
  overtakenByUserIds: string[];
};

export type RefreshResult = {
  leagues: number;
  valued: number;
  unvalued: number;
  repaired: number;
  /** Leagues whose publish failed or that the time budget left out. */
  skipped: number;
  overtakes: Overtake[];
};

/**
 * Live standings of every running round, every five minutes
 * (docs/friend-league-contract.md §5). Follows the general-season ranking:
 * reads never value anything, an account in several leagues is valued once,
 * price reads are shared, at most four valuations run at a time, and a member
 * who cannot be valued keeps the last value. Members without a trade in the
 * round are not valued at all.
 */
@Injectable()
export class LeagueStandingsService {
  private readonly logger = new Logger(LeagueStandingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly index: LeagueIndexService,
    private readonly repair: LeagueEpochRepairService,
    private readonly events: LeagueEventsService,
  ) {}

  /** Whether five minutes have passed since the last refresh. */
  async isDue(now: Date): Promise<boolean> {
    const [row] = await this.prisma.$queryRaw<
      Array<{ rounds: number; capturedAt: Date | null }>
    >`
      SELECT count(*)::int AS "rounds",
        max("ranking_captured_at") AS "capturedAt"
      FROM "friend_league_rounds"
      WHERE "status" = 'running' AND "end_at" > ${now}`;
    return (
      row.rounds > 0 &&
      (!row.capturedAt ||
        now.getTime() - row.capturedAt.getTime() >= LEAGUE_REFRESH_MS)
    );
  }

  /** Every running round, or only `roundIds`. */
  async refresh({
    roundIds,
    shouldStop = () => false,
  }: {
    roundIds?: string[];
    shouldStop?: () => boolean;
  } = {}): Promise<RefreshResult> {
    const capturedAt = new Date();
    const result: RefreshResult = {
      leagues: 0,
      valued: 0,
      unvalued: 0,
      repaired: 0,
      skipped: 0,
      overtakes: [],
    };
    const rounds = await this.prisma.friendLeagueRound.findMany({
      where: {
        status: 'running',
        endAt: { gt: capturedAt },
        ...(roundIds ? { id: { in: roundIds } } : {}),
      },
      orderBy: [
        { rankingCapturedAt: { sort: 'asc', nulls: 'first' } },
        { id: 'asc' },
      ],
      select: ROUND_SELECT,
    });
    if (rounds.length === 0) return result;
    const oldest = Math.min(
      ...rounds.map((round) =>
        (round.rankingCapturedAt ?? round.startAt).getTime(),
      ),
    );
    await markFirstTrades(this.prisma, {
      roundIds: rounds.map((round) => round.id),
      since: new Date(oldest - TRADE_LOOKBACK_MS),
      until: capturedAt,
    });

    // A member who traded, or whose starting value is still missing.
    const due = await this.prisma.friendLeagueEntry.findMany({
      where: {
        roundId: { in: rounds.map((round) => round.id) },
        leftAt: null,
        tradingAccountId: { not: null },
        OR: [{ firstTradedAt: { not: null } }, { baseIndex: null }],
      },
      select: { roundId: true, tradingAccountId: true },
    });
    const accountIds = [
      ...new Set(due.map((entry) => entry.tradingAccountId!)),
    ];
    const values = await this.index.valueMany(
      accountIds,
      capturedAt,
      shouldStop,
    );
    result.valued = values.size;
    result.unvalued = accountIds.length - values.size;

    const active = new Set(due.map((entry) => entry.roundId));
    const idle = rounds.filter(
      (round) => !active.has(round.id) && !this.dayChanged(round, capturedAt),
    );
    if (idle.length > 0)
      await this.prisma.friendLeagueRound.updateMany({
        where: {
          id: { in: idle.map((round) => round.id) },
          status: 'running',
        },
        data: { rankingCapturedAt: capturedAt },
      });
    result.leagues = idle.length;

    const idleIds = new Set(idle.map((round) => round.id));
    const outdated: string[] = [];
    for (const round of rounds) {
      if (idleIds.has(round.id)) continue;
      if (shouldStop()) {
        result.skipped++;
        continue;
      }
      try {
        const published = await this.publish(round.id, capturedAt, values);
        if (!published) continue;
        result.leagues++;
        result.overtakes.push(...published.overtakes);
        outdated.push(...published.outdatedEntryIds);
      } catch {
        result.skipped++;
        this.logger.error(
          JSON.stringify({
            event: 'friend_league_publish_failed',
            roundId: round.id,
          }),
        );
      }
    }
    if (outdated.length > 0)
      result.repaired = await this.repair.repair(outdated);
    if (result.unvalued > 0)
      this.logger.warn(
        JSON.stringify({
          event: 'friend_league_accounts_not_valued',
          unvalued: result.unvalued,
        }),
      );
    return result;
  }

  /** The first refresh after a KST midnight records the day that ended. */
  private dayChanged(round: RoundRow, at: Date): boolean {
    const yesterday = new Date(kstDateColumn(at).getTime() - 24 * 3_600_000);
    return (
      yesterday >= kstDateColumn(round.startAt) &&
      (!round.dailyRecordedOn || round.dailyRecordedOn < yesterday)
    );
  }

  private publish(
    roundId: string,
    capturedAt: Date,
    values: ReadonlyMap<string, AccountIndex>,
  ) {
    return this.prisma
      .$transaction(
        async (tx) => {
          const found = await tx.friendLeagueRound.findUnique({
            where: { id: roundId },
            select: { leagueId: true },
          });
          const league = found && (await lockLeague(tx, found.leagueId));
          if (!league) return null;
          const round = await lockRound(tx, roundId);
          if (
            round?.status !== 'running' ||
            round.endAt <= new Date() ||
            (round.rankingCapturedAt && round.rankingCapturedAt >= capturedAt)
          )
            return null;

          const entries = await lockEntries(tx, roundId);
          const before = new Map(
            entries.map((entry) => [
              entry.id,
              { rank: entry.currentRank, returnRate: entry.returnRate },
            ]),
          );
          const outdatedEntryIds: string[] = [];
          const updates: EntryValueUpdate[] = [];
          for (const entry of entries) {
            const value = this.valueOf(entry, values);
            if (!value) continue;
            // Its epoch ended without the carry: rebuilt first, then valued.
            if (value.epochSequence !== entry.epochSequence) {
              outdatedEntryIds.push(entry.id);
              continue;
            }
            const update = advanceEntry(entry, value);
            Object.assign(entry, update);
            updates.push({ id: entry.id, ...update });
          }
          await writeEntryValues(tx, updates);

          const ranked = rankedEntries(entries);
          await writeRanks(tx, roundId, ranked);

          let dailyRecordedOn = round.dailyRecordedOn;
          if (this.dayChanged(round, capturedAt)) {
            const day = new Date(capturedAt.getTime() - 24 * 3_600_000);
            const ranks = await writeDailyRecords(tx, {
              roundId,
              day,
              capturedAt,
              entries,
            });
            await tx.$executeRaw`
              UPDATE "friend_league_entries" e
              SET "previous_day_rank" = v.rank, "updated_at" = CURRENT_TIMESTAMP
              FROM (
                SELECT s."id", r.rank FROM "friend_league_entries" s
                LEFT JOIN unnest(
                  ${[...ranks.keys()]}::text[], ${[...ranks.values()]}::int[]
                ) AS r(id, rank) ON r.id = s."id"
                WHERE s."round_id" = ${roundId}
              ) v
              WHERE e."id" = v."id"
                AND e."previous_day_rank" IS DISTINCT FROM v.rank`;
            dailyRecordedOn = kstDateColumn(day);
          }

          const { announce, ...leaderState } = nextLeaderState(
            round,
            ranked.filter((row) => row.rank === 1).map((row) => row.entry.id),
          );
          await tx.friendLeagueRound.update({
            where: { id: roundId },
            data: {
              rankingCapturedAt: capturedAt,
              rankedCount: ranked.length,
              dailyRecordedOn,
              ...leaderState,
            },
            select: { id: true },
          });
          const userOf = (entryId: string) =>
            entries.find((entry) => entry.id === entryId)?.userId ?? null;
          const seq = await appendSystemLines(
            tx,
            league.id,
            announce
              ? [
                  {
                    event: 'leader_changed',
                    subjectUserId: userOf(announce.leaderEntryId),
                    objectUserId: userOf(announce.overtakenEntryId),
                  },
                ]
              : [],
            new Date(),
          );
          return {
            leagueId: league.id,
            seq,
            outdatedEntryIds,
            overtakes: findOvertakes(league, ranked, before),
          };
        },
        { timeout: 15_000, maxWait: 10_000 },
      )
      .then((published) => {
        if (published) {
          this.events.publish(
            { type: 'updated', leagueId: published.leagueId },
            ...(published.seq !== null
              ? [
                  {
                    type: 'message' as const,
                    leagueId: published.leagueId,
                    seq: published.seq,
                  },
                ]
              : []),
          );
        }
        return published;
      });
  }

  private valueOf(
    entry: FriendLeagueEntry,
    values: ReadonlyMap<string, AccountIndex>,
  ): AccountIndex | null {
    if (entry.leftAt || entry.closingAt || !entry.tradingAccountId) return null;
    const value = values.get(entry.tradingAccountId);
    // Someone who (re)started after the values were taken waits for the next.
    return value && entry.startedAt < value.valuedAt ? value : null;
  }
}

/** The entry's stored values at a new index of its own epoch. A missing base
 * is this index, unless the account is worth nothing: that can never produce
 * a return, so the entry keeps waiting (until a reset opens a new epoch). */
export function advanceEntry(
  entry: Pick<
    FriendLeagueEntry,
    'baseIndex' | 'carryIndex' | 'returnRate' | 'epochSequence'
  >,
  value: AccountIndex,
): Omit<EntryValueUpdate, 'id'> {
  const baseIndex = entry.baseIndex ?? (value.index.gt(0) ? value.index : null);
  return {
    baseIndex,
    lastIndex: value.index,
    epochSequence: value.epochSequence,
    valuedAt: value.valuedAt,
    returnRate: baseIndex
      ? leagueReturnRate({
          carryIndex: entry.carryIndex,
          baseIndex,
          index: value.index,
        })
      : null,
  };
}

/**
 * Members who fell because someone who was not above them now is. Both must
 * have been ranked before: a newcomer entering the ranking overtook nobody.
 */
export function findOvertakes(
  league: { id: string; name: string },
  ranked: ReadonlyArray<{
    entry: {
      id: string;
      userId: string | null;
      leftAt: Date | null;
      returnRate: Prisma.Decimal;
    };
    rank: number;
  }>,
  before: ReadonlyMap<
    string,
    { rank: number | null; returnRate: Prisma.Decimal | null }
  >,
): Overtake[] {
  const previous = (id: string) => {
    const row = before.get(id);
    return row && row.rank !== null && row.returnRate !== null
      ? { rank: row.rank, returnRate: row.returnRate }
      : null;
  };
  return ranked.flatMap(({ entry, rank }) => {
    const mine = previous(entry.id);
    if (!mine || rank <= mine.rank || !entry.userId || entry.leftAt) return [];
    const overtakenByUserIds = ranked.flatMap((other) => {
      const theirs = previous(other.entry.id);
      return other.entry.userId &&
        theirs &&
        isAbove(other.entry, entry) &&
        !isAbove(theirs, mine)
        ? [other.entry.userId]
        : [];
    });
    return overtakenByUserIds.length === 0
      ? []
      : [
          {
            leagueId: league.id,
            leagueName: league.name,
            userId: entry.userId,
            rank,
            overtakenByUserIds,
          },
        ];
  });
}
