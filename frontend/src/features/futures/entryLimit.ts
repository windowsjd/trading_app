// Runtime imports carry the .ts extension so `node --test` can load this module.
import Decimal from 'decimal.js';
import { formatUsd } from '../../utils/format.ts';
import type { Direction, FuturesEntryLimit } from './api';
import { futuresAmountExceeds } from './orderSizing.ts';

/**
 * 선물 실배율 상한 (2026-12-30): all open Futures positions together stay
 * within 5 times the account's total assets when a new entry fills. The
 * SERVER values the account, judges the cap and decides whether a limit entry
 * would be canceled when it is reached (GET …/futures/entry-limit, backend
 * docs/futures-api-contract.md); this module only words its answer. Nothing
 * here computes a leverage, and every command is judged again on the server.
 */
export const EFFECTIVE_LEVERAGE_EXCEEDED = 'FUTURES_EFFECTIVE_LEVERAGE_EXCEEDED';
export const EFFECTIVE_LEVERAGE_UNAVAILABLE = 'FUTURES_EFFECTIVE_LEVERAGE_UNAVAILABLE';
/** `terminalReason` of a limit entry the cap canceled at its price. */
export const EFFECTIVE_LEVERAGE_CANCELED = 'effective_leverage_exceeded';

export const isCapRefusal = (code: string | null | undefined) =>
  code === EFFECTIVE_LEVERAGE_EXCEEDED || code === EFFECTIVE_LEVERAGE_UNAVAILABLE;

export const ENTRY_LIMIT_REFRESH_MS = 4000;
export const ENTRY_LIMIT_REACHED =
  '선물 포지션이 총자산의 5배에 도달해 새로 진입할 수 없습니다. 포지션을 줄이거나 종료하면 다시 진입할 수 있습니다.';
export const ENTRY_LIMIT_UNKNOWN = '총자산을 확인할 수 없어 새로 진입할 수 없습니다. 잠시 후 다시 시도해주세요.';
const ENTRY_LIMIT_RULE = '선물 포지션은 총자산의 5배까지 잡을 수 있습니다.';
/** Why an entry the cap stopped did not fill, in the push's words. */
export const ENTRY_OVER_LIMIT_REASON = '선물 포지션이 총자산의 5배를 넘게 되어 체결되지 않았어요.';

export type EntryCancelNotice = 'immediate' | 'possible';
export const ENTRY_CANCEL_NOTICE: Record<EntryCancelNotice, string> = {
  immediate: '지금 상태로는 이 주문이 지정가에 닿는 즉시 취소됩니다. 체결되면 선물 포지션이 총자산의 5배를 넘기 때문입니다.',
  possible: '이 주문은 체결 전에 취소될 수 있습니다. 체결 시점에 선물 포지션이 총자산의 5배를 넘으면 자동으로 취소됩니다.',
};
/** The server's notice, or null for none (or one this app does not know). */
export const entryCancelNotice = (value: unknown): EntryCancelNotice | null =>
  value === 'immediate' || value === 'possible' ? value : null;

const D = Decimal.clone({ precision: 60 });
const AMOUNT = /^\d{1,30}(\.\d{1,8})?$/u;
const isAmount = (value: unknown): value is string => typeof value === 'string' && AMOUNT.test(value);

/**
 * `none`: no cap applies here, or the read failed — the server decides.
 * `unknown`: the server could not value the account, so it takes no entry now.
 */
export type FuturesEntryCap =
  | { state: 'none' | 'checking' | 'unknown' }
  | { state: 'known'; remainingUsd: string };

export function futuresEntryCap(answer: FuturesEntryLimit | undefined, read: { pending: boolean; failed: boolean }): FuturesEntryCap {
  if (read.failed) return { state: 'none' };
  if (!answer) return { state: read.pending ? 'checking' : 'none' };
  if (answer.state === 'unavailable') return { state: 'unknown' };
  return answer.state === 'available' && isAmount(answer.remainingNotionalUsd)
    ? { state: 'known', remainingUsd: answer.remainingNotionalUsd } : { state: 'none' };
}

/**
 * The cap as an order amount. A market entry counts at Mark while its amount
 * is counted at Futures Last, so the two are converted; a limit entry counts
 * at its own price. Null while no figure is known.
 */
export function futuresCapAmount(cap: FuturesEntryCap, market: { price: string | null; mark: string | null } | null): string | null {
  if (cap.state !== 'known') return null;
  const { price, mark } = market ?? {};
  const remaining = new D(cap.remainingUsd);
  return (isAmount(price) && isAmount(mark) && new D(mark).gt(0) ? remaining.mul(price).div(mark) : remaining)
    .toDecimalPlaces(8, Decimal.ROUND_DOWN).toFixed();
}

const cents = (value: string) => new D(value).toDecimalPlaces(2, Decimal.ROUND_DOWN);

/** `선물 포지션은 총자산의 5배까지 …`, naming what still fits. */
function overLimitText(amountLimit: string) {
  const room = cents(amountLimit);
  return room.lte(0) ? ENTRY_LIMIT_REACHED
    : `${ENTRY_LIMIT_RULE} 지금은 ${formatUsd(room.toFixed())} USD까지 진입할 수 있습니다.`;
}

/** Why the cap refuses this entry before it is sent; null when it does not (or is not known to). */
export function futuresCapProblem(cap: FuturesEntryCap, amountLimit: string | null, amount: string): string | null {
  if (cap.state === 'unknown') return ENTRY_LIMIT_UNKNOWN;
  if (amountLimit === null) return null;
  return cents(amountLimit).lte(0) || futuresAmountExceeds(amount, amountLimit) ? overLimitText(amountLimit) : null;
}

/** The server's own refusal in words; null for any other failure. */
export function entryLimitRefusal(code: string | null, failure?: unknown): string | null {
  if (code === EFFECTIVE_LEVERAGE_UNAVAILABLE) return ENTRY_LIMIT_UNKNOWN;
  if (code !== EFFECTIVE_LEVERAGE_EXCEEDED) return null;
  const details = (failure as { response?: { data?: { error?: { details?: { remainingNotionalUsd?: unknown } } } } } | null | undefined)
    ?.response?.data?.error?.details;
  const remaining = details?.remainingNotionalUsd;
  return isAmount(remaining) ? overLimitText(remaining) : `${ENTRY_LIMIT_RULE} 주문 금액을 줄여주세요.`;
}

export type FuturesLimitDraft = { instrumentId: string; direction: Direction; quantity: string; limitPrice: string };

/** The answer's notice, only while it was given for exactly these terms. */
export function draftCancelNotice(answer: FuturesEntryLimit | undefined, draft: FuturesLimitDraft | null): EntryCancelNotice | null {
  const order = answer?.state === 'available' ? answer.order : null;
  if (!draft || !order || order.instrumentId !== draft.instrumentId || order.direction !== draft.direction ||
    !isAmount(order.quantity) || !isAmount(order.limitPrice) ||
    !new D(order.quantity).eq(draft.quantity) || !new D(order.limitPrice).eq(draft.limitPrice)) return null;
  return entryCancelNotice(answer?.cancelNotice);
}
