-- Friend leagues: leagues, rounds, standings, members-only chat, invites,
-- reports, and member blocks shared with the community (2026-12-31,
-- docs/friend-league-contract.md).
--
-- ADDITIVE ONLY. This migration:
--   * creates thirteen tables, empty. Their only links to existing tables are
--     new foreign keys to users and trading_accounts (ON DELETE RESTRICT),
--   * adds notification_preferences.friend_league (NOT NULL with a constant
--     default: metadata only, every member keeps receiving notifications),
--   * widens community_photo_cleanups_object_key_check so that the existing
--     photo-cleanup queue also accepts league-images/ keys; every key it
--     accepted before stays valid.
--
-- No existing row is read, updated or deleted, and no wallet, order, position,
-- snapshot, reset or season table is altered. The previous server version
-- keeps working on this schema.
--
-- Re-runnable: every statement is guarded, so after inspecting a failure
-- `prisma migrate resolve --rolled-back 20261231120100_add_friend_leagues` and
-- deploying again completes it.

-- A lock wait on users or trading_accounts (the new foreign keys) fails fast
-- instead of queueing traffic behind this migration.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "notification_preferences"
  ADD COLUMN IF NOT EXISTS "friend_league" BOOLEAN NOT NULL DEFAULT true;

-- The photo-cleanup queue serves both prefixes. The wider rule is added before
-- the narrower one goes, inside one statement each, so the table is never
-- without a check.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'community_photo_cleanups_photo_key_check') THEN
    ALTER TABLE "community_photo_cleanups" ADD CONSTRAINT "community_photo_cleanups_photo_key_check"
      CHECK ("object_key" ~ '^(community|league)-images/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$');
  END IF;
  ALTER TABLE "community_photo_cleanups" DROP CONSTRAINT IF EXISTS "community_photo_cleanups_object_key_check";
END
$$;

-- A league. Owned by an active member until its last member leaves.
-- CreateTable
CREATE TABLE IF NOT EXISTS "friend_leagues" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(20) NOT NULL,
    "status" "FriendLeagueStatus" NOT NULL DEFAULT 'active',
    "owner_user_id" TEXT,
    "created_by_user_id" TEXT,
    "create_request_id" VARCHAR(100) NOT NULL,
    "current_round_no" INTEGER NOT NULL,
    "idle_round_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "paused_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),

    CONSTRAINT "friend_leagues_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "friend_leagues_name_check"
      CHECK ("name" = btrim("name", E' \t\n\r') AND char_length("name") BETWEEN 1 AND 20),
    CONSTRAINT "friend_leagues_state_check" CHECK (
      ("status" = 'closed') = ("owner_user_id" IS NULL)
      AND ("status" = 'closed') = ("closed_at" IS NOT NULL)
      AND ("status" = 'paused') = ("paused_at" IS NOT NULL)
    ),
    CONSTRAINT "friend_leagues_rounds_check"
      CHECK ("current_round_no" >= 1 AND "idle_round_count" >= 0),
    CONSTRAINT "friend_leagues_create_request_id_check"
      CHECK ("create_request_id" ~ '^[A-Za-z0-9_-]{8,100}$')
);

-- One member of one league across all rounds: account, chat position, alerts.
-- CreateTable
CREATE TABLE IF NOT EXISTS "friend_league_members" (
    "id" TEXT NOT NULL,
    "league_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "trading_account_id" TEXT NOT NULL,
    "status" "FriendLeagueMemberStatus" NOT NULL DEFAULT 'active',
    "joined_at" TIMESTAMP(3) NOT NULL,
    "left_at" TIMESTAMP(3),
    "visible_after_seq" INTEGER NOT NULL DEFAULT 0,
    "last_read_seq" INTEGER NOT NULL DEFAULT 0,
    "notify_messages" BOOLEAN,
    "notify_rank" BOOLEAN NOT NULL DEFAULT true,
    "message_push_at" TIMESTAMP(3),
    "message_push_seq" INTEGER NOT NULL DEFAULT 0,
    "rank_push_at" TIMESTAMP(3),
    "last_viewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "friend_league_members_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "friend_league_members_left_check"
      CHECK (("status" = 'active') = ("left_at" IS NULL)),
    CONSTRAINT "friend_league_members_seq_check"
      CHECK ("visible_after_seq" >= 0 AND "last_read_seq" >= 0 AND "message_push_seq" >= 0)
);

