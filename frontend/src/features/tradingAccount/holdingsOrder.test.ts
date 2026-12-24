import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { holdingPurchaseAmount, orderHoldingsByPurchase } from './holdingsOrder.ts';
import type { FxRateDto } from '../wallet/api';

type Row = { assetId: string; averageCost: string; quantity: string; currencyCode: 'KRW' | 'USD' };
const row = (assetId: string, currencyCode: 'KRW' | 'USD', averageCost: string, quantity: string): Row =>
  ({ assetId, currencyCode, averageCost, quantity });
const NOW = Date.parse('2026-12-24T03:00:00.000Z');
const rate = (overrides: Partial<FxRateDto> = {}): FxRateDto => ({
  state: 'available', baseCurrency: 'USD', quoteCurrency: 'KRW', rate: '1400',
  validUntil: '2026-12-24T03:05:00.000Z', ...overrides,
});
const ids = (rows: Row[]) => rows.map((item) => item.assetId);

describe('order screen 보유 tab: other holdings by purchase amount (averageCost × quantity)', () => {
  it('computes the purchase amount exactly and refuses malformed figures', () => {
    assert.equal(holdingPurchaseAmount({ averageCost: '0.1', quantity: '0.3' })?.toFixed(), '0.03');
    assert.equal(holdingPurchaseAmount({ averageCost: '-1', quantity: '2' }), null);
    assert.equal(holdingPurchaseAmount({ averageCost: '1e3', quantity: '2' }), null);
  });

  it('one currency: largest purchase first; ties keep the server order; unknown amounts last', () => {
    const order = orderHoldingsByPurchase([
      row('a', 'KRW', '1000', '1'), row('b', 'KRW', '500', '4'), row('c', 'KRW', 'x', '1'),
      row('d', 'KRW', '1000', '2'), row('e', 'KRW', '2000', '1'),
    ], null, NOW);
    assert.equal(order.kind, 'compared');
    // b (500 × 4), d (1,000 × 2) and e (2,000 × 1) all bought 2,000: server order.
    assert.deepEqual(order.kind === 'compared' ? ids(order.positions) : [], ['b', 'd', 'e', 'a', 'c']);
  });

  it('KRW and USD compare only through a usable USD/KRW rate', () => {
    const rows = [row('krw-small', 'KRW', '100000', '1'), row('usd', 'USD', '100', '1'), row('krw-big', 'KRW', '200000', '1')];
    const order = orderHoldingsByPurchase(rows, rate(), NOW);
    assert.equal(order.kind, 'compared');
    // 100 USD × 1,400 = 140,000 KRW sits between the two KRW holdings.
    assert.deepEqual(order.kind === 'compared' ? ids(order.positions) : [], ['krw-big', 'usd', 'krw-small']);
  });

  for (const [name, fx] of [
    ['no rate', null],
    ['an expired rate', rate({ validUntil: '2026-12-24T02:59:59.000Z' })],
    ['an unavailable rate', rate({ state: 'unavailable' })],
    ['a rate without validity', rate({ validUntil: undefined })],
    ['the reverse pair', rate({ baseCurrency: 'KRW', quoteCurrency: 'USD' })],
  ] as const)
    it(`${name}: no cross-currency order is made up — each currency on its own, KRW first`, () => {
      const order = orderHoldingsByPurchase([
        row('usd-small', 'USD', '10', '1'), row('krw-small', 'KRW', '1000', '1'),
        row('usd-big', 'USD', '500', '1'), row('krw-big', 'KRW', '9000', '1'),
      ], fx, NOW);
      assert.equal(order.kind, 'byCurrency');
      const groups = order.kind === 'byCurrency' ? order.groups : [];
      assert.deepEqual(groups.map((group) => [group.currency, ids(group.positions)]),
        [['KRW', ['krw-big', 'krw-small']], ['USD', ['usd-big', 'usd-small']]]);
    });

  it('a single foreign currency needs no rate', () => {
    const order = orderHoldingsByPurchase([row('a', 'USD', '1', '1'), row('b', 'USD', '3', '1')], null, NOW);
    assert.deepEqual(order.kind === 'compared' ? ids(order.positions) : [], ['b', 'a']);
  });
});
