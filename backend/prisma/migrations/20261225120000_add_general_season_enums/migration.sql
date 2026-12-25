-- Enum-only step of general-mode seasons (2026-12-25,
-- docs/general-season-contract.md).
--
-- Kept SEPARATE from add_general_seasons, following the existing pattern
-- (add_ad_reward_redemption_enums): PostgreSQL refuses to USE a value added by
-- `ALTER TYPE ... ADD VALUE` in the transaction that added it. Additive only:
-- new types and one new Ops job name; no value is removed or renamed, no table
-- is touched, no row is read or written. Re-runnable (guarded).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'GeneralAccountResetSource') THEN
    CREATE TYPE "GeneralAccountResetSource" AS ENUM ('ad_reward', 'season_free', 'season_transition');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'GeneralSeasonStatus') THEN
    CREATE TYPE "GeneralSeasonStatus" AS ENUM ('draft', 'scheduled', 'active', 'ended', 'settled', 'canceled');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'GeneralSeasonBaselineReason') THEN
    CREATE TYPE "GeneralSeasonBaselineReason" AS ENUM ('season_start', 'transition_reset', 'account_opened', 'season_reset');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'GeneralSeasonTransitionChoice') THEN
    CREATE TYPE "GeneralSeasonTransitionChoice" AS ENUM ('carry_over', 'reset');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'GeneralSeasonPriceKind') THEN
    CREATE TYPE "GeneralSeasonPriceKind" AS ENUM ('asset', 'futures_mark', 'usd_krw');
  END IF;
END
$$;

-- Ops lease/run name of the general-season worker.
ALTER TYPE "OpsJobName" ADD VALUE IF NOT EXISTS 'general_season_cycle';
