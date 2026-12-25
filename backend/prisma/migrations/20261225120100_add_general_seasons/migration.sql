-- General-mode seasons (2026-12-25, docs/general-season-contract.md).
--
-- ADDITIVE ONLY. This migration:
--   * creates general_seasons, general_season_entries, general_season_choices
--     and general_season_boundary_prices, empty,
--   * adds general_account_resets.source / general_season_id /
--     idempotency_key / cleared_json (metadata-only: nullable, or NOT NULL
--     with a constant default) and lets the ad-only columns be NULL for the
--     new sources; every existing row stays an `ad_reward` reset, unchanged,
--   * replaces general_account_resets_amounts_check with one that keeps the
--     old rules for ad resets and adds the season resets' own.
--
-- It creates NO season and starts nothing: a season exists only after an
-- operator prepares and approves one (scripts/general-season.ts). It never
-- writes a wallet, ledger, position, reset or snapshot row.
--
-- Re-runnable: `prisma migrate deploy` runs each statement in its own
-- transaction, so a failure part-way leaves the earlier statements committed.
-- Every statement is guarded; after inspecting, `prisma migrate resolve
-- --rolled-back 20261225120100_add_general_seasons` and deploying again
-- completes it.

-- A lock wait on general_account_resets or trading_accounts fails fast
-- instead of queueing traffic behind this migration.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "general_account_resets"
  ADD COLUMN IF NOT EXISTS "source" "GeneralAccountResetSource" NOT NULL DEFAULT 'ad_reward',
  ADD COLUMN IF NOT EXISTS "general_season_id" TEXT,
  ADD COLUMN IF NOT EXISTS "idempotency_key" TEXT,
  ADD COLUMN IF NOT EXISTS "cleared_json" JSONB,
  ALTER COLUMN "ad_reward_claim_id" DROP NOT NULL,
  ALTER COLUMN "closing_total_asset_krw" DROP NOT NULL,
  ALTER COLUMN "closing_investment_pnl_krw" DROP NOT NULL;

