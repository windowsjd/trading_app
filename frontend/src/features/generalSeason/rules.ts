// Runtime imports carry the .ts extension so `node --test` can load this module.
import { getApiErrorInfo, getErrorMessageFromCode } from '../../services/api/errorMapper.ts';
import { formatKstDateTime } from '../../utils/format.ts';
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
/** What each choice does, and what holds for both. */
export const CHOICE_EFFECT: Record<GeneralSeasonChoice, string> = {
  carry_over: '현재 보유한 종목과 자산을 그대로 유지해요.',
  reset: '보유자산과 주문을 정리하고 1,000만 원으로 새롭게 시작해요.',
};
export const ENTRY_COMMON = [
  '어떤 방법을 선택해도 시즌 수익률은 0%에서 시작해요.',
  '시즌 중 무료 초기화 횟수는 차감되지 않아요.',
];
/** The one line every trading surface shows until the member has entered. */
export const ENTRY_REQUIRED_TEXT = '새 시즌 참여 방법을 선택하면 거래할 수 있어요.';

/** `4월 1일`, with the Korea time only when a season does not start at midnight. */
export function seasonStartText(startAt: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2}) (\d{2}:\d{2})/u.exec(formatKstDateTime(startAt));
  if (!match) return '';
  const day = `${Number(match[1])}월 ${Number(match[2])}일`;
  return match[3] === '00:00' ? day : `${day} ${match[3]}`;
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

/**
 * What a newer answer changed. `assets`: the server reset this account (at the
 * season's entry, or on another device), so every balance, holding and order
 * on screen is from before. `season`: another season or phase, or a season
 * whose settlement finished — which happens while the running season's id and
 * state stay the same — so the leaderboard and the past results are read
 * again. A first answer changes nothing: the screens read everything fresh.
 */
export function generalSeasonChange(
  before: GeneralSeasonCurrentDto | null,
  after: GeneralSeasonCurrentDto,
): { assets: boolean; season: boolean } {
  if (!before) return { assets: false, season: false };
  const baselineMoved = !!after.me?.baselineAt && after.me.baselineAt !== before.me?.baselineAt;
  return {
    assets: baselineMoved &&
      (after.me?.baselineReason === 'transition_reset' || after.me?.baselineReason === 'season_reset'),
    season: before.state !== after.state || before.season?.id !== after.season?.id ||
      before.season?.status !== after.season?.status || baselineMoved ||
      before.latestSettled?.seasonId !== after.latestSettled?.seasonId ||
      before.latestSettled?.settledAt !== after.latestSettled?.settledAt ||
      before.previous?.state !== after.previous?.state,
  };
}