-- A two-week round, [start_at, end_at).
-- CreateTable
CREATE TABLE IF NOT EXISTS "friend_league_rounds" (
    "id" TEXT NOT NULL,
    "league_id" TEXT NOT NULL,
    "round_no" INTEGER NOT NULL,
    "status" "FriendLeagueRoundStatus" NOT NULL DEFAULT 'running',
    "start_at" TIMESTAMP(3) NOT NULL,
    "end_at" TIMESTAMP(3) NOT NULL,
    "ranking_captured_at" TIMESTAMP(3),
    "daily_recorded_on" DATE,
    "announced_leader_entry_id" TEXT,
    "candidate_leader_entry_id" TEXT,
    "candidate_leader_count" INTEGER NOT NULL DEFAULT 0,
    "finalized_at" TIMESTAMP(3),
    "ranked_count" INTEGER NOT NULL DEFAULT 0,
    "winner_text" VARCHAR(100),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "friend_league_rounds_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "friend_league_rounds_period_check"
      CHECK ("round_no" >= 1 AND "start_at" < "end_at" AND "ranked_count" >= 0 AND "candidate_leader_count" >= 0),
    CONSTRAINT "friend_league_rounds_final_check" CHECK (
      ("status" = 'finalized') = ("finalized_at" IS NOT NULL)
      AND ("winner_text" IS NULL OR "status" = 'finalized')
    )
);

-- One member's performance in one round. base_index is never zero (it could
-- never produce a return) and NULL until the start is valued. user_id is NULL
-- only on a finished round whose member deleted their account.
-- CreateTable
CREATE TABLE IF NOT EXISTS "friend_league_entries" (
    "id" TEXT NOT NULL,
    "round_id" TEXT NOT NULL,
    "user_id" TEXT,
    "trading_account_id" TEXT,
    "account_mode" "TradingAccountMode" NOT NULL,
    "continued" BOOLEAN NOT NULL DEFAULT false,
    "started_at" TIMESTAMP(3) NOT NULL,
    "base_index" DECIMAL(38,18),
    "carry_index" DECIMAL(38,18) NOT NULL DEFAULT 1,
    "last_index" DECIMAL(38,18),
    "epoch_sequence" INTEGER NOT NULL DEFAULT 0,
    "valued_at" TIMESTAMP(3),
    "first_traded_at" TIMESTAMP(3),
    "return_rate" DECIMAL(38,8),
    "current_rank" INTEGER,
    "previous_day_rank" INTEGER,
    "left_at" TIMESTAMP(3),
    "closing_index" DECIMAL(38,18),
    "closing_at" TIMESTAMP(3),
    "final_rank" INTEGER,
    "final_return_rate" DECIMAL(38,8),
    "finalized_at" TIMESTAMP(3),
    "result_seen_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "friend_league_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "friend_league_entries_index_check" CHECK (
      ("base_index" IS NULL OR "base_index" > 0) AND "carry_index" >= 0
      AND ("last_index" IS NULL OR "last_index" >= 0)
      AND ("closing_index" IS NULL OR "closing_index" >= 0) AND "epoch_sequence" >= 0
    ),
    CONSTRAINT "friend_league_entries_owner_check" CHECK (
      ("user_id" IS NULL) = ("trading_account_id" IS NULL)
      AND ("user_id" IS NOT NULL OR "finalized_at" IS NOT NULL)
    ),
    CONSTRAINT "friend_league_entries_rank_check" CHECK (
      ("current_rank" IS NULL OR "current_rank" >= 1)
      AND ("previous_day_rank" IS NULL OR "previous_day_rank" >= 1)
      AND ("final_rank" IS NULL) = ("final_return_rate" IS NULL)
      AND ("final_rank" IS NULL OR ("final_rank" >= 1 AND "finalized_at" IS NOT NULL))
    ),
    CONSTRAINT "friend_league_entries_mode_check"
      CHECK ("account_mode" IN ('general', 'beginner'))
);

