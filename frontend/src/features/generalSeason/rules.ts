// Runtime imports carry the .ts extension so `node --test` can load this module.
import { getApiErrorInfo, getErrorMessageFromCode } from '../../services/api/errorMapper.ts';
import { formatKstDateTime } from '../../utils/format.ts';
import type { RankingsResponseDto } from '../ranking/api';
import type {
  GeneralSeasonChoice,
  GeneralSeasonCurrentDto,
  GeneralSeasonNextDto,
  GeneralSeasonResetDto,
  GeneralSeasonStandingDto,
} from './api';

/**
 * 일반모드 시즌, as pure display and refresh rules. The server decides every
 * phase, figure, rank and reset; nothing here computes one.
 */

/** 리그 replaces 커뮤니티 as the third tab only while there is a season to rank. */
export function isGeneralLeagueOpen(current: GeneralSeasonCurrentDto | null | undefined): boolean {
  return current?.state === 'active' || current?.state === 'settling';
}

/**
 * The general home's header action. `reward` (가상자금 추가·광고 초기화) until
 * the first season starts; `reset` (무료 초기화) while a season runs; none
 * between seasons. Until the answer arrives nothing is offered, so the ad
 * entry never flashes in a season; a failed first read keeps the old entry
 * (the server refuses it when closed).
 */
export type GeneralHomeAction = 'reward' | 'reset' | null;
export function generalHomeAction(read: {
  current: GeneralSeasonCurrentDto | null | undefined;
  failed: boolean;
}): GeneralHomeAction {
  if (!read.current) return read.failed ? 'reward' : null;
  if (!read.current.adFundingClosed) return 'reward';
  return read.current.reset ? 'reset' : null;
}

const DAY = 86_400_000;
const NEXT_SEASON_NOTICE_MS = 14 * DAY;
/** The next season's row on Home: from 14 days before it starts, or as soon as no season runs before it. */
export function visibleNextSeason(current: GeneralSeasonCurrentDto | null | undefined, now: number): GeneralSeasonNextDto | null {
  const next = current?.next ?? null;
  if (!next) return null;
  return current?.state === 'upcoming' || Date.parse(next.season.startAt) - now <= NEXT_SEASON_NOTICE_MS ? next : null;
}

/** A season runs and this member has not chosen how to start it: no rank, and no new trade until then. */
export function isSeasonEntryRequired(current: GeneralSeasonCurrentDto | null | undefined): boolean {
  return current?.state === 'active' && current.me?.state === 'entry_required';
}

/** The season's rate is named apart from the account's own 수익률 everywhere. */
export const SEASON_FIGURE_LABELS = { rate: '시즌 수익률', total: '총자산' };

export const CHOICE_LABEL: Record<GeneralSeasonChoice, string> = {
  carry_over: '자산 이어가기',
  reset: '자산 초기화',
};
/** What each choice does to what the account holds. */
export const CHOICE_EFFECT: Record<GeneralSeasonChoice, string> = {
  carry_over: '보유종목과 주문을 그대로 유지해요.',
  reset: '보유종목과 주문을 정리하고 시작해요. 시즌 중 무료 초기화 1회는 따로 남아요.',
};
/** The one line every trading surface shows until the member has entered. */
export const ENTRY_REQUIRED_TEXT = '새 시즌 참여 방법을 선택하면 거래할 수 있어요.';

/** `4월 1일`, with the Korea time only when a season does not start at midnight. */
export function seasonStartText(startAt: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2}) (\d{2}:\d{2})/u.exec(formatKstDateTime(startAt));
  if (!match) return '';
  const day = `${Number(match[1])}월 ${Number(match[2])}일`;
  return match[3] === '00:00' ? day : `${day} ${match[3]}`;
}

/**
 * The active general season's ranking aggregation timestamp in KST:
 * same KST calendar day → `22:40 집계 기준`, earlier/other KST day →
 * `12월 25일 22:40 집계 기준`. Missing or malformed instants return null so
 * the card never invents a fallback time.
 */
export function formatRankingCapturedAt(
  capturedAt: string | null | undefined,
  now: Date | number = Date.now(),
): string | null {
  const formatted = formatKstDateTime(capturedAt);
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/u.exec(formatted);
  if (!match) return null;
  const [, capturedDate, time] = match;
  const nowDate = formatKstDateTime(now instanceof Date ? now : new Date(now)).slice(0, 10);
  if (capturedDate === nowDate) return `${time} 집계 기준`;
  const [, month, day] = capturedDate.split('-');
  return `${Number(month)}월 ${Number(day)}일 ${time} 집계 기준`;
}

