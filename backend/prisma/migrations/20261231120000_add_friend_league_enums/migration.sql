-- Enum-only step of friend leagues (2026-12-31,
-- docs/friend-league-contract.md).
--
-- Kept SEPARATE from add_friend_leagues, following the existing pattern
-- (add_general_season_enums): PostgreSQL refuses to USE a value added by
-- `ALTER TYPE ... ADD VALUE` in the transaction that added it. Additive only:
-- new types, one new Ops job name and five new push kinds; no value is removed
-- or renamed, no table is touched, no row is read or written. Re-runnable
-- (guarded).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FriendLeagueStatus') THEN
    CREATE TYPE "FriendLeagueStatus" AS ENUM ('active', 'paused', 'closed');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FriendLeagueMemberStatus') THEN
    CREATE TYPE "FriendLeagueMemberStatus" AS ENUM ('active', 'left', 'kicked');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FriendLeagueRoundStatus') THEN
    CREATE TYPE "FriendLeagueRoundStatus" AS ENUM ('running', 'closing', 'finalized', 'canceled');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FriendLeagueMessageKind') THEN
    CREATE TYPE "FriendLeagueMessageKind" AS ENUM ('text', 'photo', 'trade', 'system');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FriendLeagueSystemEvent') THEN
    CREATE TYPE "FriendLeagueSystemEvent" AS ENUM ('joined', 'left', 'removed', 'owner_changed', 'leader_changed', 'round_started', 'round_ended', 'paused');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FriendLeagueMessageDeletion') THEN
    CREATE TYPE "FriendLeagueMessageDeletion" AS ENUM ('author', 'operator');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FriendLeagueInviteStatus') THEN
    CREATE TYPE "FriendLeagueInviteStatus" AS ENUM ('pending', 'accepted', 'declined');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FriendLeagueReportTarget') THEN
    CREATE TYPE "FriendLeagueReportTarget" AS ENUM ('message', 'photo', 'trade', 'member');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'UserBlockKind') THEN
    CREATE TYPE "UserBlockKind" AS ENUM ('member', 'anonymous');
  END IF;
END
$$;

-- Ops lease/run name of the friend-league worker.
ALTER TYPE "OpsJobName" ADD VALUE IF NOT EXISTS 'friend_league_cycle';

-- Friend-league pushes (docs/push-notifications-contract.md).
ALTER TYPE "PushNotificationType" ADD VALUE IF NOT EXISTS 'friend_league_message';
ALTER TYPE "PushNotificationType" ADD VALUE IF NOT EXISTS 'friend_league_rank';
ALTER TYPE "PushNotificationType" ADD VALUE IF NOT EXISTS 'friend_league_invite';
ALTER TYPE "PushNotificationType" ADD VALUE IF NOT EXISTS 'friend_league_result';
ALTER TYPE "PushNotificationType" ADD VALUE IF NOT EXISTS 'friend_league_removed';