-- Standings of one KST day (ranked members only).
-- CreateTable
CREATE TABLE IF NOT EXISTS "friend_league_daily_records" (
    "entry_id" TEXT NOT NULL,
    "record_date" DATE NOT NULL,
    "round_id" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "ranked_count" INTEGER NOT NULL,
    "return_rate" DECIMAL(38,8) NOT NULL,
    "captured_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "friend_league_daily_records_pkey" PRIMARY KEY ("entry_id","record_date"),
    CONSTRAINT "friend_league_daily_records_rank_check"
      CHECK ("rank" >= 1 AND "ranked_count" >= 1)
);

-- Message numbering: last_seq is raised in the inserting transaction.
-- CreateTable
CREATE TABLE IF NOT EXISTS "friend_league_chats" (
    "league_id" TEXT NOT NULL,
    "last_seq" INTEGER NOT NULL DEFAULT 0,
    "last_message_at" TIMESTAMP(3),

    CONSTRAINT "friend_league_chats_pkey" PRIMARY KEY ("league_id"),
    CONSTRAINT "friend_league_chats_last_seq_check"
      CHECK ("last_seq" >= 0)
);

-- One chat message. A deleted message keeps its place but not its content.
-- trade_key/trade_data are written from the server's own reading of a fill.
-- CreateTable
CREATE TABLE IF NOT EXISTS "friend_league_messages" (
    "id" TEXT NOT NULL,
    "league_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" "FriendLeagueMessageKind" NOT NULL,
    "sender_user_id" TEXT,
    "client_request_id" VARCHAR(100),
    "body" VARCHAR(500),
    "system_event" "FriendLeagueSystemEvent",
    "subject_user_id" TEXT,
    "object_user_id" TEXT,
    "system_data" JSONB,
    "trade_key" VARCHAR(120),
    "trade_data" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deletion_kind" "FriendLeagueMessageDeletion",

    CONSTRAINT "friend_league_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "friend_league_messages_seq_check"
      CHECK ("seq" >= 1),
    CONSTRAINT "friend_league_messages_system_check" CHECK (
      ("kind" = 'system') = ("system_event" IS NOT NULL)
      AND ("kind" <> 'system' OR ("sender_user_id" IS NULL AND "client_request_id" IS NULL
        AND "body" IS NULL AND "trade_key" IS NULL AND "deleted_at" IS NULL))
    ),
    CONSTRAINT "friend_league_messages_client_request_id_check"
      CHECK ("client_request_id" IS NULL OR "client_request_id" ~ '^[A-Za-z0-9_-]{8,100}$'),
    CONSTRAINT "friend_league_messages_body_check"
      CHECK ("body" IS NULL OR btrim("body", E' \t\n\r') <> ''),
    CONSTRAINT "friend_league_messages_content_check" CHECK (
      CASE
        WHEN "deleted_at" IS NOT NULL THEN "body" IS NULL AND "trade_key" IS NULL AND "trade_data" IS NULL
        WHEN "kind" = 'text' THEN "body" IS NOT NULL AND "trade_key" IS NULL AND "trade_data" IS NULL
        WHEN "kind" = 'trade' THEN "trade_key" IS NOT NULL AND "trade_data" IS NOT NULL
        ELSE "trade_key" IS NULL AND "trade_data" IS NULL
      END
    ),
    CONSTRAINT "friend_league_messages_deletion_check"
      CHECK (("deleted_at" IS NULL) = ("deletion_kind" IS NULL))
);

-- A photo of a message. The key is the only shape the application writes (a
-- random uuid v4, no member, league or message id).
-- CreateTable
CREATE TABLE IF NOT EXISTS "friend_league_message_photos" (
    "id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "object_key" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "friend_league_message_photos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "friend_league_message_photos_position_check"
      CHECK ("position" BETWEEN 0 AND 3),
    CONSTRAINT "friend_league_message_photos_dimensions_check"
      CHECK ("width" BETWEEN 1 AND 1600 AND "height" BETWEEN 1 AND 1600),
    CONSTRAINT "friend_league_message_photos_byte_size_check"
      CHECK ("byte_size" BETWEEN 1 AND 2097152),
    CONSTRAINT "friend_league_message_photos_object_key_check"
      CHECK ("object_key" ~ '^league-images/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$'),
    CONSTRAINT "friend_league_message_photos_sha256_check"
      CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);

