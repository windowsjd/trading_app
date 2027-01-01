import { Injectable } from '@nestjs/common';
import { dataRetentionConfig } from '../auth/data-retention.config';
import { COMMUNITY_RETENTION } from '../community/community.policy';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CHAT_RETENTION_DAYS } from './chat.policy';

type Tx = Prisma.TransactionClient;

export type LeagueRetentionResult = {
  messages: number;
  photos: number;
  reports: number;
  invites: number;
  leagues: number;
};

const BATCH = 500;
const MAX_BATCHES = 20;
/** Ended links and invites still explain themselves for this long. */
const ENDED_INVITE_DAYS = 30;

/**
 * Deletes what the league chat keeps only for a while
 * (docs/friend-league-contract.md §14, docs/data-retention.md): messages 60
 * days after they were sent, their photo objects through the durable cleanup
 * queue, settled reports after a year, ended invites and code counters, and a
 * league once everyone who was ever in it has deleted their account. A
 * message under an open report stays until the report is settled; from then on
 * the copy inside the report follows the same 60 days. Small
 * transactions, locked rows are skipped, and the one emergency switch of the
 * other retention jobs stops this one too.
 */
@Injectable()
export class LeagueRetentionService {
  constructor(private readonly prisma: PrismaService) {}

  /** null: retention is switched off. */
  async run(shouldStop: () => boolean): Promise<LeagueRetentionResult | null> {
    if (!dataRetentionConfig().enabled) return null;
    const total: LeagueRetentionResult = {
      messages: 0,
      photos: 0,
      reports: 0,
      invites: 0,
      leagues: 0,
    };
    for (let batch = 0; batch < MAX_BATCHES && !shouldStop(); batch += 1) {
      const deleted = await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
          await tx.$executeRaw`SET LOCAL statement_timeout = '5s'`;
          return deleteLeagueRetentionBatch(tx, BATCH);
        },
        { maxWait: 2_000, timeout: 20_000 },
      );
      for (const key of Object.keys(total) as (keyof LeagueRetentionResult)[])
        total[key] += deleted[key];
      if (deleted.messages < BATCH && deleted.reports < BATCH) break;
    }
    return total;
  }
}

