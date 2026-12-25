-- General-season participation is confirmed at first entry (2026-12-25 (5),
-- docs/general-season-contract.md §3, §6).
--
-- ADDITIVE ONLY:
--   * one new baseline reason, `carry_over`: the account's total at the
--     instant its owner confirmed 자산 이어가기. Nothing here uses it, so it
--     may share this migration (PostgreSQL only refuses to USE a value in the
--     transaction that added it),
--   * general_seasons.choice_opens_at becomes nullable: seasons no longer
--     have a choice period before the start. Existing values stay.
--
-- general_season_choices and its rows stay as they are; the application no
-- longer reads or writes them. No row is read, written or deleted here.
-- Re-runnable.

ALTER TYPE "GeneralSeasonBaselineReason" ADD VALUE IF NOT EXISTS 'carry_over';

SET lock_timeout = '5s';

ALTER TABLE "general_seasons" ALTER COLUMN "choice_opens_at" DROP NOT NULL;

RESET lock_timeout;
