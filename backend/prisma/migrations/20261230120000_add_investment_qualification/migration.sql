-- Final-ranking eligibility by invested instruments, for both modes
-- (2026-12-30, docs/season-final-ranking-eligibility.md,
-- docs/general-season-contract.md §5).
--
-- ADDITIVE ONLY. This migration:
--   * adds nullable columns without defaults: the new rule on seasons and
--     general_seasons, and on general_season_entries what a baseline carried
--     in plus the confirmed eligibility,
--   * widens three CHECKs so that a season may carry EITHER the old rule
--     (instrument count + turnover) OR the new one (instrument count +
--     investment ratio), and re-creates the guards that freeze a rule once
--     its season has started,
--   * makes a Futures execution of a general account that entered a season
--     with a rule pin its USD/KRW evidence, as season mode already does.
--
-- No existing row is read into, updated or deleted: every existing season
-- keeps the rule, the verdicts and the results it has, and no existing
-- general season gets a rule. The previous server version keeps working on
-- this schema (nothing it writes becomes invalid).
--
-- Re-runnable: every statement is guarded, so after inspecting a failure
-- `prisma migrate resolve --rolled-back
-- 20261230120000_add_investment_qualification` and deploying again completes
-- it. A constraint is replaced inside ONE statement: the wider one is added
-- before the narrower one goes, so the table is never without a check.

-- A lock wait fails fast instead of queueing traffic behind this migration.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "seasons"
  ADD COLUMN IF NOT EXISTS "final_ranking_min_investment_ratio" DECIMAL(10,4);

-- AlterTable
ALTER TABLE "general_seasons"
  ADD COLUMN IF NOT EXISTS "final_ranking_min_instruments" INTEGER,
  ADD COLUMN IF NOT EXISTS "final_ranking_min_investment_ratio" DECIMAL(10,4);

-- AlterTable
ALTER TABLE "general_season_entries"
  ADD COLUMN IF NOT EXISTS "carried_investments_json" JSONB,
  ADD COLUMN IF NOT EXISTS "final_qualified" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "final_recognized_instrument_count" INTEGER;

-- One season-mode season: no rule, the turnover rule, or the investment rule.
-- Every branch is NULL-safe (a CHECK that evaluates to NULL passes).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'seasons_final_ranking_rule_check') THEN
    ALTER TABLE "seasons" ADD CONSTRAINT "seasons_final_ranking_rule_check" CHECK (
      ("final_ranking_min_traded_instruments" IS NULL
        AND "final_ranking_min_turnover_ratio" IS NULL
        AND "final_ranking_min_investment_ratio" IS NULL)
      OR ("final_ranking_min_traded_instruments" IS NOT NULL
        AND "final_ranking_min_traded_instruments" >= 1
        AND (("final_ranking_min_turnover_ratio" IS NOT NULL AND "final_ranking_min_turnover_ratio" > 0
            AND "final_ranking_min_investment_ratio" IS NULL)
          OR ("final_ranking_min_investment_ratio" IS NOT NULL AND "final_ranking_min_investment_ratio" > 0
            AND "final_ranking_min_turnover_ratio" IS NULL)))
    );
  END IF;
  ALTER TABLE "seasons" DROP CONSTRAINT IF EXISTS "seasons_final_ranking_eligibility_check";
END
$$;

-- The rule of a season stays frozen once it has left `upcoming`; the new
-- column is part of the rule.
CREATE OR REPLACE FUNCTION guard_season_final_ranking_eligibility() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> 'upcoming'
     AND (NEW.final_ranking_min_traded_instruments IS DISTINCT FROM OLD.final_ranking_min_traded_instruments
       OR NEW.final_ranking_min_turnover_ratio IS DISTINCT FROM OLD.final_ranking_min_turnover_ratio
       OR NEW.final_ranking_min_investment_ratio IS DISTINCT FROM OLD.final_ranking_min_investment_ratio) THEN
    RAISE EXCEPTION 'season final ranking eligibility is fixed once the season has left upcoming'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  DROP TRIGGER IF EXISTS seasons_final_ranking_eligibility_immutable ON "seasons";
  CREATE TRIGGER seasons_final_ranking_eligibility_immutable
    BEFORE UPDATE OF "final_ranking_min_traded_instruments", "final_ranking_min_turnover_ratio",
      "final_ranking_min_investment_ratio" ON "seasons"
    FOR EACH ROW EXECUTE FUNCTION guard_season_final_ranking_eligibility();
END
$$;

