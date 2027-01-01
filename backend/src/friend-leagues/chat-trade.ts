import type { TradeResult } from '../completed-trades/trade-result';
import { Prisma } from '../generated/prisma/client';
import type { ChatTrade } from './chat.views';

/**
 * What a room learns about a member's trade, from the server's own reading of
 * the fills (docs/friend-league-contract.md §8): the asset, what was done and
 * the return. null when the trade has no return.
 *
 * The key is what makes a trade the same trade in a room. A closed holding is
 * known by the SELL that closed it: the asset can be bought and sold again.
 */
export function chatTradeOf(
  trade: TradeResult,
  tradingAccountId: string,
): { key: string; data: ChatTrade } | null {
  if (trade.returnRate === null) return null;
  return {
    key:
      trade.kind === 'futures'
        ? trade.key
        : trade.lastSellOrderId
          ? `order:${trade.lastSellOrderId}`
          : `${trade.key}:${tradingAccountId}:${Date.parse(trade.completedAt)}`,
    data: {
      market: trade.kind,
      asset: { market: trade.market, symbol: trade.symbol, name: trade.name },
      action: action(trade),
      returnRate: new Prisma.Decimal(trade.returnRate)
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
        .toFixed(2),
    },
  };
}

function action(trade: TradeResult): string {
  if (trade.kind === 'spot') return trade.partial ? '일부 매도' : '매도';
  const side = trade.direction === 'long' ? '롱' : '숏';
  if (trade.closeKind === 'liquidated') return `${side} 강제청산`;
  return `${side} ${trade.partial ? '일부 종료' : '종료'}`;
}
