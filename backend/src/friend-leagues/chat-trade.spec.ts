jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));
import type { TradeResult } from '../completed-trades/trade-result';
import { chatTradeOf } from './chat-trade';

const sale: Extract<TradeResult, { kind: 'spot' }> = {
  kind: 'spot',
  key: 'spot:asset-1',
  assetId: 'asset-1',
  symbol: '005930',
  name: 'Samsung Electronics',
  market: 'KRX',
  assetType: 'domestic_stock',
  currencyCode: 'KRW',
  buyAmount: '1000000.00000000',
  realizedPnl: '24050.00000000',
  returnRate: '2.40500000',
  completedAt: '2027-01-05T05:24:00.000Z',
  lastSellOrderId: 'order-1',
  averageBuyPrice: '84000.00000000',
  averageSellPrice: '86100.00000000',
  displayPriceDecimals: null,
  partial: null,
};
const close: Extract<TradeResult, { kind: 'futures' }> = {
  kind: 'futures',
  key: 'futures:position-1',
  assetId: 'asset-btc',
  symbol: 'BTCUSDT',
  name: 'Bitcoin',
  market: 'BINANCE',
  direction: 'short',
  currencyCode: 'USD',
  entryMargin: '92.00000000',
  realizedPnl: '17.47000000',
  returnRate: '18.98913043',
  positionId: 'position-1',
  leverage: 10,
  marginMode: 'isolated',
  closeKind: 'closed',
  completedAt: '2027-01-05T12:10:00.000Z',
  averageEntryPrice: '92000.00000000',
  averageExitPrice: '93840.00000000',
  displayPriceDecimals: 1,
  closedQuantity: '0.01000000',
  feeAmount: '0.93000000',
  closeCount: 1,
  partial: null,
};

describe('chatTradeOf', () => {
  it('tells the room the asset, what was done and the return only', () => {
    expect(chatTradeOf(sale, 'account-1')).toEqual({
      key: 'order:order-1',
      data: {
        market: 'spot',
        asset: { market: 'KRX', symbol: '005930', name: 'Samsung Electronics' },
        action: '매도',
        returnRate: '2.41',
      },
    });
  });

  it.each([
    [{ ...sale, partial: { percent: '30.00' } }, '일부 매도'],
    [close, '숏 종료'],
    [
      { ...close, direction: 'long', partial: { percent: '50.00' } },
      '롱 일부 종료',
    ],
    [{ ...close, direction: 'long', closeKind: 'liquidated' }, '롱 강제청산'],
    [{ ...close, closeKind: 'season_closed' }, '숏 종료'],
  ] as Array<[TradeResult, string]>)('names it %#', (trade, action) => {
    expect(chatTradeOf(trade, 'account-1')?.data.action).toBe(action);
  });

  it('keeps one key for one trade, whichever screen it came from', () => {
    // The order screen names the SELL, the completed list the asset.
    expect(
      chatTradeOf({ ...sale, key: 'order:order-1' }, 'account-1')?.key,
    ).toBe(chatTradeOf(sale, 'account-1')?.key);
    // Bought and sold again: another trade of the same asset.
    expect(
      chatTradeOf({ ...sale, lastSellOrderId: 'order-2' }, 'account-1')?.key,
    ).toBe('order:order-2');
    expect(chatTradeOf(close, 'account-1')?.key).toBe('futures:position-1');
    // Two sales at one instant: nobody knows which one closed it.
    expect(
      chatTradeOf({ ...sale, lastSellOrderId: null }, 'account-1')?.key,
    ).toBe(`spot:asset-1:account-1:${Date.parse(sale.completedAt)}`);
  });

  it('refuses a trade without a return', () => {
    expect(chatTradeOf({ ...sale, returnRate: null }, 'account-1')).toBeNull();
  });
});