-- A launch season is fixed policy (20261021020000). Existing launch rows keep
-- 5 instruments + 300%; a new one carries 3 instruments × 5%.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'seasons_launch_policy_v2_check') THEN
    ALTER TABLE "seasons" ADD CONSTRAINT "seasons_launch_policy_v2_check" CHECK (
      (launch_kind IS NULL AND NOT launch_armed AND cardinality(launch_test_user_ids) = 0
        AND launch_activated_at IS NULL AND launch_source_snapshot_json IS NULL)
      OR
      (launch_kind IS NOT NULL AND launch_kind IN ('test', 'release') AND name = 'season0'
        AND end_at - start_at = INTERVAL '504 hours'
        AND initial_capital_krw = 10000000
        AND final_ranking_min_traded_instruments IS NOT NULL
        AND ((final_ranking_min_traded_instruments = 5
            AND final_ranking_min_turnover_ratio IS NOT NULL
            AND final_ranking_min_turnover_ratio = 3
            AND final_ranking_min_investment_ratio IS NULL)
          OR (final_ranking_min_traded_instruments = 3
            AND final_ranking_min_turnover_ratio IS NULL
            AND final_ranking_min_investment_ratio IS NOT NULL
            AND final_ranking_min_investment_ratio = 0.05))
        AND ((launch_kind = 'test' AND cardinality(launch_test_user_ids) > 0)
          OR (launch_kind = 'release' AND cardinality(launch_test_user_ids) = 0))
        AND (NOT launch_armed OR (status = 'upcoming' AND launch_activated_at IS NULL)))
    );
  END IF;
  ALTER TABLE "seasons" DROP CONSTRAINT IF EXISTS seasons_launch_policy_check;
END
$$;

-- Same guard as 20261021020000 plus the new column in the frozen set.
CREATE OR REPLACE FUNCTION guard_launch_season_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.launch_armed AND NOT OLD.launch_armed AND clock_timestamp() >= NEW.start_at THEN
    RAISE EXCEPTION 'Cannot arm a launch after its start' USING ERRCODE = '23514';
  END IF;
  IF (OLD.launch_kind IS NOT NULL OR NEW.launch_kind IS NOT NULL) AND
     (OLD.status <> 'upcoming' OR clock_timestamp() >= OLD.start_at
       OR EXISTS (SELECT 1 FROM season_participants WHERE season_id = OLD.id)) THEN
    IF ROW(NEW.launch_kind, NEW.name, NEW.start_at, NEW.end_at,
           NEW.initial_capital_krw, NEW.trade_fee_rate, NEW.fx_fee_rate,
           NEW.launch_test_user_ids, NEW.final_ranking_min_traded_instruments,
           NEW.final_ranking_min_turnover_ratio, NEW.final_ranking_min_investment_ratio,
           NEW.launch_source_snapshot_json)
       IS DISTINCT FROM
       ROW(OLD.launch_kind, OLD.name, OLD.start_at, OLD.end_at,
           OLD.initial_capital_krw, OLD.trade_fee_rate, OLD.fx_fee_rate,
           OLD.launch_test_user_ids, OLD.final_ranking_min_traded_instruments,
           OLD.final_ranking_min_turnover_ratio, OLD.final_ranking_min_investment_ratio,
           OLD.launch_source_snapshot_json)
       OR (OLD.status <> 'upcoming' AND NEW.status = 'upcoming') THEN
      RAISE EXCEPTION 'Launch policy is frozen after its start or first participation' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- The verdict settlement writes: always whether + how many instruments. The
-- turnover belongs to the old rule only and stays NULL under the new one.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'season_participants_final_verdict_check') THEN
    ALTER TABLE "season_participants" ADD CONSTRAINT "season_participants_final_verdict_check" CHECK (
      ("final_qualified" IS NULL AND "final_traded_instrument_count" IS NULL AND "final_recognized_turnover_krw" IS NULL)
      OR ("final_qualified" IS NOT NULL AND "final_traded_instrument_count" IS NOT NULL
        AND "final_traded_instrument_count" >= 0
        AND ("final_recognized_turnover_krw" IS NULL OR "final_recognized_turnover_krw" >= 0))
    );
  END IF;
  ALTER TABLE "season_participants" DROP CONSTRAINT IF EXISTS "season_participants_final_qualification_check";
END
$$;

-- One general season's rule: both values or neither.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'general_seasons_final_ranking_rule_check') THEN
    ALTER TABLE "general_seasons" ADD CONSTRAINT "general_seasons_final_ranking_rule_check" CHECK (
      ("final_ranking_min_instruments" IS NULL AND "final_ranking_min_investment_ratio" IS NULL)
      OR ("final_ranking_min_instruments" IS NOT NULL AND "final_ranking_min_investment_ratio" IS NOT NULL
        AND "final_ranking_min_instruments" >= 1 AND "final_ranking_min_investment_ratio" > 0)
    );
  END IF;