const UNRANKED_TEXT: Record<string, string> = {
  ENTRY_REQUIRED: '참여 방법을 선택하면 순위에 포함돼요.',
  BASELINE_NOT_POSITIVE: '시작 자산이 0원 이하라 순위에서 빠졌어요.',
  TRADING_ACCOUNT_NOT_ACTIVE: '계정이 정지되어 순위에서 빠졌어요.',
  EXCLUDED: '시즌 자산을 확인하지 못해 순위에서 빠졌어요.',
  SEASON_SETTLING: '시즌 결과를 집계하고 있어요.',
  BASELINE_PENDING: '시즌 시작 자산을 확인하고 있어요.',
};

/** Why I have no rank now, in one line; null while I have one. */
export function standingNote(me: Pick<GeneralSeasonStandingDto, 'state' | 'reason'> | null | undefined): string | null {
  if (!me || me.state === 'ranked') return null;
  return UNRANKED_TEXT[me.reason ?? ''] ?? '순위를 집계하고 있어요.';
}

/** Why the free reset cannot be used now; null while it can. */
export function resetBlockNote(reset: Pick<GeneralSeasonResetDto, 'available' | 'reason'>): string | null {
  if (reset.available) return null;
  return RESET_BLOCK_TEXT[reset.reason ?? ''] ?? '지금은 초기화할 수 없어요. 잠시 후 다시 확인해주세요.';
}
const RESET_BLOCK_TEXT: Record<string, string> = {
  RESET_ALREADY_USED: '이번 시즌의 무료 초기화를 이미 사용했어요. 다음 시즌에 1회가 새로 생겨요.',
  TRADING_ACCOUNT_NOT_ACTIVE: '정지된 계정은 초기화할 수 없어요.',
  ENTRY_REQUIRED: '시즌 참여 방법을 먼저 선택해주세요. 참여한 뒤에 무료 초기화를 쓸 수 있어요.',
  TRANSITION_PENDING: '지난 시즌 결과를 확인하고 있어요. 끝나면 초기화할 수 있어요.',
  SEASON_NOT_ACTIVE: '진행 중인 시즌이 없어 초기화할 수 없어요.',
};

/**
 * How a reset request ended. `uncertain`: no answer, or only "the server
 * failed" — asked again with the SAME key, which the server replays. Any
 * other coded answer is final and nothing was reset or spent.
 */
export function classifyResetFailure(failure: unknown): 'uncertain' | 'refused' {
  const info = getApiErrorInfo(failure);
  if (!info.hasResponse) return 'uncertain';
  return info.status !== null && info.status >= 500 ? 'uncertain' : 'refused';
}

/** The refusal in words: the server's `details.reason` first, then the code's copy. */
export function resetRefusalText(failure: unknown): string | undefined {
  return refusalText(failure, RESET_BLOCK_TEXT);
}
function refusalText(failure: unknown, reasons: Record<string, string>): string | undefined {
  const reason = refusalReason(failure);
  if (reason && reasons[reason]) return reasons[reason];
  const code = getApiErrorInfo(failure).serverCode;
  return code ? getErrorMessageFromCode(code, { fallbackToGeneric: false }) ?? undefined : undefined;
}
function refusalReason(failure: unknown): string | null {
  const details = (failure as { response?: { data?: { error?: { details?: unknown } } } } | null)
    ?.response?.data?.error?.details;
  const reason = details && typeof details === 'object' ? (details as { reason?: unknown }).reason : null;
  return typeof reason === 'string' ? reason : null;
}

/**
 * How a season entry ended without an answer of success. `uncertain`: it may
 * have been confirmed — the SAME choice is sent again and the server returns
 * the entry it made. `entered`: another device or an earlier try confirmed a
 * choice first. `refused`: nothing changed.
 */
export function classifyEntryFailure(failure: unknown): 'uncertain' | 'entered' | 'refused' {
  if (getApiErrorInfo(failure).serverCode === 'GENERAL_SEASON_ALREADY_ENTERED') return 'entered';
  return classifyResetFailure(failure);
}
const ENTRY_REFUSAL_TEXT: Record<string, string> = {
  SEASON_NOT_ACTIVE: '이 시즌은 끝났거나 다른 시즌으로 바뀌었어요. 자산은 그대로예요.',
  PREVIOUS_SEASON_PENDING: '지난 시즌 마감 자산을 아직 확인하고 있어요. 자산은 그대로이니 잠시 후 다시 시도해주세요.',
  VALUATION_UNAVAILABLE: '지금은 일부 시세나 환율을 확인할 수 없어 시작 자산을 정하지 못했어요. 자산은 그대로이니 잠시 후 다시 시도해주세요.',
  TRADING_ACCOUNT_NOT_ACTIVE: '정지된 계정은 시즌에 참여할 수 없어요.',
};
export function entryRefusalText(failure: unknown): string | undefined {
  return refusalText(failure, ENTRY_REFUSAL_TEXT);
}

