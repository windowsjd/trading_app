import type { CompletedTrade } from '../tradingAccount/api';
import { formatFixedPercent } from '../../utils/format.ts';
import type { ChatTrade } from './chat.ts';

/**
 * Which trade the server is asked to read. A closed holding is named by the
 * SELL that closed it: the asset may have been bought and sold again since.
 */
export const sharedTradeKey = (trade: CompletedTrade): string =>
  (trade.kind === 'spot' && trade.lastSellOrderId ? `order:${trade.lastSellOrderId}` : trade.key);

/**
 * A trade as the room will show it (18's 보낼 매매). A preview only: the key is
 * all that is sent, and the server writes these same words from its own
 * reading (backend chat-trade.ts). null: no return, nothing to show there.
 */
export function chatTradeOf(trade: CompletedTrade): ChatTrade | null {
  if (trade.returnRate === null) return null;
  return {
    market: trade.kind, asset: { market: trade.market, symbol: trade.symbol, name: trade.name },
    action: actionOf(trade), returnRate: formatFixedPercent(trade.returnRate).replace(/,/gu, ''),
  };
}

function actionOf(trade: CompletedTrade): string {
  if (trade.kind === 'spot') return trade.partial ? '일부 매도' : '매도';
  const side = trade.direction === 'long' ? '롱' : '숏';
  return `${side} ${trade.closeKind === 'liquidated' ? '강제청산' : trade.partial ? '일부 종료' : '종료'}`;
}