-- A 24-hour invite link and its short code.
-- CreateTable
CREATE TABLE IF NOT EXISTS "friend_league_invite_links" (
    "id" TEXT NOT NULL,
    "league_id" TEXT NOT NULL,
    "created_by_user_id" TEXT NOT NULL,
    "token" VARCHAR(64) NOT NULL,
    "code" CHAR(6) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "friend_league_invite_links_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "friend_league_invite_links_token_check"
      CHECK ("token" ~ '^[A-Za-z0-9_-]{43}$'),
    CONSTRAINT "friend_league_invite_links_code_check"
      CHECK ("code" ~ '^[A-HJKMNP-Z2-9]{6}$'),
    CONSTRAINT "friend_league_invite_links_expiry_check"
      CHECK ("expires_at" > "created_at")
);

-- A direct invite to an app friend, valid 7 days.
-- CreateTable
CREATE TABLE IF NOT EXISTS "friend_league_invites" (
    "id" TEXT NOT NULL,
    "league_id" TEXT NOT NULL,
    "inviter_user_id" TEXT NOT NULL,
    "invitee_user_id" TEXT NOT NULL,
    "status" "FriendLeagueInviteStatus" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "responded_at" TIMESTAMP(3),

    CONSTRAINT "friend_league_invites_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "friend_league_invites_pair_check"
      CHECK ("inviter_user_id" <> "invitee_user_id"),
    CONSTRAINT "friend_league_invites_expiry_check"
      CHECK ("expires_at" > "created_at"),
    CONSTRAINT "friend_league_invites_response_check"
      CHECK (("status" = 'pending') = ("responded_at" IS NULL))
);

-- Wrong invite codes of one member in the current window.
-- CreateTable
CREATE TABLE IF NOT EXISTS "friend_league_code_attempts" (
    "user_id" TEXT NOT NULL,
    "window_started_at" TIMESTAMP(3) NOT NULL,
    "failures" INTEGER NOT NULL,

    CONSTRAINT "friend_league_code_attempts_pkey" PRIMARY KEY ("user_id"),
    CONSTRAINT "friend_league_code_attempts_failures_check"
      CHECK ("failures" >= 1)
);

-- A report from a league chat or member list with what the target showed at
-- that moment.
-- CreateTable
CREATE TABLE IF NOT EXISTS "friend_league_reports" (
    "id" TEXT NOT NULL,
    "league_id" TEXT NOT NULL,
    "reporter_user_id" TEXT,
    "reported_user_id" TEXT,
    "target" "FriendLeagueReportTarget" NOT NULL,
    "message_id" TEXT,
    "reason" "CommunityModerationReason" NOT NULL,
    "note" VARCHAR(200),
    "evidence" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "resolved_by_user_id" TEXT,

    CONSTRAINT "friend_league_reports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "friend_league_reports_note_check"
      CHECK ("note" IS NULL OR btrim("note", E' \t\n\r') <> ''),
    CONSTRAINT "friend_league_reports_resolution_check"
      CHECK (("resolved_at" IS NULL) = ("resolved_by_user_id" IS NULL))
);