const MINUTE = 60_000;
/** Around a boundary the phase changes by the server's clock, not the device's. */
const BOUNDARY_WINDOW_MS = 2 * MINUTE;
const FAST_MS = 15_000;
/** Settlement normally ends within minutes; a delayed one is followed at the ordinary pace. */
const SETTLING_FAST_MS = 30 * MINUTE;
const settlingFast = (season: { endAt: string } | null | undefined, now: number) =>
  !!season && now - Date.parse(season.endAt) <= SETTLING_FAST_MS;

/** Every instant at which the server's answer changes by itself. */
function boundaries(current: GeneralSeasonCurrentDto): number[] {
  const { season, next } = current;
  return [season?.startAt, season?.endAt, next?.season.startAt]
    .map((at) => (at ? Date.parse(at) : NaN))
    .filter(Number.isFinite);
}

/**
 * How long until `/current` is read again while the app is in front. Fast
 * around a boundary and while the server is still preparing something; slow
 * when no season is approved, where nothing can start without an operator.
 */
export function generalSeasonPollMs(current: GeneralSeasonCurrentDto | null | undefined, now: number): number {
  if (!current || current.state === 'inactive') return 10 * MINUTE;
  if (current.state === 'settling') return settlingFast(current.season, now) ? FAST_MS : MINUTE;
  if (current.me?.state === 'preparing') return FAST_MS;
  if (current.previous?.state === 'settling' && settlingFast(current.previous.season, now)) return FAST_MS;
  const base = current.state === 'upcoming' ? 5 * MINUTE : MINUTE;
  let wait = base;
  for (const at of boundaries(current)) {
    const left = at - now;
    if (Math.abs(left) <= BOUNDARY_WINDOW_MS) wait = Math.min(wait, FAST_MS);
    else if (left > 0) wait = Math.min(wait, left - MINUTE);
  }
  return Math.max(FAST_MS, wait);
}

