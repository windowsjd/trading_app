import type { Prisma } from '../generated/prisma/client';
import type { LeagueEvent } from './league-events.service';
import { DELETED_LEAGUE_MEMBER_NAME } from './league.policy';
import {
  depart,
  eraseEntry,
  lockEntries,
  lockLeague,
  lockRound,
  lockRunningRound,
} from './league-store';

type Tx = Prisma.TransactionClient;

/**
 * Friend-league and block steps of the account deletion transaction
 * (docs/friend-league-contract.md §15, docs/account-deletion-contract.md
 * §5.3). They run before purgeDeletionScope, which holds the DELETE
 * statements, and after lockDeletionScope, which holds every league the member
 * was ever in:
 *
 * 1. an unfinished round forgets the member's performance and is ranked again
 *    without it; memberships end as if the member had left (the earliest
 *    joined member takes over, the last one closes the league);
 * 2. finished rounds are the other members' results: rank and return stay
 *    there without the member (탈퇴한 회원);
 * 3. pushes to others that may name the member are dropped;
 * 4. an open report by or about the member can still be settled: it keeps
 *    what it needs and loses who it was. Nothing of it is shown in the room;
 * 5. photo objects of every other message are linked to the receipt;
 * 6. a block somebody made on an anonymous post stays in their list, so its
 *    disappearance does not tell who the author was.
 *
 * Returns what to publish once the transaction has committed.
 */
export async function prepareLeagueAccountDeletion(
  tx: Tx,
  input: { userId: string; accountDeletionId: string; now: Date },
): Promise<LeagueEvent[]> {
  const { userId: user, now } = input;
  await tx.$executeRaw`
    UPDATE user_blocks SET blocked_user_id = NULL
    WHERE blocked_user_id = ${user} AND kind = 'anonymous'`;
  const memberships = await tx.friendLeagueMember.findMany({
    where: { userId: user },
    orderBy: { leagueId: 'asc' },
    select: { leagueId: true, status: true },
  });
  if (memberships.length === 0) return [];

  const events: LeagueEvent[] = [];
  const unfinished = await tx.friendLeagueEntry.findMany({
    where: { userId: user, round: { status: { in: ['running', 'closing'] } } },
    orderBy: { roundId: 'asc' },
    select: { id: true, roundId: true },
  });
  for (const entry of unfinished) {
    await lockRound(tx, entry.roundId);
    await lockEntries(tx, entry.roundId);
    await eraseEntry(tx, entry.roundId, entry.id);
  }
  for (const { leagueId, status } of memberships) {
    events.push({ type: 'updated', leagueId });
    if (status === 'active') {
      events.push({ type: 'member_removed', leagueId, userId: user });
      const league = await lockLeague(tx, leagueId);
      const round = await lockRunningRound(tx, leagueId);
      const { seq } = await depart(tx, league!, user, round?.id ?? null, now);
      if (seq !== null) events.push({ type: 'message', leagueId, seq });
    }
    events.push({ type: 'resync', leagueId });
  }
  // Without a rank nothing is left to show: those rows go with the purge.
  await tx.$executeRaw`
    UPDATE friend_league_entries
    SET user_id = NULL, trading_account_id = NULL, base_index = NULL,
        carry_index = 1, last_index = NULL, epoch_sequence = 0,
        valued_at = NULL, first_traded_at = NULL, closing_index = NULL,
        closing_at = NULL, result_seen_at = NULL
    WHERE user_id = ${user} AND final_rank IS NOT NULL`;

  // A member deleting one of these messages, or an operator settling a report
  // on one, goes first or finds it gone.
  await tx.$queryRaw`
    SELECT id FROM friend_league_messages WHERE sender_user_id = ${user}
    ORDER BY id FOR UPDATE`;
  // Who overtook whom is not stored with a push, so all of these leagues' go.
  await tx.$executeRaw`
    DELETE FROM push_notifications p
    WHERE (p.type = 'friend_league_message' AND p.source_key IN (
        SELECT 'league_message:' || m.league_id || ':' || m.seq
        FROM friend_league_messages m WHERE m.sender_user_id = ${user}))
      OR (p.type = 'friend_league_rank' AND split_part(p.source_key, ':', 2)
        = ANY(${memberships.map((row) => row.leagueId)}::text[]))
      OR (p.type = 'friend_league_invite' AND split_part(p.source_key, ':', 2) IN (
        SELECT i.id FROM friend_league_invites i WHERE i.inviter_user_id = ${user}))`;

  await tx.$executeRaw`
    UPDATE friend_league_messages m
    SET sender_user_id = NULL, client_request_id = NULL
    WHERE m.sender_user_id = ${user} AND EXISTS (
      SELECT 1 FROM friend_league_reports r
      WHERE r.message_id = m.id AND r.resolved_at IS NULL)`;
  await tx.$executeRaw`
    UPDATE friend_league_reports SET
      reporter_user_id = NULLIF(reporter_user_id, ${user}),
      reported_user_id = NULLIF(reported_user_id, ${user}),
      evidence = CASE WHEN reported_user_id = ${user}
        THEN jsonb_set(evidence, '{nickname}', to_jsonb(${DELETED_LEAGUE_MEMBER_NAME}::text))
        ELSE evidence END
    WHERE resolved_at IS NULL
      AND (reporter_user_id = ${user} OR reported_user_id = ${user})`;
  await tx.$executeRaw`
    INSERT INTO community_photo_cleanups
      (object_key, account_deletion_id, attempts, next_attempt_at, created_at, updated_at)
    SELECT ph.object_key, ${input.accountDeletionId}, 0,
           timezone('UTC', clock_timestamp()), timezone('UTC', clock_timestamp()),
           timezone('UTC', clock_timestamp())
    FROM friend_league_message_photos ph
    JOIN friend_league_messages m ON m.id = ph.message_id
    WHERE m.sender_user_id = ${user}
    ON CONFLICT (object_key) DO UPDATE
      SET account_deletion_id = EXCLUDED.account_deletion_id,
          user_id = NULL,
          next_attempt_at = LEAST(community_photo_cleanups.next_attempt_at, EXCLUDED.next_attempt_at),
          updated_at = EXCLUDED.updated_at`;

  // What the room and the league itself say about them (탈퇴한 회원).
  await tx.$executeRaw`
    UPDATE friend_league_messages SET subject_user_id = NULL
    WHERE subject_user_id = ${user}`;
  await tx.$executeRaw`
    UPDATE friend_league_messages SET object_user_id = NULL
    WHERE object_user_id = ${user}`;
  await tx.$executeRaw`
    UPDATE friend_leagues SET created_by_user_id = NULL
    WHERE created_by_user_id = ${user}`;
  return events;
}
