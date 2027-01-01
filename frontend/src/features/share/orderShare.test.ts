import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getOrderShareTarget, orderTradeKey, resolveOrderShare } from './orderShare.ts';

const sell = (overrides: { order?: Record<string, unknown>; execution?: Record<string, unknown> } = {}) => ({
  order: { id: 'sell-1', assetId: 'asset-1', side: 'sell', orderType: 'market', status: 'executed', quantity: '10', ...overrides.order },
  execution: { state: 'executed', executedAt: '2026-11-06T01:00:00.000Z', ...overrides.execution },
}) as any;
const trade = (overrides: Record<string, unknown> = {}) => ({
  kind: 'spot', key: 'spot:asset-1', assetId: 'asset-1', symbol: '005930', name: '삼성전자', market: 'KRX',
  assetType: 'domestic_stock', currencyCode: 'KRW', buyAmount: '700700.00000000', realizedPnl: '49300.00000000',
  returnRate: '7.03582132', completedAt: '2026-11-06T01:00:00.000Z', lastSellOrderId: 'sell-1',
  averageBuyPrice: '70000.00000000', averageSellPrice: '75000.00000000', displayPriceDecimals: null, ...overrides,
}) as any;
const target = { accountId: 'account-1', orderId: 'sell-1', assetId: 'asset-1' };

describe('order success 공유하기 (orderShare)', () => {
  it('only an executed SELL with its order, asset and a filled quantity may offer it', () => {
    assert.deepEqual(getOrderShareTarget('account-1', sell()), target);
    // An idempotent replay of the same executed order is the same SELL.
    assert.deepEqual(getOrderShareTarget('account-1', sell({ execution: { state: 'already_executed' } })), target);
    assert.deepEqual(
      getOrderShareTarget('account-1', sell({ order: { id: undefined, orderId: 'sell-1', assetId: undefined, asset: { id: 'asset-1' } } })),
      target,
    );
    assert.deepEqual(
      getOrderShareTarget('account-1', sell({ order: { quantity: '10', marketExecution: { status: 'partial', executedQuantity: '4' } } })),
      target,
      'a partial market fill is still an executed SELL (the check decides)',
    );
    for (const [why, payload] of [
      ['a BUY', sell({ order: { side: 'buy' } })],
      ['an open limit SELL registration', sell({ order: { orderType: 'limit', status: 'submitted' }, execution: { state: 'submitted' } })],
      ['a LOC SELL registration', sell({ order: { orderType: 'limit', limitOnClose: { sessionDate: '2026-11-06' } }, execution: { state: 'submitted' } })],
      ['no order id', sell({ order: { id: undefined } })],
      ['no asset', sell({ order: { assetId: undefined } })],
      ['nothing filled', sell({ order: { marketExecution: { status: 'partial', executedQuantity: '0' } } })],
      ['no result', null],
    ] as const)
      assert.equal(getOrderShareTarget('account-1', payload as any) === null, true, why);
    assert.equal(getOrderShareTarget('', sell()) === null, true, 'no account');
  });

  it('is ready with the result the server read for this very SELL: the completed trade it closed, or the part it sold', () => {
    assert.equal(orderTradeKey('sell-1'), 'order:sell-1');
    const whole = resolveOrderShare(target, trade());
    assert.equal(whole.state === 'ready' && whole.trade.key, 'spot:asset-1');
    // 일부 매도 (2027-01-01): this order's own result, whatever of the holding is left.
    const part = resolveOrderShare(target, trade({ key: 'order:sell-1', partial: { percent: '30.00000000' } }));
    assert.equal(part.state === 'ready' && part.trade.key, 'order:sell-1');
    const unproven = resolveOrderShare(target, trade({ key: 'order:sell-1', partial: { percent: null } }));
    assert.equal(unproven.state, 'ready', 'a part whose share of the holding is unknown still has its result');
  });

  it('is never another trade: no result, another SELL, another asset or a futures lifetime', () => {
    for (const [why, answer] of [
      ['an old order without its stored result', null],
      ['another SELL’s', trade({ lastSellOrderId: 'sell-0' })],
      ['a trade without its SELL', trade({ lastSellOrderId: null })],
      ['a server without the field', trade({ lastSellOrderId: undefined })],
      ['another asset', trade({ assetId: 'asset-2', key: 'spot:asset-2' })],
      ['a futures lifetime', trade({ kind: 'futures', key: 'futures:p' })],
    ] as const)
      assert.equal(resolveOrderShare(target, answer).state, 'unverified', why);
  });
});