-- CreateTable
CREATE TABLE IF NOT EXISTS "general_seasons" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "GeneralSeasonStatus" NOT NULL DEFAULT 'draft',
    "start_at" TIMESTAMP(3) NOT NULL,
    "end_at" TIMESTAMP(3) NOT NULL,
    "choice_opens_at" TIMESTAMP(3) NOT NULL,
    "approved_at" TIMESTAMP(3),
    "activated_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "settled_at" TIMESTAMP(3),
    "canceled_at" TIMESTAMP(3),
    "ranking_captured_at" TIMESTAMP(3),
    "ranked_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "general_seasons_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "general_seasons_period_check" CHECK (
      "start_at" < "end_at" AND "choice_opens_at" <= "start_at" AND "ranked_count" >= 0
    ),
    -- No status past draft/canceled without an operator approval: a date alone
    -- can never open a season.
    CONSTRAINT "general_seasons_approval_check" CHECK (
      "status" IN ('draft', 'canceled') OR "approved_at" IS NOT NULL
    ),
    CONSTRAINT "general_seasons_lifecycle_check" CHECK (
      ("status" NOT IN ('active', 'ended', 'settled') OR "activated_at" IS NOT NULL)
      AND ("status" NOT IN ('ended', 'settled') OR "ended_at" IS NOT NULL)
      AND (("status" = 'settled') = ("settled_at" IS NOT NULL))
      AND (("status" = 'canceled') = ("canceled_at" IS NOT NULL))
    ),
    -- Approved seasons never overlap (consecutive ones share the boundary).
    CONSTRAINT "general_seasons_no_overlap" EXCLUDE USING gist (
      tsrange("start_at", "end_at", '[)') WITH &&
    ) WHERE ("status" IN ('scheduled', 'active', 'ended', 'settled'))
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "general_season_entries" (
    "id" TEXT NOT NULL,
    "general_season_id" TEXT NOT NULL,
    "trading_account_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "baseline_krw" DECIMAL(24,8),
    "baseline_at" TIMESTAMP(3) NOT NULL,
    "baseline_reason" "GeneralSeasonBaselineReason" NOT NULL,
    "baseline_reset_id" TEXT,
    "total_asset_krw" DECIMAL(24,8),
    "return_rate" DECIMAL(38,8),
    "valued_at" TIMESTAMP(3),
    "peak_total_krw" DECIMAL(24,8),
    "max_drawdown" DECIMAL(38,8) NOT NULL DEFAULT 0,
    "total_fill_count" INTEGER NOT NULL DEFAULT 0,
    "reached_return_at" TIMESTAMP(3),
    "current_rank" INTEGER,
    "closing_total_krw" DECIMAL(24,8),
    "closing_at" TIMESTAMP(3),
    "final_pnl_krw" DECIMAL(24,8),
    "final_return_rate" DECIMAL(38,8),
    "final_rank" INTEGER,
    "final_tier" TEXT,
    "finalized_at" TIMESTAMP(3),
    "excluded_at" TIMESTAMP(3),
    "excluded_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "general_season_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "general_season_entries_baseline_check" CHECK (
      ("baseline_krw" IS NOT NULL OR "excluded_at" IS NOT NULL)
      AND (("baseline_reason" IN ('transition_reset', 'season_reset')) = ("baseline_reset_id" IS NOT NULL))
    ),
    CONSTRAINT "general_season_entries_closing_check" CHECK (
      ("closing_total_krw" IS NULL) = ("closing_at" IS NULL)
    ),
    -- A result is written once and whole. A rank needs a positive baseline and
    -- a tier; an unranked result has neither rank nor tier.
    CONSTRAINT "general_season_entries_final_check" CHECK (
      ("finalized_at" IS NOT NULL OR ("final_pnl_krw" IS NULL AND "final_return_rate" IS NULL AND "final_rank" IS NULL AND "final_tier" IS NULL))
      AND (("final_rank" IS NULL) = ("final_tier" IS NULL))
      AND ("final_rank" IS NULL OR ("final_rank" >= 1 AND "baseline_krw" > 0 AND "closing_total_krw" IS NOT NULL AND "final_return_rate" IS NOT NULL AND "excluded_at" IS NULL))
      AND ("final_pnl_krw" IS NULL OR "final_pnl_krw" = "closing_total_krw" - "baseline_krw")
    )
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "general_season_choices" (
    "general_season_id" TEXT NOT NULL,
    "trading_account_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "choice" "GeneralSeasonTransitionChoice" NOT NULL,
    "chosen_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "general_season_choices_pkey" PRIMARY KEY ("general_season_id","trading_account_id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "general_season_boundary_prices" (
    "id" TEXT NOT NULL,
    "boundary_at" TIMESTAMP(3) NOT NULL,
    "kind" "GeneralSeasonPriceKind" NOT NULL,
    "ref_id" TEXT NOT NULL,
    "price" DECIMAL(24,8) NOT NULL,
    "policy" TEXT NOT NULL,
    "source_name" TEXT,
    "snapshot_id" TEXT,
    "effective_at" TIMESTAMP(3) NOT NULL,
    "captured_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "general_season_boundary_prices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "general_season_boundary_prices_value_check" CHECK (
      "price" > 0
      AND "policy" IN ('live', 'at_or_before', 'operator')
      AND "effective_at" <= "boundary_at"
    )
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "general_seasons_status_start_at_idx" ON "general_seasons"("status", "start_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "general_season_entries_general_season_id_current_rank_idx" ON "general_season_entries"("general_season_id", "current_rank");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "general_season_entries_general_season_id_final_rank_idx" ON "general_season_entries"("general_season_id", "final_rank");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "general_season_entries_trading_account_id_idx" ON "general_season_entries"("trading_account_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "general_season_entries_user_id_idx" ON "general_season_entries"("user_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "general_season_entries_baseline_reset_id_idx" ON "general_season_entries"("baseline_reset_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "general_season_entries_general_season_id_trading_account_id_key" ON "general_season_entries"("general_season_id", "trading_account_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "general_season_choices_trading_account_id_idx" ON "general_season_choices"("trading_account_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "general_season_choices_user_id_idx" ON "general_season_choices"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "general_season_boundary_prices_boundary_at_kind_ref_id_key" ON "general_season_boundary_prices"("boundary_at", "kind", "ref_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "general_account_resets_general_season_id_idx" ON "general_account_resets"("general_season_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "general_account_resets_trading_account_id_idempotency_key_key" ON "general_account_resets"("trading_account_id", "idempotency_key");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'general_account_resets_general_season_id_fkey') THEN
    ALTER TABLE "general_account_resets" ADD CONSTRAINT "general_account_resets_general_season_id_fkey" FOREIGN KEY ("general_season_id") REFERENCES "general_seasons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'general_season_entries_general_season_id_fkey') THEN
    ALTER TABLE "general_season_entries" ADD CONSTRAINT "general_season_entries_general_season_id_fkey" FOREIGN KEY ("general_season_id") REFERENCES "general_seasons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'general_season_entries_trading_account_id_fkey') THEN
    ALTER TABLE "general_season_entries" ADD CONSTRAINT "general_season_entries_trading_account_id_fkey" FOREIGN KEY ("trading_account_id") REFERENCES "trading_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'general_season_entries_user_id_fkey') THEN
    ALTER TABLE "general_season_entries" ADD CONSTRAINT "general_season_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'general_season_entries_baseline_reset_id_fkey') THEN
    ALTER TABLE "general_season_entries" ADD CONSTRAINT "general_season_entries_baseline_reset_id_fkey" FOREIGN KEY ("baseline_reset_id") REFERENCES "general_account_resets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'general_season_choices_general_season_id_fkey') THEN
    ALTER TABLE "general_season_choices" ADD CONSTRAINT "general_season_choices_general_season_id_fkey" FOREIGN KEY ("general_season_id") REFERENCES "general_seasons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'general_season_choices_trading_account_id_fkey') THEN
    ALTER TABLE "general_season_choices" ADD CONSTRAINT "general_season_choices_trading_account_id_fkey" FOREIGN KEY ("trading_account_id") REFERENCES "trading_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'general_season_choices_user_id_fkey') THEN
    ALTER TABLE "general_season_choices" ADD CONSTRAINT "general_season_choices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

-- At most one active general season. Season-mode seasons are not involved.
CREATE UNIQUE INDEX IF NOT EXISTS "general_seasons_one_active_key" ON "general_seasons"("status") WHERE "status" = 'active';

-- One free reset per account and season, one transition reset per account and
-- season. This index IS the free-reset limit; there is no counter to drift.
CREATE UNIQUE INDEX IF NOT EXISTS "general_account_resets_season_source_key" ON "general_account_resets"("trading_account_id", "general_season_id", "source") WHERE "source" <> 'ad_reward';

-- Which columns each reset source carries. Every existing row is an ad reset
-- with a claim, a valued closing and none of the new columns, so both checks
-- validate at once on a small table.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'general_account_resets_source_shape_check') THEN
    ALTER TABLE "general_account_resets" ADD CONSTRAINT "general_account_resets_source_shape_check" CHECK (
      ("source" = 'ad_reward' AND "ad_reward_claim_id" IS NOT NULL AND "general_season_id" IS NULL
        AND "idempotency_key" IS NULL AND "cleared_json" IS NULL AND "closing_total_asset_krw" IS NOT NULL)
      OR ("source" = 'season_free' AND "ad_reward_claim_id" IS NULL AND "general_season_id" IS NOT NULL
        AND "idempotency_key" IS NOT NULL AND "cleared_json" IS NOT NULL)
      OR ("source" = 'season_transition' AND "ad_reward_claim_id" IS NULL AND "general_season_id" IS NOT NULL
        AND "idempotency_key" IS NULL AND "cleared_json" IS NOT NULL)
    );
  END IF;
END
$$;

-- The old amounts rule still holds for ad resets. A season reset may close an
-- epoch below zero (futures losses) or one that could not be valued (NULL).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'general_account_resets_amounts_v2_check') THEN
    ALTER TABLE "general_account_resets" ADD CONSTRAINT "general_account_resets_amounts_v2_check" CHECK (
      "target_krw_balance" > 0
      AND "lifetime_external_funding_krw" > 0
      AND "closing_external_funding_krw" > 0
      AND (("closing_total_asset_krw" IS NULL) = ("closing_investment_pnl_krw" IS NULL))
      AND ("closing_total_asset_krw" IS NULL
        OR "closing_investment_pnl_krw" = "closing_total_asset_krw" - "closing_external_funding_krw")
      AND ("source" <> 'ad_reward' OR "closing_total_asset_krw" >= 0)
    );
  END IF;
  ALTER TABLE "general_account_resets" DROP CONSTRAINT IF EXISTS "general_account_resets_amounts_check";
END
$$;

-- A finalized result never changes. Deleting is still possible: self-service
-- account deletion removes the member's own rows.
CREATE OR REPLACE FUNCTION "general_season_entry_final_guard"() RETURNS trigger AS $$
BEGIN
  IF OLD."finalized_at" IS NOT NULL THEN
    RAISE EXCEPTION 'general_season_entries: a finalized result cannot be changed (%)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "general_season_entry_final_guard" ON "general_season_entries";
CREATE TRIGGER "general_season_entry_final_guard" BEFORE UPDATE ON "general_season_entries"
  FOR EACH ROW EXECUTE FUNCTION "general_season_entry_final_guard"();

-- A boundary price is evidence shared by every account of that boundary.
CREATE OR REPLACE FUNCTION "general_season_boundary_price_guard"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'general_season_boundary_prices: a pinned price cannot be changed (%)', OLD."id"
    USING ERRCODE = 'check_violation';
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "general_season_boundary_price_guard" ON "general_season_boundary_prices";
CREATE TRIGGER "general_season_boundary_price_guard" BEFORE UPDATE ON "general_season_boundary_prices"
  FOR EACH ROW EXECUTE FUNCTION "general_season_boundary_price_guard"();

RESET lock_timeout;
