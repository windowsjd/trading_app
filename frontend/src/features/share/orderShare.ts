import type { CreateOrderDto } from '../order/api';
import type { CompletedTrade } from '../tradingAccount/api';

/**
 * 공유하기 on an order's success screen (2026-11-06; pure, node --test loads it).
 *
 * Only a SELL that really executed may offer it, with the result the server
 * reads for this very order (backend docs/completed-trades-share-contract.md):
 * the completed trade when it sold everything that was held, otherwise this
 * sale alone (일부 매도, 2027-01-01). Nothing is computed here, so an open
 * limit/LOC registration, a BUY, another account's or an earlier round's trade
 * can never become this order's card.
 */
export type OrderShareTarget = { accountId: string; orderId: string; assetId: string };

export type OrderShareCheck =
  | { state: 'ready'; trade: Extract<CompletedTrade, { kind: 'spot' }> }
  /** The server cannot prove this SELL's result (an old order without its stored PnL). */
  | { state: 'unverified' };
/** The server's key of one order's result. */
export const orderTradeKey = (orderId: string) => `order:${orderId}`;

/** The executed SELL a success shows, or null when it may not offer 공유하기. */
export function getOrderShareTarget(accountId: string, payload: CreateOrderDto | null): OrderShareTarget | null {
  if (!accountId || !payload) return null;
  const { order, execution } = payload;
  if (execution.state !== 'executed' && execution.state !== 'already_executed') return null;
  if ((order.side ?? execution.side) !== 'sell') return null;
  const orderId = order.id ?? order.orderId ?? execution.orderId;
  const assetId = order.assetId ?? order.asset?.id ?? execution.assetId;
  const executed = order.marketExecution?.executedQuantity ?? order.quantity ?? execution.quantity;
  if (!orderId || !assetId || !(Number(executed) > 0)) return null;
  return { accountId, orderId, assetId };
}

/** Decides from the result read for this order: it must name this very SELL. */
export function resolveOrderShare(target: OrderShareTarget, trade: CompletedTrade | null): OrderShareCheck {
  return trade?.kind === 'spot' && trade.assetId === target.assetId && trade.lastSellOrderId === target.orderId
    ? { state: 'ready', trade } : { state: 'unverified' };
}

/** Why 공유하기 is not available (none while it is, or while the check runs). */
export const ORDER_SHARE_NOTE = {
  unverified: '이 매도의 결과를 확인하지 못해 공유할 수 없어요. 거래 내역에서 확인해 주세요.',
  failed: '공유할 수 있는지 확인하지 못했어요. 다시 눌러 주세요.',
} as const;