/** One bounded pass; every cutoff is the transaction's own UTC clock. */
export async function deleteLeagueRetentionBatch(
  tx: Tx,
  batch: number,
): Promise<LeagueRetentionResult> {
  const reports = await tx.$executeRaw`
    WITH candidates AS (
      SELECT id FROM friend_league_reports
      WHERE resolved_at IS NOT NULL
        AND created_at < timezone('UTC', transaction_timestamp()) - make_interval(days => ${COMMUNITY_RETENTION.reportDays}::int)
      ORDER BY created_at
      LIMIT ${batch}
      FOR UPDATE SKIP LOCKED
    )
    DELETE FROM friend_league_reports r USING candidates d WHERE r.id = d.id`;

  // The oldest message comes first in the copy: it decides which reports have
  // something to drop.
  await tx.$executeRaw`
    WITH candidates AS (
      SELECT id FROM friend_league_reports
      WHERE resolved_at IS NOT NULL
        AND (evidence #>> '{messages,0,sentAt}')::timestamptz
          < transaction_timestamp() - make_interval(days => ${CHAT_RETENTION_DAYS}::int)
      ORDER BY created_at
      LIMIT ${batch}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE friend_league_reports r
    SET evidence = jsonb_set(r.evidence, '{messages}', COALESCE((
      SELECT jsonb_agg(kept.message ORDER BY kept.position)
      FROM jsonb_array_elements(r.evidence -> 'messages')
        WITH ORDINALITY AS kept(message, position)
      WHERE (kept.message ->> 'sentAt')::timestamptz
        >= transaction_timestamp() - make_interval(days => ${CHAT_RETENTION_DAYS}::int)
    ), '[]'::jsonb))
    FROM candidates d WHERE r.id = d.id`;

  const messages = await tx.$queryRaw<{ id: string }[]>`
    SELECT m.id FROM friend_league_messages m
    WHERE m.created_at < timezone('UTC', transaction_timestamp()) - make_interval(days => ${CHAT_RETENTION_DAYS}::int)
      AND NOT EXISTS (
        SELECT 1 FROM friend_league_reports r
        WHERE r.message_id = m.id AND r.resolved_at IS NULL)
    ORDER BY m.created_at
    LIMIT ${batch}
    FOR UPDATE OF m SKIP LOCKED`;
  let photos = 0;
  if (messages.length > 0) {
    const ids = messages.map((message) => message.id);
    // Queued in the same commit that forgets the photo: an object is never
    // left behind, and never removed while a message still shows it.
    photos = await tx.$executeRaw`
      INSERT INTO community_photo_cleanups (object_key, next_attempt_at, updated_at)
      SELECT object_key, timezone('UTC', transaction_timestamp()), timezone('UTC', transaction_timestamp())
      FROM friend_league_message_photos WHERE message_id = ANY(${ids}::text[])
      ON CONFLICT (object_key) DO UPDATE
      SET next_attempt_at = EXCLUDED.next_attempt_at`;
    await tx.$executeRaw`
      DELETE FROM friend_league_message_photos
      WHERE message_id = ANY(${ids}::text[])`;
    await tx.$executeRaw`
      DELETE FROM friend_league_messages WHERE id = ANY(${ids}::text[])`;
  }

  const links = await tx.$executeRaw`
    DELETE FROM friend_league_invite_links
    WHERE expires_at < timezone('UTC', transaction_timestamp()) - make_interval(days => ${ENDED_INVITE_DAYS}::int)`;
  const invites = await tx.$executeRaw`
    DELETE FROM friend_league_invites
    WHERE expires_at < timezone('UTC', transaction_timestamp()) - make_interval(days => ${ENDED_INVITE_DAYS}::int)`;
  await tx.$executeRaw`
    DELETE FROM friend_league_code_attempts
    WHERE window_started_at < timezone('UTC', transaction_timestamp()) - make_interval(days => 1)`;

  // Only an account deletion removes a membership row. What is left of such a
  // league are nameless results and system lines.
  const abandoned = await tx.$queryRaw<{ id: string }[]>`
    SELECT l.id FROM friend_leagues l
    WHERE l.status = 'closed'
      AND NOT EXISTS (
        SELECT 1 FROM friend_league_members m WHERE m.league_id = l.id)
      AND NOT EXISTS (
        SELECT 1 FROM friend_league_reports r WHERE r.league_id = l.id)
      AND NOT EXISTS (
        SELECT 1 FROM friend_league_rounds d
        WHERE d.league_id = l.id AND d.status = 'closing')
    LIMIT ${batch}
    FOR UPDATE OF l SKIP LOCKED`;
  if (abandoned.length > 0) {
    const ids = abandoned.map((league) => league.id);
    await tx.$executeRaw`
      DELETE FROM friend_league_entries WHERE round_id IN (
        SELECT id FROM friend_league_rounds
        WHERE league_id = ANY(${ids}::text[]))`;
    await tx.$executeRaw`
      DELETE FROM friend_league_rounds WHERE league_id = ANY(${ids}::text[])`;
    await tx.$executeRaw`
      DELETE FROM friend_league_messages WHERE league_id = ANY(${ids}::text[])`;
    await tx.$executeRaw`
      DELETE FROM friend_league_chats WHERE league_id = ANY(${ids}::text[])`;
    await tx.$executeRaw`
      DELETE FROM friend_leagues WHERE id = ANY(${ids}::text[])`;
  }
  return {
    messages: messages.length,
    photos,
    reports,
    invites: links + invites,
    leagues: abandoned.length,
  };
}
