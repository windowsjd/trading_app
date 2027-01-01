import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tradeText, tradeTitle } from './chat.ts';
import { chatTradeOf, sharedTradeKey } from './sharedTrade.ts';

const spot = (patch: Record<string, unknown> = {}) => ({ kind: 'spot', key: 'spot:asset-1', assetId: 'asset-1', symbol: '005930', name: 'Samsung Electronics',
  market: 'KRX', currencyCode: 'KRW', returnRate: '2.40000000', lastSellOrderId: 'sell-9', ...patch }) as any;
const futures = (patch: Record<string, unknown> = {}) => ({ kind: 'futures', key: 'futures:lifetime-1', symbol: 'BTCUSDT', name: 'Bitcoin', market: 'BINANCE',
  direction: 'long', closeKind: 'closed', currencyCode: 'USD', returnRate: '18.98760000', ...patch }) as any;

test('the server is told which trade it is: the SELL that closed a holding, else the trade’s own key', () => {
  // The asset may have been bought and sold again: its SELL still names this very trade.
  assert.equal(sharedTradeKey(spot()), 'order:sell-9');
  assert.equal(sharedTradeKey(spot({ key: 'order:sell-9', partial: { percent: '30' } })), 'order:sell-9');
  assert.equal(sharedTradeKey(spot({ lastSellOrderId: null })), 'spot:asset-1');
  assert.equal(sharedTradeKey(futures()), 'futures:lifetime-1');
  assert.equal(sharedTradeKey(futures({ key: 'execution:reduce-1', partial: { percent: '50' } })), 'execution:reduce-1');
});

test('보낼 매매 reads as the room will: the app’s own name, what was done, the return alone', () => {
  const title = (trade: any) => tradeTitle(chatTradeOf(trade)!);
  assert.equal(title(spot()), '삼성전자 매도');
  assert.equal(title(spot({ partial: { percent: '30' } })), '삼성전자 일부 매도');
  assert.equal(title(futures()), 'BTCUSDT 롱 종료');
  assert.equal(title(futures({ direction: 'short', partial: { percent: '50' } })), 'BTCUSDT 숏 일부 종료');
  assert.equal(title(futures({ closeKind: 'liquidated' })), 'BTCUSDT 롱 강제청산');
  assert.equal(tradeText(chatTradeOf(spot())!), '삼성전자 매도 +2.4%');
  // Two decimals as the server stores them; no thousands separator.
  assert.equal(chatTradeOf(futures())?.returnRate, '18.99');
  assert.equal(chatTradeOf(futures({ returnRate: '-1204.50000000' }))?.returnRate, '-1204.50');
  assert.deepEqual(Object.keys(chatTradeOf(spot())!).sort(), ['action', 'asset', 'market', 'returnRate'], 'no amount, quantity or price');
});

test('a trade without a return has nothing to show in a room', () => {
  assert.equal(chatTradeOf(spot({ returnRate: null })) === null, true);
});