END
$$;

-- Fixed at the start. An approved season starts by its date even while the
-- worker is late, so the clock counts as well as the status.
CREATE OR REPLACE FUNCTION "guard_general_season_final_ranking_rule"() RETURNS trigger AS $$
BEGIN
  IF (OLD."status" NOT IN ('draft', 'scheduled')
      OR (OLD."status" = 'scheduled' AND (clock_timestamp() AT TIME ZONE 'UTC') >= OLD."start_at"))
     AND (NEW."final_ranking_min_instruments" IS DISTINCT FROM OLD."final_ranking_min_instruments"
       OR NEW."final_ranking_min_investment_ratio" IS DISTINCT FROM OLD."final_ranking_min_investment_ratio") THEN
    RAISE EXCEPTION 'general season final ranking eligibility is fixed once the season has started (%)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  DROP TRIGGER IF EXISTS "general_seasons_final_ranking_rule_immutable" ON "general_seasons";
  CREATE TRIGGER "general_seasons_final_ranking_rule_immutable"
    BEFORE UPDATE OF "final_ranking_min_instruments", "final_ranking_min_investment_ratio" ON "general_seasons"
    FOR EACH ROW EXECUTE FUNCTION "guard_general_season_final_ranking_rule"();
END
$$;

-- An entry's verdict is whole, exists only with the finalized result, and
-- `false` never holds a rank or tier.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'general_season_entries_final_verdict_check') THEN
    ALTER TABLE "general_season_entries" ADD CONSTRAINT "general_season_entries_final_verdict_check" CHECK (
      (("final_qualified" IS NULL) = ("final_recognized_instrument_count" IS NULL))
      AND ("final_qualified" IS NULL OR ("finalized_at" IS NOT NULL AND "final_recognized_instrument_count" >= 0))
      AND ("final_qualified" IS NOT FALSE OR ("final_rank" IS NULL AND "final_tier" IS NULL))
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'general_season_entries_carried_check') THEN
    ALTER TABLE "general_season_entries" ADD CONSTRAINT "general_season_entries_carried_check" CHECK (
      "carried_investments_json" IS NULL OR jsonb_typeof("carried_investments_json") = 'object'
    );
  END IF;
END
$$;

-- Futures USD/KRW evidence (20261015200000): the same guard, now for either
-- season-mode rule and for a general account inside a season with a rule that
-- it has entered. Nothing changes for other general and beginner executions,
-- which need no USD/KRW rate to trade.
CREATE OR REPLACE FUNCTION "guard_futures_execution_fx_evidence"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."fx_rate_snapshot_id" IS DISTINCT FROM OLD."fx_rate_snapshot_id" THEN
    RAISE EXCEPTION 'Futures execution FX evidence is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW."fx_rate_snapshot_id" IS NULL THEN
    IF TG_OP = 'INSERT' AND (EXISTS (
      SELECT 1 FROM "season_participants" p JOIN "seasons" s ON s."id" = p."season_id"
      WHERE p."trading_account_id" = NEW."trading_account_id"
        AND (s."final_ranking_min_traded_instruments" IS NOT NULL
          OR s."final_ranking_min_turnover_ratio" IS NOT NULL
          OR s."final_ranking_min_investment_ratio" IS NOT NULL)
    ) OR EXISTS (
      SELECT 1 FROM "general_season_entries" e JOIN "general_seasons" g ON g."id" = e."general_season_id"
      WHERE e."trading_account_id" = NEW."trading_account_id"
        AND g."final_ranking_min_instruments" IS NOT NULL
        AND NEW."executed_at" >= g."start_at" AND NEW."executed_at" < g."end_at"
    )) THEN
      RAISE EXCEPTION 'Futures execution in a season with a final ranking eligibility rule requires USD/KRW evidence' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "fx_rate_snapshots" f
    WHERE f."id" = NEW."fx_rate_snapshot_id"
      AND f."base_currency" = 'USD' AND f."quote_currency" = 'KRW' AND f."rate" > 0
      AND f."effective_at" <= NEW."executed_at" AND f."captured_at" <= NEW."executed_at"
  ) THEN
    RAISE EXCEPTION 'Futures execution USD/KRW evidence must be a positive USD/KRW rate effective and captured at or before the execution' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

-- Push scan of limit entries the effective-leverage cap canceled
-- (docs/push-notifications-contract.md §2.3). Partial: only those rows, so it
-- is empty when it is built and stays tiny.
CREATE INDEX IF NOT EXISTS "futures_limit_orders_leverage_cancel_idx"
  ON "futures_limit_orders"("ended_at", "id")
  WHERE "terminal_reason" = 'effective_leverage_exceeded';

RESET lock_timeout;