-- One member's block of another. `member` (by nickname) and `anonymous` (from
-- an anonymous post) are separate rows and never shown as the same person.
-- CreateTable
CREATE TABLE IF NOT EXISTS "user_blocks" (
    "id" TEXT NOT NULL,
    "blocker_user_id" TEXT NOT NULL,
    "blocked_user_id" TEXT,
    "kind" "UserBlockKind" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_blocks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "user_blocks_pair_check"
      CHECK ("blocker_user_id" <> "blocked_user_id"),
    -- Only an anonymous block outlives the account it was made on.
    CONSTRAINT "user_blocks_blocked_user_check"
      CHECK ("blocked_user_id" IS NOT NULL OR "kind" = 'anonymous')
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_leagues_owner_user_id_idx" ON "friend_leagues"("owner_user_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "friend_leagues_created_by_user_id_create_request_id_key" ON "friend_leagues"("created_by_user_id", "create_request_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_members_league_id_status_joined_at_idx" ON "friend_league_members"("league_id", "status", "joined_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_members_user_id_status_idx" ON "friend_league_members"("user_id", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_members_trading_account_id_idx" ON "friend_league_members"("trading_account_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_members_league_id_user_id_key" ON "friend_league_members"("league_id", "user_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_rounds_status_end_at_idx" ON "friend_league_rounds"("status", "end_at");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_rounds_league_id_round_no_key" ON "friend_league_rounds"("league_id", "round_no");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_entries_user_id_finalized_at_idx" ON "friend_league_entries"("user_id", "finalized_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_entries_trading_account_id_idx" ON "friend_league_entries"("trading_account_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_entries_round_id_user_id_key" ON "friend_league_entries"("round_id", "user_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_daily_records_round_id_record_date_idx" ON "friend_league_daily_records"("round_id", "record_date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_chats_last_message_at_idx" ON "friend_league_chats"("last_message_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_messages_subject_user_id_idx" ON "friend_league_messages"("subject_user_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_messages_object_user_id_idx" ON "friend_league_messages"("object_user_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_messages_created_at_idx" ON "friend_league_messages"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_messages_league_id_seq_key" ON "friend_league_messages"("league_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_messages_sender_user_id_client_request_id_key" ON "friend_league_messages"("sender_user_id", "client_request_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_message_photos_object_key_key" ON "friend_league_message_photos"("object_key");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_message_photos_message_id_position_key" ON "friend_league_message_photos"("message_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_invite_links_token_key" ON "friend_league_invite_links"("token");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_invite_links_code_key" ON "friend_league_invite_links"("code");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_invite_links_league_id_created_by_user_id_exp_idx" ON "friend_league_invite_links"("league_id", "created_by_user_id", "expires_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_invite_links_created_by_user_id_idx" ON "friend_league_invite_links"("created_by_user_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_invite_links_expires_at_idx" ON "friend_league_invite_links"("expires_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_invites_invitee_user_id_status_expires_at_idx" ON "friend_league_invites"("invitee_user_id", "status", "expires_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_invites_inviter_user_id_idx" ON "friend_league_invites"("inviter_user_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_invites_expires_at_idx" ON "friend_league_invites"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_invites_league_id_inviter_user_id_invitee_use_key" ON "friend_league_invites"("league_id", "inviter_user_id", "invitee_user_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_code_attempts_window_started_at_idx" ON "friend_league_code_attempts"("window_started_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_reports_created_at_id_idx" ON "friend_league_reports"("created_at", "id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_reports_message_id_idx" ON "friend_league_reports"("message_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_reports_reporter_user_id_created_at_idx" ON "friend_league_reports"("reporter_user_id", "created_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_reports_reported_user_id_idx" ON "friend_league_reports"("reported_user_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_reports_resolved_by_user_id_idx" ON "friend_league_reports"("resolved_by_user_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "friend_league_reports_league_id_idx" ON "friend_league_reports"("league_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "user_blocks_blocked_user_id_kind_idx" ON "user_blocks"("blocked_user_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "user_blocks_blocker_user_id_blocked_user_id_kind_key" ON "user_blocks"("blocker_user_id", "blocked_user_id", "kind");

-- Migration-only indexes (Prisma cannot express partial ones).

-- At most one round of a league accepts trades.
CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_rounds_running_key"
  ON "friend_league_rounds"("league_id") WHERE "status" = 'running';

-- The same trade appears once in a room (deleting the message frees it).
CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_messages_trade_key"
  ON "friend_league_messages"("league_id", "trade_key") WHERE "trade_key" IS NOT NULL;

-- 사진과 공유한 매매, newest first.
CREATE INDEX IF NOT EXISTS "friend_league_messages_media_idx"
  ON "friend_league_messages"("league_id", "seq" DESC)
  WHERE "kind" IN ('photo', 'trade') AND "deleted_at" IS NULL;

-- One report per member and message, and one open report per member pair.
CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_reports_reporter_message_key"
  ON "friend_league_reports"("reporter_user_id", "message_id")
  WHERE "reporter_user_id" IS NOT NULL AND "message_id" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "friend_league_reports_open_member_key"
  ON "friend_league_reports"("league_id", "reporter_user_id", "reported_user_id")
  WHERE "target" = 'member' AND "resolved_at" IS NULL;

-- Open reports first in the operator list.
CREATE INDEX IF NOT EXISTS "friend_league_reports_open_idx"
  ON "friend_league_reports"("created_at" DESC, "id" DESC) WHERE "resolved_at" IS NULL;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_leagues_owner_user_id_fkey') THEN
    ALTER TABLE "friend_leagues" ADD CONSTRAINT "friend_leagues_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_leagues_created_by_user_id_fkey') THEN
    ALTER TABLE "friend_leagues" ADD CONSTRAINT "friend_leagues_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_members_league_id_fkey') THEN
    ALTER TABLE "friend_league_members" ADD CONSTRAINT "friend_league_members_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "friend_leagues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_members_user_id_fkey') THEN
    ALTER TABLE "friend_league_members" ADD CONSTRAINT "friend_league_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_members_trading_account_id_fkey') THEN
    ALTER TABLE "friend_league_members" ADD CONSTRAINT "friend_league_members_trading_account_id_fkey" FOREIGN KEY ("trading_account_id") REFERENCES "trading_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_rounds_league_id_fkey') THEN
    ALTER TABLE "friend_league_rounds" ADD CONSTRAINT "friend_league_rounds_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "friend_leagues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_entries_round_id_fkey') THEN
    ALTER TABLE "friend_league_entries" ADD CONSTRAINT "friend_league_entries_round_id_fkey" FOREIGN KEY ("round_id") REFERENCES "friend_league_rounds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_entries_user_id_fkey') THEN
    ALTER TABLE "friend_league_entries" ADD CONSTRAINT "friend_league_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_entries_trading_account_id_fkey') THEN
    ALTER TABLE "friend_league_entries" ADD CONSTRAINT "friend_league_entries_trading_account_id_fkey" FOREIGN KEY ("trading_account_id") REFERENCES "trading_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_daily_records_entry_id_fkey') THEN
    ALTER TABLE "friend_league_daily_records" ADD CONSTRAINT "friend_league_daily_records_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "friend_league_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_daily_records_round_id_fkey') THEN
    ALTER TABLE "friend_league_daily_records" ADD CONSTRAINT "friend_league_daily_records_round_id_fkey" FOREIGN KEY ("round_id") REFERENCES "friend_league_rounds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_chats_league_id_fkey') THEN
    ALTER TABLE "friend_league_chats" ADD CONSTRAINT "friend_league_chats_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "friend_leagues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_messages_league_id_fkey') THEN
    ALTER TABLE "friend_league_messages" ADD CONSTRAINT "friend_league_messages_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "friend_leagues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_messages_sender_user_id_fkey') THEN
    ALTER TABLE "friend_league_messages" ADD CONSTRAINT "friend_league_messages_sender_user_id_fkey" FOREIGN KEY ("sender_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_messages_subject_user_id_fkey') THEN
    ALTER TABLE "friend_league_messages" ADD CONSTRAINT "friend_league_messages_subject_user_id_fkey" FOREIGN KEY ("subject_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_messages_object_user_id_fkey') THEN
    ALTER TABLE "friend_league_messages" ADD CONSTRAINT "friend_league_messages_object_user_id_fkey" FOREIGN KEY ("object_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_message_photos_message_id_fkey') THEN
    ALTER TABLE "friend_league_message_photos" ADD CONSTRAINT "friend_league_message_photos_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "friend_league_messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_invite_links_league_id_fkey') THEN
    ALTER TABLE "friend_league_invite_links" ADD CONSTRAINT "friend_league_invite_links_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "friend_leagues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_invite_links_created_by_user_id_fkey') THEN
    ALTER TABLE "friend_league_invite_links" ADD CONSTRAINT "friend_league_invite_links_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_invites_league_id_fkey') THEN
    ALTER TABLE "friend_league_invites" ADD CONSTRAINT "friend_league_invites_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "friend_leagues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_invites_inviter_user_id_fkey') THEN
    ALTER TABLE "friend_league_invites" ADD CONSTRAINT "friend_league_invites_inviter_user_id_fkey" FOREIGN KEY ("inviter_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_invites_invitee_user_id_fkey') THEN
    ALTER TABLE "friend_league_invites" ADD CONSTRAINT "friend_league_invites_invitee_user_id_fkey" FOREIGN KEY ("invitee_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_code_attempts_user_id_fkey') THEN
    ALTER TABLE "friend_league_code_attempts" ADD CONSTRAINT "friend_league_code_attempts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_reports_league_id_fkey') THEN
    ALTER TABLE "friend_league_reports" ADD CONSTRAINT "friend_league_reports_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "friend_leagues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_reports_reporter_user_id_fkey') THEN
    ALTER TABLE "friend_league_reports" ADD CONSTRAINT "friend_league_reports_reporter_user_id_fkey" FOREIGN KEY ("reporter_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_reports_reported_user_id_fkey') THEN
    ALTER TABLE "friend_league_reports" ADD CONSTRAINT "friend_league_reports_reported_user_id_fkey" FOREIGN KEY ("reported_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_reports_message_id_fkey') THEN
    ALTER TABLE "friend_league_reports" ADD CONSTRAINT "friend_league_reports_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "friend_league_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'friend_league_reports_resolved_by_user_id_fkey') THEN
    ALTER TABLE "friend_league_reports" ADD CONSTRAINT "friend_league_reports_resolved_by_user_id_fkey" FOREIGN KEY ("resolved_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_blocks_blocker_user_id_fkey') THEN
    ALTER TABLE "user_blocks" ADD CONSTRAINT "user_blocks_blocker_user_id_fkey" FOREIGN KEY ("blocker_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_blocks_blocked_user_id_fkey') THEN
    ALTER TABLE "user_blocks" ADD CONSTRAINT "user_blocks_blocked_user_id_fkey" FOREIGN KEY ("blocked_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- A finalized result never changes: later trades, prices, resets or a repeated
-- closing run cannot rewrite it. Only what is not the result may still move:
-- when the member saw it, and the link to a member who deleted their account
-- (cleared, never re-pointed).
CREATE OR REPLACE FUNCTION "friend_league_entry_final_guard"() RETURNS trigger AS $$
BEGIN
  IF OLD."finalized_at" IS NOT NULL AND (
    (NEW."id", NEW."round_id", NEW."account_mode", NEW."started_at", NEW."finalized_at")
      IS DISTINCT FROM
    (OLD."id", OLD."round_id", OLD."account_mode", OLD."started_at", OLD."finalized_at")
    OR NEW."return_rate" IS DISTINCT FROM OLD."return_rate"
    OR NEW."final_rank" IS DISTINCT FROM OLD."final_rank"
    OR NEW."final_return_rate" IS DISTINCT FROM OLD."final_return_rate"
    OR (NEW."user_id" IS NOT NULL AND NEW."user_id" IS DISTINCT FROM OLD."user_id")
    OR (NEW."trading_account_id" IS NOT NULL AND NEW."trading_account_id" IS DISTINCT FROM OLD."trading_account_id")
    -- How it was calculated goes only together with its member.
    OR ((NEW."user_id" IS NOT NULL OR OLD."user_id" IS NULL) AND (
      (NEW."carry_index", NEW."epoch_sequence") IS DISTINCT FROM (OLD."carry_index", OLD."epoch_sequence")
      OR NEW."base_index" IS DISTINCT FROM OLD."base_index"
      OR NEW."last_index" IS DISTINCT FROM OLD."last_index"
      OR NEW."closing_index" IS DISTINCT FROM OLD."closing_index"
      OR NEW."closing_at" IS DISTINCT FROM OLD."closing_at"
      OR NEW."first_traded_at" IS DISTINCT FROM OLD."first_traded_at"
    ))
  ) THEN
    RAISE EXCEPTION 'friend_league_entries: a finalized result cannot be changed (%)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "friend_league_entry_final_guard" ON "friend_league_entries";
CREATE TRIGGER "friend_league_entry_final_guard" BEFORE UPDATE ON "friend_league_entries"
  FOR EACH ROW EXECUTE FUNCTION "friend_league_entry_final_guard"();

CREATE OR REPLACE FUNCTION "friend_league_round_final_guard"() RETURNS trigger AS $$
BEGIN
  IF OLD."status" IN ('finalized', 'canceled') THEN
    RAISE EXCEPTION 'friend_league_rounds: a finished round cannot be changed (%)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "friend_league_round_final_guard" ON "friend_league_rounds";
CREATE TRIGGER "friend_league_round_final_guard" BEFORE UPDATE ON "friend_league_rounds"
  FOR EACH ROW EXECUTE FUNCTION "friend_league_round_final_guard"();

RESET lock_timeout;
