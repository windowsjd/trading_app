/**
 * Friend-league payloads (backend/docs/friend-league-contract.md), checked
 * field by field before the app uses them: a payload without the contract's
 * shape is a read error, never guessed. React- and transport-free.
 */
import { toChatCard, type ChatCard } from './chat.ts';
import {
  count, fail, flag, list, oneOf, orNull, record, text, time, toDay as day, toRate as rate, type Json,
} from '../../services/api/responseReaders.ts';

export type LeagueAccountMode = 'general' | 'beginner';
export type LeagueStatus = 'active' | 'paused' | 'closed';

export type LeagueStanding = {
  entryId: string;
  nickname: string;
  profileImageUrl: string | null;
  isMe: boolean;
  accountMode: LeagueAccountMode;
  /** null: no trade in this round yet. */
  rank: number | null;
  /** Percent with two places ("4.40"). */
  returnRate: string | null;
  /** Rank in yesterday's record. */
  previousRank: number | null;
  /** Left during the round; the return stays as it was then. */
  left: boolean;
};
export type LeagueHeadline =
  | { kind: 'not_traded' }
  | { kind: 'leading'; tied: boolean; next: { rank: number; nickname: string; gap: string } | null }
  | { kind: 'chasing'; target: 'leader' | 'above'; rank: number; nickname: string; gap: string };
export type LeaguePoint = { at: string; returnRate: string };
export type LeagueGraph = {
  startAt: string;
  endAt: string;
  untilAt: string;
  series: Array<{ entryId: string; points: LeaguePoint[] }>;
};
export type LeagueRound = {
  roundId: string;
  roundNo: number;
  status: 'running' | 'closing' | 'finalized';
  /** YYYY-MM-DD; `endDate` is the last day it runs on. */
  startDate: string;
  endDate: string;
  daysLeft: number;
  rankedCount: number;
  capturedAt: string | null;
  winnerText: string | null;
};
type LeagueBoard = {
  headline: LeagueHeadline | null;
  standings: LeagueStanding[];
  /** 11 members or more: the compact list, and only the lines around me. */
  large: boolean;
  graph: LeagueGraph | null;
};
export type LeagueListItem = {
  leagueId: string;
  /** The account I compete with there: only its trades can be shared in that chat. */
  tradingAccountId: string;
  name: string;
  status: LeagueStatus;
  isOwner: boolean;
  memberCount: number;
  daysLeft: number | null;
  rank: number | null;
  /** Percent with two places; null before my first trade of the round. */
  returnRate: string | null;
};
export type LeagueUnseenResult = { leagueId: string; leagueName: string; roundId: string; rankedCount: number };
/** An app friend's direct invitation that waits for my answer. */
export type LeagueReceivedInvite = { inviteId: string; leagueName: string; inviterNickname: string };
export type LeagueListDto = {
  leagues: LeagueListItem[];
  maxLeagues: number;
  maxMembers: number;
  invites: LeagueReceivedInvite[];
  unseenResults: LeagueUnseenResult[];
  /** Finished rounds of leagues I am no longer in (left or closed). */
  hasFormerResults: boolean;
};
export type LeagueOverviewDto = LeagueBoard & {
  league: { leagueId: string; name: string; status: LeagueStatus; isOwner: boolean; memberCount: number; maxMembers: number };
  round: LeagueRound | null;
  me: { memberId: string; tradingAccountId: string; canChangeAccount: boolean };
  hasPastRounds: boolean;
  chat: ChatCard;
};
export type LeagueHomeDto = {
  result: LeagueUnseenResult | null;
  league: {
    leagueId: string; name: string; status: LeagueStatus; daysLeft: number | null;
    headline: LeagueHeadline | null;
    /** My line, and that of the member the headline names (empty: nobody to compare with). */
    points: LeaguePoint[];
    rivalPoints: LeaguePoint[];
  } | null;
};
export type LeagueAccountOption = { mode: LeagueAccountMode; tradingAccountId: string | null; seasonEntryRequired: boolean };
export type LeagueAccountsDto = { accounts: LeagueAccountOption[]; seasonRunning: boolean };
export type LeagueRoundItem = LeagueRound & {
  leagueId: string; leagueName: string; myRank: number | null; myReturnRate: string | null; winners: string[];
};
export type LeagueRoundsDto = { rounds: LeagueRoundItem[] };
/** What an invitation (code, link or a direct one) leads to, before joining. */
export type LeagueInvitePreviewDto = {
  league: { leagueId: string; name: string; status: LeagueStatus; memberCount: number };
  daysLeft: number | null;
  inviterNickname: string | null;
  /** Already a member: the invitation opens the league itself. */
  isMember: boolean;
  /** Left this round before: only this account may come back into it. */
  lockedTradingAccountId: string | null;
};
/** My own link and code of a league; one pair, 24 hours. */
export type LeagueInviteLinkDto = { url: string; code: string; expiresInSeconds: number };
/** `removed`: the owner has to allow them first. */
export type LeagueInviteState = 'none' | 'invited' | 'member' | 'removed';
/** An app friend who is not in the league. */
export type LeagueFriend = { userId: string; nickname: string; profileImageUrl: string | null; state: LeagueInviteState };
export type LeagueMember = {
  memberId: string; nickname: string; profileImageUrl: string | null; isMe: boolean; isOwner: boolean; accountMode: LeagueAccountMode;
  /** I blocked them: what 차단 해제 takes back. */
  blockId: string | null;
};
/** Whom the owner removed (told to the owner only); they come back only once allowed. */
export type RemovedLeagueMember = { memberId: string; nickname: string; profileImageUrl: string | null; removedOn: string | null };
export type LeagueMembersDto = { isOwner: boolean; members: LeagueMember[]; removed: RemovedLeagueMember[] };
export type LeagueResultDto = LeagueBoard & {
  league: { leagueId: string; name: string; status: LeagueStatus; isMember: boolean; isOwner: boolean };
  round: LeagueRound;
  /** The winner screen has been shown to me (or I took no part): it opens once per round. */
  resultSeen: boolean;
};

