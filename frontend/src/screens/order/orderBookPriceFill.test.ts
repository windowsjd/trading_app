import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { TEST_IDS } from '../../constants/testIds.ts';
const require = createRequire(import.meta.url);
const { inlineTradingHarness, act } = require('../../../test/inlineTradingHarness.cjs');

/**
 * The crypto Spot order screen's book (2026-12-24): a tapped level types its
 * exact price into the form's price field — 지정가 for a limit order, 감시가격
 * (or, once focused, 발동 시 지정가격) for a conditional one — and nothing for
 * a market order. A book of another asset, or one the screen calls stale,
 * fills nothing. Folded or off the 주문 tab, the book is not subscribed.
 * Assertions read small strings and booleans only.
 */
const book = (assetId = 'bnb') => ({
  assetId, priceUnit: 'USDT', quantityUnit: 'BNB',
  asks: [{ price: '701.23400000', quantity: '1.5' }, { price: '702.00000000', quantity: '2' }],
  bids: [{ price: '699.87650000', quantity: '3' }, { price: '699.00000000', quantity: '4' }],
  capturedAt: new Date().toISOString(),
});
const row = (h: any, side: 'asks' | 'bids', rank: number) => h.node(`asset-order-book-${side}-${rank}`);
const pressable = (h: any, side: 'asks' | 'bids', rank: number) => typeof row(h, side, rank)?.props.onPress === 'function';
const tap = async (h: any, side: 'asks' | 'bids', rank: number) => act(async () => row(h, side, rank).props.onPress());
const value = (h: any, id: string) => h.node(id)?.props.value;

/** A focused field asks the screen to scroll it into view on the next frame. */
function frames(t: any) {
  const g = globalThis as any;
  const saved = [g.requestAnimationFrame, g.cancelAnimationFrame];
  g.requestAnimationFrame = (callback: () => void) => setTimeout(callback, 0);
  g.cancelAnimationFrame = (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
  t.after(() => { [g.requestAnimationFrame, g.cancelAnimationFrame] = saved; });
}

test('market: the book is shown but fills nothing; 지정가: a level types its exact price, never grouped or rounded', async (t) => {
  const h = inlineTradingHarness();
  h.orderBook = book();
  await h.mount(); t.after(h.close);
  assert.equal(h.node('asset-order-book') !== undefined, true);
  assert.equal(pressable(h, 'asks', 1), false, 'no price field on a market order');
  await h.selectOrderType('limit');
  assert.equal(pressable(h, 'asks', 1), true);
  assert.equal(row(h, 'asks', 1).props.accessibilityHint, '지정가에 이 가격을 입력합니다');
  await tap(h, 'asks', 1);
  assert.equal(value(h, TEST_IDS.order.limitPriceInput), '701.234');
  await tap(h, 'bids', 1);
  assert.equal(value(h, TEST_IDS.order.limitPriceInput), '699.8765');
  // Input help only: nothing is sent until the order is submitted.
  assert.equal(h.requests.length, 0);
});

test('조건주문: a level fills 감시가격 by default, and 발동 시 지정가격 once that field is focused', async (t) => {
  frames(t);
  const h = inlineTradingHarness();
  h.orderBook = book();
  h.conditionalList = { tradingAccountId: 'general',
    capabilities: { enabled: true, canCreate: true, canCancel: true, canUseLimit: true, markets: ['KRX', 'CRYPTO_SPOT'], maxLivePerAccount: 20 },
    conditionalOrders: [], pagination: { limit: 100, offset: 0, total: 0, returned: 0, nextOffset: null } };
  h.method = 'conditional';
  await h.mount(); t.after(h.close);
  assert.equal(row(h, 'asks', 1).props.accessibilityHint, '감시가격에 이 가격을 입력합니다');
  await tap(h, 'asks', 2);
  assert.equal(value(h, 'conditional-trigger-price'), '702');
  await h.press('conditional-execution-limit');
  // Still the trigger until the user moves to the limit price field.
  await tap(h, 'bids', 1);
  assert.equal(value(h, 'conditional-trigger-price'), '699.8765');
  await act(async () => h.node('conditional-limit-price').props.onFocus?.({}));
  assert.equal(row(h, 'asks', 1).props.accessibilityHint, '발동 시 지정가격에 이 가격을 입력합니다');
  await tap(h, 'asks', 1);
  assert.deepEqual([value(h, 'conditional-trigger-price'), value(h, 'conditional-limit-price')], ['699.8765', '701.234']);
  assert.equal(h.requests.length, 0);
});

for (const [name, setup, drawn] of [
  // Never drawn as this asset's levels at all.
  ['another asset’s book', (h: any) => { h.orderBook = book('eth'); }, false],
  // Drawn to read, but no longer a price source.
  ['a stale book', (h: any) => { h.orderBook = book(); h.orderBookStatus = '호가 정보가 지연되고 있습니다.'; }, true],
] as const)
  test(`${name} fills nothing`, async (t) => {
    const h = inlineTradingHarness();
    setup(h);
    await h.mount(); t.after(h.close);
    await h.selectOrderType('limit');
    await h.input(TEST_IDS.order.limitPriceInput, '650');
    assert.equal(row(h, 'asks', 1) !== undefined, drawn);
    assert.equal(pressable(h, 'asks', 1), false);
    assert.equal(value(h, TEST_IDS.order.limitPriceInput), '650');
  });

test('folding the book or leaving 주문 stops its subscription and gives the form the width; the draft stays', async (t) => {
  const h = inlineTradingHarness();
  h.orderBook = book();
  await h.mount(); t.after(h.close);
  await h.selectOrderType('limit');
  await h.input(TEST_IDS.order.limitPriceInput, '650');
  assert.equal(h.bookRequests.at(-1).enabled, true);
  const toggle = () => h.node('asset-order-book-toggle');
  assert.deepEqual([toggle().props.accessibilityLabel, toggle().props.accessibilityState.expanded], ['호가 접기', true]);
  await h.press('asset-order-book-toggle');
  assert.equal(h.bookRequests.at(-1).enabled, false, 'no book subscription while folded');
  assert.equal(h.node('asset-price-column') === undefined, true);
  assert.equal([h.node('asset-order-column').props.style].flat().some((style: any) => style?.flex === 62), false, 'the form takes the whole width');
  assert.deepEqual([toggle().props.accessibilityLabel, toggle().props.accessibilityState.expanded], ['호가 펼치기', false]);
  await h.press('asset-order-book-toggle');
  assert.equal(h.bookRequests.at(-1).enabled, true);
  // Another tab: no book, the toggle waits, and the draft is kept for 주문.
  await h.press('order-tab-holdings');
  assert.equal(h.bookRequests.at(-1).enabled, false);
  assert.equal(toggle().props.disabled, true);
  await h.press('order-tab-order');
  assert.equal(h.bookRequests.at(-1).enabled, true);
  assert.equal(value(h, TEST_IDS.order.limitPriceInput), '650');
});
