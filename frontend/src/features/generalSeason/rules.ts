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

/** The next season's row on Home: while its choice is open, or when no season runs before it. */
export function visibleNextSeason(current: GeneralSeasonCurrentDto | null | undefined): GeneralSeasonNextDto | null {
  const next = current?.next ?? null;
  return next && (next.choiceOpen || current?.state === 'upcoming') ? next : null;
}

/** The season's rate is named apart from the account's own 수익률 everywhere. */
export const SEASON_FIGURE_LABELS = { rate: '시즌 수익률', total: '총자산' };

export const CHOICE_LABEL: Record<GeneralSeasonChoice, string> = {
  carry_over: '자산 이어가기',
  reset: '자산 초기화',
};

/** `4월 1일`, with the Korea time only when a season does not start at midnight. */
export function seasonStartText(startAt: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2}) (\d{2}:\d{2})/u.exec(formatKstDateTime(startAt));
  if (!match) return '';
  const day = `${Number(match[1])}월 ${Number(match[2])}일`;
  return match[3] === '00:00' ? day : `${day} ${match[3]}`;
}

/** The next season's row: when it starts and what this member's account does then. */
export function nextSeasonLine(next: Pick<GeneralSeasonNextDto, 'season' | 'choiceOpen' | 'choiceOpensAt' | 'choice' | 'chosenAt'>): string {
  const start = `${seasonStartText(next.season.startAt)} 시작`;
  if (!next.choiceOpen) return start;
  return next.chosenAt ? `${start} · ${CHOICE_LABEL[next.choice]}` : `${start} · 선택하지 않으면 자산 이어가기`;
}

const UNRANKED_TEXT: Record<string, string> = {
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
  TRANSITION_PENDING: '시즌 시작을 처리하고 있어요. 끝나면 초기화할 수 있어요.',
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
  const details = (failure as { response?: { data?: { error?: { details?: unknown } } } } | null)
    ?.response?.data?.error?.details;
  const reason = details && typeof details === 'object' ? (details as { reason?: unknown }).reason : null;
  if (typeof reason === 'string' && RESET_BLOCK_TEXT[reason]) return RESET_BLOCK_TEXT[reason];
  const code = getApiErrorInfo(failure).serverCode;
  return code ? getErrorMessageFromCode(code, { fallbackToGeneric: false }) ?? undefined : undefined;
}

const MINUTE = 60_000;
/** Around a boundary the phase changes by the server's clock, not the device's. */
const BOUNDARY_WINDOW_MS = 2 * MINUTE;
const FAST_MS = 15_000;

/** Every instant at which the server's answer changes by itself. */
function boundaries(current: GeneralSeasonCurrentDto): number[] {
  const { season, next } = current;
  return [season?.startAt, season?.endAt, next?.choiceOpensAt, next?.season.startAt]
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
  if (current.state === 'settling' || current.me?.state === 'preparing') return FAST_MS;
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
 * What a newer answer changed. `assets`: the server reset this account (at a
 * season's start, or on another device), so every balance, holding and order
 * on screen is from before. `season`: another season or phase, so the
 * leaderboard and the past results are read again. A first answer changes
 * nothing: the screens are reading everything fresh anyway.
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
      before.season?.status !== after.season?.status || baselineMoved,
  };
}