const mode = (value: unknown) => oneOf(value, ['general', 'beginner']);
const status = (value: unknown) => oneOf(value, ['active', 'paused', 'closed']);

function toStanding(value: unknown): LeagueStanding {
  const row = record(value);
  return {
    entryId: text(row.entryId), nickname: text(row.nickname), profileImageUrl: orNull(row.profileImageUrl, text),
    isMe: flag(row.isMe), accountMode: mode(row.accountMode), rank: orNull(row.rank, count),
    returnRate: orNull(row.returnRate, rate), previousRank: orNull(row.previousRank, count), left: flag(row.left),
  };
}

function toHeadline(value: unknown): LeagueHeadline {
  const row = record(value);
  const other = (item: Json) => ({ rank: count(item.rank), nickname: text(item.nickname), gap: rate(item.gap) });
  if (row.kind === 'not_traded') return { kind: 'not_traded' };
  if (row.kind === 'leading') return { kind: 'leading', tied: flag(row.tied), next: orNull(row.next, (next) => other(record(next))) };
  if (row.kind === 'chasing') return { kind: 'chasing', target: oneOf(row.target, ['leader', 'above']), ...other(row) };
  return fail();
}

const toPoint = (value: unknown): LeaguePoint => {
  const row = record(value);
  return { at: time(row.at), returnRate: rate(row.returnRate) };
};

function toGraph(value: unknown): LeagueGraph {
  const row = record(value);
  return {
    startAt: time(row.startAt), endAt: time(row.endAt), untilAt: time(row.untilAt),
    series: list(row.series, (item) => { const line = record(item); return { entryId: text(line.entryId), points: list(line.points, toPoint) }; }),
  };
}

function toRound(value: unknown): LeagueRound {
  const row = record(value);
  return {
    roundId: text(row.roundId), roundNo: count(row.roundNo), status: oneOf(row.status, ['running', 'closing', 'finalized']),
    startDate: day(row.startDate), endDate: day(row.endDate), daysLeft: count(row.daysLeft), rankedCount: count(row.rankedCount),
    capturedAt: orNull(row.capturedAt, time), winnerText: orNull(row.winnerText, text),
  };
}

const toBoard = (row: Json): LeagueBoard => ({
  headline: orNull(row.headline, toHeadline), standings: list(row.standings, toStanding), large: flag(row.large), graph: orNull(row.graph, toGraph),
});

const toUnseen = (value: unknown): LeagueUnseenResult => {
  const row = record(value);
  return { leagueId: text(row.leagueId), leagueName: text(row.leagueName), roundId: text(row.roundId), rankedCount: count(row.rankedCount) };
};

export function toLeagueList(value: unknown): LeagueListDto {
  const data = record(value);
  return {
    leagues: list(data.leagues, (item) => {
      const row = record(item);
      return {
        leagueId: text(row.leagueId), tradingAccountId: text(row.tradingAccountId), name: text(row.name), status: status(row.status), isOwner: flag(row.isOwner),
        memberCount: count(row.memberCount), daysLeft: orNull(row.daysLeft, count), rank: orNull(row.rank, count), returnRate: orNull(row.returnRate, rate),
      };
    }),
    maxLeagues: count(data.maxLeagues), maxMembers: count(data.maxMembers),
    invites: list(data.invites, (item) => {
      const row = record(item);
      return { inviteId: text(row.inviteId), leagueName: text(row.leagueName), inviterNickname: text(row.inviterNickname) };
    }),
    unseenResults: list(data.unseenResults, toUnseen),
    hasFormerResults: flag(data.hasFormerResults),
  };
}