/** Parses a strict ISO instant (with explicit timezone) to epoch ms, or null. */
function parseIsoInstantMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}T/u.test(trimmed) || !/(?:Z|[+-]\d{2}:?\d{2})$/iu.test(trimmed)) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * What a newer answer changed. `assets`: the server reset this account (at the
 * season's entry, or on another device), so every balance, holding and order
 * on screen is from before. `season`: another season or phase, or a season
 * whose settlement finished — which happens while the running season's id and
 * state stay the same — so the leaderboard, eligibility and past results are
 * read again. `ranking`: the published ranking snapshot or standing figures
 * moved within the same active season, so the ranking screen must not stay on
 * an earlier snapshot. A first answer changes nothing: the screens read
 * everything fresh.
 */
export function generalSeasonChange(
  before: GeneralSeasonCurrentDto | null,
  after: GeneralSeasonCurrentDto,
): { assets: boolean; season: boolean; ranking: boolean } {
  if (!before) return { assets: false, season: false, ranking: false };
  const baselineMoved = !!after.me?.baselineAt && after.me.baselineAt !== before.me?.baselineAt;
  const season = before.state !== after.state || before.season?.id !== after.season?.id ||
    before.season?.status !== after.season?.status || baselineMoved ||
    before.latestSettled?.seasonId !== after.latestSettled?.seasonId ||
    before.latestSettled?.settledAt !== after.latestSettled?.settledAt ||
    before.previous?.state !== after.previous?.state;
  const ranking = before.me?.rankingCapturedAt !== after.me?.rankingCapturedAt ||
    before.me?.state !== after.me?.state ||
    before.me?.reason !== after.me?.reason ||
    before.me?.rank !== after.me?.rank ||
    before.me?.tier !== after.me?.tier ||
    before.me?.participantCount !== after.me?.participantCount ||
    before.me?.returnRate !== after.me?.returnRate ||
    before.me?.totalAssetKrw !== after.me?.totalAssetKrw ||
    before.me?.valuedAt !== after.me?.valuedAt;
  return {
    assets: baselineMoved &&
      (after.me?.baselineReason === 'transition_reset' || after.me?.baselineReason === 'season_reset'),
    season,
    ranking,
  };
}

/**
 * Guards `/general-seasons/current` against an out-of-order response from an
 * earlier server snapshot overwriting a newer one of the same account. Never
 * compares across different seasons.
 */
export function pickFresherGeneralSeasonCurrent(
  cached: GeneralSeasonCurrentDto | undefined,
  incoming: GeneralSeasonCurrentDto,
): GeneralSeasonCurrentDto {
  if (!cached) return incoming;
  const sameSeason = !!cached.season?.id && cached.season.id === incoming.season?.id;
  if (!sameSeason) return incoming;
  if (cached.state === 'settling' && incoming.state === 'active') return cached;
  if (cached.state === 'active' && incoming.state === 'active') {
    const cachedBaseMs = parseIsoInstantMs(cached.me?.baselineAt);
    const incomingBaseMs = parseIsoInstantMs(incoming.me?.baselineAt);
    if (cachedBaseMs !== null) {
      if (incomingBaseMs === null || incomingBaseMs < cachedBaseMs) return cached;
      if (incomingBaseMs > cachedBaseMs) return incoming;
    } else if (incomingBaseMs !== null) {
      return incoming;
    }
    const cachedCapMs = parseIsoInstantMs(cached.me?.rankingCapturedAt);
    if (cachedCapMs !== null) {
      if (incoming.me?.rankingCapturedAt === null) return cached;
      const incomingCapMs = parseIsoInstantMs(incoming.me?.rankingCapturedAt);
      if (incomingCapMs !== null && incomingCapMs < cachedCapMs) return cached;
    }
  }
  return incoming;
}

/**
 * Guards an unpinned `/general-seasons/ranking` publication read against an
 * out-of-order response from an earlier snapshot of the same active season.
 */
export function pickFresherGeneralRanking(
  cached: RankingsResponseDto | undefined,
  incoming: RankingsResponseDto,
): RankingsResponseDto {
  if (!cached) return incoming;
  const sameDaily = !!cached.season?.id && cached.season.id === incoming.season?.id &&
    cached.rankType === 'daily' && incoming.rankType === 'daily';
  if (!sameDaily) return incoming;
  if (cached.state === 'available' && incoming.state === 'available') {
    const cachedCapMs = parseIsoInstantMs(cached.capturedAt);
    const incomingCapMs = parseIsoInstantMs(incoming.capturedAt);
    if (cachedCapMs !== null && incomingCapMs !== null && incomingCapMs < cachedCapMs) return cached;
  }
  if (cached.state === 'available' && incoming.state === 'unavailable' && incoming.reason === 'RANKING_UNAVAILABLE') {
    return cached;
  }
  return incoming;
}

export type GeneralRankingSyncAction = 'none' | 'sync_and_refresh' | 'refresh_only';

/**
 * Whether a freshly received `/general-seasons/ranking` publication is ahead
 * of the cached `/general-seasons/current` answer for the same season.
 * - `sync_and_refresh`: immediately reflects the confirmed server standing into
 *   `/current` cache and triggers one authoritative `/current` refresh.
 * - `refresh_only`: refreshes `/current` without guessing non-ranking fields
 *   (e.g. phase transition to settling/final, or my row became unranked).
 * - `none`: `/current` is already on this snapshot or newer (no loop).
 */
export function generalRankingSyncAction(
  current: GeneralSeasonCurrentDto | undefined,
  ranking: RankingsResponseDto,
): GeneralRankingSyncAction {
  if (!current || !ranking.season?.id || current.season?.id !== ranking.season.id) return 'none';
  if (current.state === 'active' && ranking.state === 'unavailable' && ranking.reason === 'SEASON_SETTLING') {
    return 'refresh_only';
  }
  if (current.state === 'settling' && ranking.rankType === 'final') {
    return 'refresh_only';
  }
  if (current.state !== 'active' || ranking.state !== 'available' || ranking.rankType !== 'daily') {
    return 'none';
  }
  const rankingCap = parseIsoInstantMs(ranking.capturedAt);
  const currentCap = parseIsoInstantMs(current.me?.rankingCapturedAt);
  if (rankingCap !== null && currentCap !== null) {
    if (rankingCap < currentCap) return 'none';
    if (rankingCap === currentCap) {
      return ranking.myRanking.state === 'unavailable' && current.me?.state === 'ranked' ? 'refresh_only' : 'none';
    }
    return ranking.myRanking.state === 'available' ? 'sync_and_refresh' : 'refresh_only';
  }
  if (rankingCap !== null && current.me?.rankingCapturedAt === null) {
    return ranking.myRanking.state === 'available' ? 'sync_and_refresh' : 'refresh_only';
  }
  // Older server fallback (without `me.rankingCapturedAt`): compare standing fields directly.
  if (ranking.myRanking.state === 'available') {
    const me = current.me;
    if (!me) return 'none';
    const differs = me.state !== 'ranked' ||
      me.rank !== ranking.myRanking.rank ||
      me.tier !== ranking.myRanking.provisionalTier ||
      me.returnRate !== ranking.myRanking.returnRate ||
      me.totalAssetKrw !== ranking.myRanking.totalAssetKrw ||
      (me.participantCount !== null && me.participantCount !== ranking.pagination.total);
    return differs ? 'sync_and_refresh' : 'none';
  }
  return current.me?.state === 'ranked' ? 'refresh_only' : 'none';
}

/**
 * Applies a strictly newer (or equal-snapshot) server-confirmed ranking row
 * onto the cached `/current` standing for the exact same active season and
 * participant entry. Never recalculates rank, tier, or return rate.
 */
export function mergeGeneralRankingIntoCurrent(
  current: GeneralSeasonCurrentDto,
  ranking: RankingsResponseDto,
): GeneralSeasonCurrentDto {
  if (
    current.state !== 'active' || !current.me || !current.season?.id ||
    current.season.id !== ranking.season?.id || ranking.state !== 'available' ||
    ranking.rankType !== 'daily' || !ranking.capturedAt || ranking.myRanking.state !== 'available'
  ) {
    return current;
  }
  if (!current.me.entryId || current.me.entryId !== ranking.myRanking.seasonParticipantId) {
    return current;
  }
  const rankingCap = parseIsoInstantMs(ranking.capturedAt);
  const currentCap = parseIsoInstantMs(current.me.rankingCapturedAt);
  if (rankingCap !== null && currentCap !== null && rankingCap < currentCap) {
    return current;
  }
  return {
    ...current,
    me: {
      ...current.me,
      state: 'ranked',
      reason: null,
      rank: ranking.myRanking.rank,
      tier: ranking.myRanking.provisionalTier,
      returnRate: ranking.myRanking.returnRate,
      totalAssetKrw: ranking.myRanking.totalAssetKrw,
      participantCount: ranking.pagination.total,
      rankingCapturedAt: ranking.capturedAt,
    },
  };
}

/**
 * Whether a cached `/general-seasons/ranking` publication lags behind the
 * latest `/general-seasons/current` answer for the same active season.
 */
export function isGeneralRankingBehindCurrent(
  ranking: RankingsResponseDto | undefined,
  current: GeneralSeasonCurrentDto | null | undefined,
): boolean {
  if (!current || current.state !== 'active' || !current.season?.id || !ranking) return false;
  if (ranking.season?.id !== current.season.id || ranking.rankType !== 'daily') return false;
  const currentCap = parseIsoInstantMs(current.me?.rankingCapturedAt);
  const rankingCap = ranking.state === 'available' ? parseIsoInstantMs(ranking.capturedAt) : null;
  if (currentCap !== null) {
    if (ranking.state === 'unavailable' && ranking.reason === 'RANKING_UNAVAILABLE') return true;
    return rankingCap !== null && rankingCap < currentCap;
  }
  // Older server fallback (without `me.rankingCapturedAt`).
  if (current.me?.rankingCapturedAt === undefined && current.me?.state === 'ranked') {
    if (ranking.state === 'unavailable' && ranking.reason === 'RANKING_UNAVAILABLE') return true;
    if (ranking.state === 'available') {
      if (ranking.myRanking.state !== 'available') return true;
      return ranking.myRanking.rank !== current.me.rank ||
        ranking.myRanking.provisionalTier !== current.me.tier ||
        ranking.myRanking.returnRate !== current.me.returnRate ||
        (current.me.participantCount !== null && ranking.pagination.total !== current.me.participantCount);
    }
  }
  return false;
}

/** Compact snapshot key for deduplicating focus/sync refetches on the ranking screen. */
export function generalRankingSyncKey(current: GeneralSeasonCurrentDto | null | undefined): string {
  const me = current?.me;
  return [
    current?.season?.id ?? '',
    current?.state ?? '',
    me?.rankingCapturedAt ?? '',
    me?.state ?? '',
    me?.rank ?? '',
    me?.tier ?? '',
    me?.participantCount ?? '',
    me?.returnRate ?? '',
  ].join('|');
}