export function toLeagueOverview(value: unknown): LeagueOverviewDto {
  const data = record(value), league = record(data.league), me = record(data.me);
  return {
    league: {
      leagueId: text(league.leagueId), name: text(league.name), status: status(league.status), isOwner: flag(league.isOwner),
      memberCount: count(league.memberCount), maxMembers: count(league.maxMembers),
    },
    round: orNull(data.round, toRound), ...toBoard(data),
    me: { memberId: text(me.memberId), tradingAccountId: text(me.tradingAccountId), canChangeAccount: flag(me.canChangeAccount) },
    hasPastRounds: flag(data.hasPastRounds), chat: toChatCard(data.chat),
  };
}

export function toLeagueHome(value: unknown): LeagueHomeDto {
  const data = record(value);
  return {
    result: orNull(data.result, toUnseen),
    league: orNull(data.league, (item) => {
      const row = record(item);
      return {
        leagueId: text(row.leagueId), name: text(row.name), status: status(row.status), daysLeft: orNull(row.daysLeft, count),
        headline: orNull(row.headline, toHeadline), points: list(row.points, toPoint), rivalPoints: list(row.rivalPoints, toPoint),
      };
    }),
  };
}

export function toLeagueAccounts(value: unknown): LeagueAccountsDto {
  const data = record(value);
  return {
    accounts: list(data.accounts, (item) => {
      const row = record(item);
      return { mode: mode(row.mode), tradingAccountId: orNull(row.tradingAccountId, text), seasonEntryRequired: flag(row.seasonEntryRequired) };
    }),
    seasonRunning: flag(data.seasonRunning),
  };
}

export function toLeagueRounds(value: unknown): LeagueRoundsDto {
  const data = record(value);
  return {
    rounds: list(data.rounds, (item) => {
      const row = record(item);
      return {
        ...toRound(row), leagueId: text(row.leagueId), leagueName: text(row.leagueName), myRank: orNull(row.myRank, count),
        myReturnRate: orNull(row.myReturnRate, rate), winners: list(row.winners, text),
      };
    }),
  };
}

export function toLeagueMembers(value: unknown): LeagueMembersDto {
  const data = record(value);
  const person = (row: Json) => ({ memberId: text(row.memberId), nickname: text(row.nickname), profileImageUrl: orNull(row.profileImageUrl, text) });
  return {
    isOwner: flag(data.isOwner),
    members: list(data.members, (item) => {
      const row = record(item);
      return { ...person(row), isMe: flag(row.isMe), isOwner: flag(row.isOwner), accountMode: mode(row.accountMode), blockId: orNull(row.blockId, text) };
    }),
    removed: list(data.removed, (item) => { const row = record(item); return { ...person(row), removedOn: orNull(row.removedOn, day) }; }),
  };
}

export function toLeagueInvitePreview(value: unknown): LeagueInvitePreviewDto {
  const data = record(value), league = record(data.league);
  return {
    league: { leagueId: text(league.leagueId), name: text(league.name), status: status(league.status), memberCount: count(league.memberCount) },
    daysLeft: orNull(data.daysLeft, count), inviterNickname: orNull(data.inviterNickname, text), isMember: flag(data.isMember),
    lockedTradingAccountId: orNull(data.lockedTradingAccountId, text),
  };
}

export function toLeagueInviteLink(value: unknown): LeagueInviteLinkDto {
  const data = record(value);
  return { url: text(data.url), code: text(data.code), expiresInSeconds: count(data.expiresInSeconds) };
}

export const toInviteState = (value: unknown): LeagueInviteState => oneOf(value, ['none', 'invited', 'member', 'removed']);

export function toLeagueFriends(value: unknown): LeagueFriend[] {
  return list(record(value).friends, (item) => {
    const row = record(item);
    return { userId: text(row.userId), nickname: text(row.nickname), profileImageUrl: orNull(row.profileImageUrl, text), state: toInviteState(row.state) };
  });
}

export function toLeagueResult(value: unknown): LeagueResultDto {
  const data = record(value), league = record(data.league);
  return {
    league: { leagueId: text(league.leagueId), name: text(league.name), status: status(league.status), isMember: flag(league.isMember), isOwner: flag(league.isOwner) },
    round: toRound(data.round), ...toBoard(data), resultSeen: flag(data.resultSeen),
  };
}
