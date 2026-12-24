import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { TEST_IDS } from '../../constants/testIds.ts';
const require = createRequire(import.meta.url);
const { inlineTradingHarness } = require('../../../test/inlineTradingHarness.cjs');

const { act } = require('react-test-renderer');

const qty = TEST_IDS.order.quantityInput;
const limitPrice = TEST_IDS.order.limitPriceInput;
const sell = TEST_IDS.assetDetail.sellButton;
const now = new Date().toISOString();

/** testIDs of the host nodes under one node (small strings, never the tree). */
const idsWithin = (h: any, parentId: string): string[] => {
  const parent = h.node(parentId);
  return parent ? parent.findAll((n: any) => typeof n.type === 'string' && n.props.testID).map((n: any) => n.props.testID) : [];
};
const text = (node: any): string | undefined => node ? [node.props.children].flat().join('') : undefined;
/** All text under a node, nested Text included. */
const deepText = (node: any): string => !node ? '' : node.children.map((child: any) => typeof child === 'string' ? child : deepText(child)).join('');
/** A summary row's value (`<row>-value`) and its label (the row's first text). */
const value = (h: any, row: string) => text(h.node(`${row}-value`));
const label = (h: any, row: string) => text(h.node(row)?.findAll((n: any) => n.type === 'Text')[0]);
const count = (h: any, id: string) => h.renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === id).length;
async function waitFor(h: any, ready: () => boolean) {
  for (let i = 0; i < 20 && !ready(); i += 1) await h.flush();
  assert.equal(ready(), true, 'the screen settles');
}
function stock(h: any, marketStatus = 'open') {
  h.accountId = 'general';
  h.assetId = 'samsung';
  h.assets.samsung.marketStatus = marketStatus;
  h.assets.samsung.tradable = marketStatus === 'open';
}
function holding(assetId: string, quantity: string, overrides: Record<string, unknown> = {}) {
  return {
    assetId, positionId: `general-${assetId}`, symbol: assetId.toUpperCase(), name: assetId, market: 'KRX', assetType: 'domestic_stock',
    currencyCode: 'KRW', quantity, averageCost: '60000', realizedPnl: '0', realizedPnlKrw: '0',
    valuation: { state: 'available', currentPrice: '70000', priceCurrency: 'KRW', assetPriceSnapshotId: 'snap', priceEffectiveAt: now,
      priceCapturedAt: now, priceSource: null, positionValue: '840000', positionValueKrw: '840000', unrealizedPnl: '120000',
      unrealizedPnlKrw: '120000', returnRate: '16.67' },
    ...overrides,
  };
}

describe('stock order screen (2026-12-24: one column, header price, 보유 tab, sticky footer)', () => {
  it('one column: 시세 in the header, 예상 주문 in the form, the total and button in the footer; 내 보유 on 보유 with the other holdings below', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    h.holdings = { general: [holding('samsung', '12'), holding('hynix', '3', { name: 'SK Hynix', symbol: '000660' })] };
    await h.mount(); t.after(h.close);
    // No book and no second column for a stock: the form takes the width.
    assert.equal(count(h, 'asset-price-column'), 0);
    assert.equal(count(h, 'order-quote-toggle'), 0, 'no 시세 fold: the price is the header');
    const form = idsWithin(h, 'asset-order-column');
    assert.deepEqual([qty, 'order-type-select', 'order-available-helper', 'order-indicative-preview'].map((id) => form.includes(id)), [true, true, true, true]);
    // One main button, in the footer only.
    assert.equal(form.includes(TEST_IDS.order.executeSubmit), false);
    assert.equal(idsWithin(h, 'order-footer').includes(TEST_IDS.order.executeSubmit), true);
    assert.equal(count(h, TEST_IDS.order.executeSubmit), 1);
    assert.equal(h.node(`${qty}-unit`).props.children, '주');
    assert.equal(h.node(TEST_IDS.order.executeSubmit).props.label, '매수 주문');
    // The change rate only (no amount or day range exists in the price contract).
    assert.equal(deepText(h.node('order-change-rate')), '전일대비 ▲ +0.33%');
    assert.equal(text(h.node('order-price-label')), '현재가 · KRW');
    // 내 보유 from the account's own holdings read, on 보유.
    assert.equal(count(h, 'order-holding-summary'), 0, 'not on 주문');
    await h.press('order-tab-holdings');
    await waitFor(h, () => h.node('order-holding-quantity-value') !== undefined);
    assert.deepEqual(['order-holding-quantity', 'order-holding-average'].map((id) => value(h, id)), ['12주', '60,000원']);
    assert.equal(text(h.node('order-holding-return')), '+16.67%');
    // The current holding is not listed again below.
    assert.deepEqual([count(h, 'holding-samsung'), count(h, 'holding-hynix'), count(h, 'order-holding-summary')], [0, 1, 1]);
    assert.equal(text(h.node('holdings-count')), '다른 보유 종목 1');
    // Off 주문 the footer goes; the header keeps the price.
    assert.equal(count(h, 'order-footer'), 0);
    assert.equal(count(h, 'order-price'), 1);
  });

  it('예상 주문 follows price, quantity and ratio in the same render', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    await h.mount(); t.after(h.close);
    assert.deepEqual([text(h.node('order-summary-badge')), value(h, 'order-summary-price'), value(h, 'order-summary-quantity')], ['즉시 체결', '시장가', '-']);
    await h.input(qty, '2');
    // 70,000 × 2 with the 0.1% fee: the existing indicative preview, now in the card.
    assert.deepEqual(['order-summary-quantity', 'order-summary-fee', 'order-summary-total', 'order-summary-after'].map((id) => value(h, id)),
      ['2주', '140원', '140,140원', '859,860원']);
    assert.deepEqual([label(h, 'order-summary-total'), label(h, 'order-summary-after')], ['예상 결제금액', '주문 후 사용 가능']);

    await h.selectOrderType('limit');
    assert.deepEqual([text(h.node('order-summary-badge')), value(h, 'order-summary-price'), value(h, 'order-max-quantity')], ['체결 대기', '-', '-']);
    await h.input(limitPrice, '69000');
    await h.input(qty, '3');
    assert.deepEqual(['order-summary-price', 'order-summary-quantity', 'order-summary-fee', 'order-summary-total', 'order-summary-after'].map((id) => value(h, id)),
      ['69,000원', '3주', '207원', '207,207원', '792,793원']);
    // A pending limit reserves; it is never shown as a payment.
    assert.equal(label(h, 'order-summary-total'), '예상 예약금액');
    // 1,000,000 / (69,000 × 1.002) = 14.46…: whole shares for a limit order.
    assert.equal(value(h, 'order-max-quantity'), '14주');
    assert.equal(value(h, 'order-available-amount'), '1,000,000 KRW');
    await h.press('order-ratio-50');
    assert.deepEqual([h.node(qty).props.value, value(h, 'order-summary-quantity'), value(h, 'order-summary-total')], ['7', '7주', '483,483원']);
  });

  it('−/+ step the share quantity by one share and the 예상 주문 follows; − never steps to 0', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    await h.mount(); t.after(h.close);
    assert.equal(h.node(`${qty}-decrease`).props.disabled, true, 'nothing typed yet');
    assert.equal(h.node(`${qty}-increase`).props.accessibilityLabel, '주문 수량 1주 늘리기');
    await h.press(`${qty}-increase`);
    await h.press(`${qty}-increase`);
    assert.deepEqual([h.node(qty).props.value, value(h, 'order-summary-quantity'), value(h, 'order-summary-total')], ['2', '2주', '140,140원']);
    await h.press(`${qty}-decrease`);
    assert.equal(h.node(qty).props.value, '1');
    assert.equal(h.node(`${qty}-decrease`).props.disabled, true, '1주 is the least a step leaves');
    // A typed fraction (KRX market) keeps it: 2.5 + 1 = 3.5.
    await h.input(qty, '2.5');
    await h.press(`${qty}-increase`);
    assert.equal(h.node(qty).props.value, '3.5');
    assert.equal(h.requests.length, 0);
  });

  it('footer figures shrink first, then stack as label · value rows rather than break between digits', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    h.krwBalance = '987654321098';
    await h.mount(); t.after(h.close);
    await h.selectOrderType('limit');
    await h.input(limitPrice, '12720000');
    await h.input(qty, '7654');
    const flat = (id: string) => [h.node(id).props.style].flat(Infinity).filter(Boolean).reduce((all: any, one: any) => ({ ...all, ...one }), {});
    const layout = (id: string, width: number) => act(async () => h.node(id).props.onLayout({ nativeEvent: { layout: { width } } }));
    assert.equal(value(h, 'order-footer-total'), '97,456,238,880원');
    // 320dp at 1x: two columns of 138 (121 after the slack); 9.4em fits at 12.
    await layout('trading-footer-figures', 288);
    assert.equal(flat('trading-footer-figures').flexDirection, 'row');
    await layout('order-footer-total', 138);
    assert.equal(flat('order-footer-total-value').fontSize, 12, 'shrunk to its column');
    // 2x: even 9 would break the figure in its column, so the figures stack.
    h.dimensions = { ...h.dimensions, fontScale: 2 };
    await h.update();
    await layout('trading-footer-figures', 288);
    assert.equal(flat('trading-footer-figures').flexDirection, 'column');
    assert.equal(flat('order-footer-total').flexDirection, 'row', 'label and value share a row');
    // Across the footer: 253 / (9.4em × 2) = 13.
    await layout('order-footer-total', 288);
    assert.equal(flat('order-footer-total-value').fontSize, 13, 'the full width holds it on one line');
    assert.equal(flat('order-footer-total-value').textAlign, 'right');
    // The submit and the amount it reads are unchanged by the layout.
    assert.match(h.node(TEST_IDS.order.executeSubmit).props.accessibilityLabel ?? h.node(TEST_IDS.order.executeSubmit).props.label, /매수 주문/u);
    assert.equal(h.requests.length, 0);
  });

  it('with no footer drawn (the order account cannot be bound), the form itself keeps the bottom inset clear', async (t) => {
    const drawn = inlineTradingHarness();
    drawn.Screen = drawn.OrderScreen;
    await drawn.mount(); t.after(drawn.close);
    await waitFor(drawn, () => drawn.node('order-footer') !== undefined);
    assert.equal(drawn.node('order-footer-inset-spacer') === undefined, true, 'the footer pads the inset itself');
    const missing = inlineTradingHarness();
    missing.Screen = missing.OrderScreen;
    missing.routeAccountId = 'unknown-account';
    await missing.mount(); t.after(missing.close);
    await waitFor(missing, () => missing.node('order-footer-inset-spacer') !== undefined);
    assert.equal(missing.node('order-footer') === undefined, true);
    // The harness inset is 34pt at the bottom.
    assert.equal(missing.node('order-footer-inset-spacer').props.style.height, 34);
  });

  it('a closed market: 지정가 waits for the regular session, 시장가 is not accepted', async (t) => {
    const h = inlineTradingHarness();
    stock(h, 'closed');
    await h.mount(); t.after(h.close);
    assert.deepEqual([text(h.node('order-summary-badge')), value(h, 'order-summary-total')], ['주문 불가', '-']);
    await h.input(qty, '1');
    assert.deepEqual(['order-summary-fee', 'order-summary-total', 'order-summary-after'].map((id) => value(h, id)), ['-', '-', '-'],
      'an order the session does not accept shows no amounts');
    await h.selectOrderType('limit');
    await h.input(limitPrice, '70000');
    await h.input(qty, '1');
    assert.deepEqual([text(h.node('order-summary-badge')), value(h, 'order-summary-total')], ['정규장 대기', '70,070원']);
    assert.equal(text(h.node('asset-market-status')), '장마감');
  });

  it('a total above what can be used reads 부족; a sell card has no 주문 후 매도 가능 row', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    h.krwBalance = '100000';
    // The server reports what a new sell can use (the footer shows only that).
    h.positionAvailable = { general: '4' };
    await h.mount(); t.after(h.close);
    await h.selectOrderType('limit');
    await h.input(limitPrice, '69000');
    await h.input(qty, '2');
    assert.deepEqual([value(h, 'order-summary-total'), value(h, 'order-summary-after')], ['138,138원', '부족']);
    assert.equal(h.node('order-balance-insufficient') !== undefined, true, 'the existing pre-check still blocks it');
    await h.press(sell);
    await h.input(qty, '1');
    assert.equal(label(h, 'order-summary-total'), '예상 수령액');
    // The row (and its value) is gone; the card's last row is 예상 수령액.
    assert.equal(h.node('order-summary-after') === undefined, true);
    assert.deepEqual(idsWithin(h, 'order-indicative-preview').filter((id) => id.startsWith('order-summary-') && !id.endsWith('-value')),
      ['order-summary-badge', 'order-summary-price', 'order-summary-quantity', 'order-summary-amounts', 'order-summary-fee', 'order-summary-total']);
    // What stays sellable is still computed and shown where it was before.
    assert.deepEqual([value(h, 'order-sell-capacity'), h.node(TEST_IDS.order.executeSubmit).props.label], ['4주', '매도 주문']);
    await h.input(qty, '5');
    assert.equal(h.node(TEST_IDS.order.executeSubmit).props.state, 'disabled', 'above the sellable quantity is still refused');
  });

  it('a LOC SELL above the unreserved part leaves nothing sellable, not a shortfall', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    h.method = null;
    h.positions.general = '10';
    h.positionAvailable = { general: '4' };
    h.positionReserved = { general: '6' };
    h.orderCapabilities = { tradingAccountId: 'general', limitOrder: { enabled: true, autoExecutionEnabled: true },
      limitOnClose: { enabled: false, markets: ['KRX'], sides: ['buy'], attachedProtection: false }, limitOnCloseSell: { enabled: true, markets: ['KRX'] } };
    await h.mount(); t.after(h.close);
    await h.press(sell);
    await h.selectOrderType('loc');
    await h.input(limitPrice, '70000');
    await h.input(qty, '10');
    assert.equal(h.node('loc-sell-adjust-notice') !== undefined, true, 'the form says only the unreserved part is accepted');
    assert.deepEqual([text(h.node('order-summary-badge')), value(h, 'order-summary-quantity')], ['종가 대기', '10주']);
    assert.equal(h.node('order-summary-after') === undefined, true, 'no 주문 후 매도 가능 row on a SELL');
    await h.input(qty, '11');
    assert.equal(h.node(TEST_IDS.order.executeSubmit).props.state, 'disabled', 'above the holding itself is still refused');
  });

  // 2026-12-24 follow-up: the footer's 매도 가능 is the server's sellable
  // quantity alone; the ratio and the checks keep their basis.
  for (const [layout, reported, footer] of [
    ['stock', undefined, '-'], ['stock', '0', '0주'], ['stock', '6', '6주'],
    ['crypto', undefined, '-'], ['crypto', '0', '0 BNB'], ['crypto', '0.5', '0.5 BNB'],
  ] as const)
    it(`footer 매도 가능 (${layout}, server sellable ${reported ?? 'unknown'}): ${footer}, never the holding`, async (t) => {
      const h = inlineTradingHarness();
      if (layout === 'stock') stock(h);
      h.positions.general = '10';
      if (reported !== undefined) h.positionAvailable = { general: reported };
      await h.mount(); t.after(h.close);
      await h.press(sell);
      await h.flush();
      assert.equal(value(h, 'order-sell-capacity'), footer);
      if (layout === 'stock' && reported === undefined) {
        // An older server's holding-only read still sizes the ratio as before.
        await h.press('order-ratio-100');
        assert.equal(h.node(qty).props.value, '10');
      }
    });

  it('a side change or a moved account never leaves the previous form\'s 예상 주문', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    await h.mount(); t.after(h.close);
    await h.input(qty, '2');
    assert.equal(value(h, 'order-summary-quantity'), '2주');
    await h.press(sell);
    assert.deepEqual([count(h, 'order-indicative-preview'), value(h, 'order-summary-quantity'), label(h, 'order-summary-total')], [1, '-', '예상 수령액']);
    // The selection moving to another account blocks this route's form; its card goes with it.
    h.accountId = 'season';
    await h.update();
    assert.equal(count(h, 'order-indicative-preview'), 0);
  });

  it('the header keeps 시세 on every tab; 예상 주문 and the footer belong to 주문', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    await h.mount(); t.after(h.close);
    await h.input(qty, '2');
    assert.deepEqual([count(h, 'order-price'), count(h, 'order-indicative-preview'), count(h, 'order-footer')], [1, 1, 1]);
    for (const tab of ['holdings', 'pending']) {
      await h.press(`order-tab-${tab}`);
      assert.deepEqual([count(h, 'order-price'), count(h, 'order-footer')], [1, 0], tab);
    }
    // Back on 주문: the draft and its 예상 주문 are as they were.
    await h.press('order-tab-order');
    assert.deepEqual([h.node(qty).props.value, value(h, 'order-summary-quantity'), count(h, 'order-footer')], ['2', '2주', 1]);
  });

  it('the trial-price notice the amounts are based on stays in the header on every tab', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    h.assets.samsung.price = { ...h.assets.samsung.price, priceSource: { sourceType: 'provider_api', sourceName: 'tiingo_equity_reference_price' } };
    await h.mount(); t.after(h.close);
    assert.equal(count(h, 'asset-trial-price-notice'), 1);
    await h.press('order-tab-holdings');
    assert.equal(count(h, 'asset-trial-price-notice'), 1);
  });

  it('the submit button reads the expected total (예상 주문 is read after it), and the amounts are the guide\'s target', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    await h.mount(); t.after(h.close);
    assert.equal(h.node(TEST_IDS.order.executeSubmit).props.accessibilityHint, undefined, 'nothing to read before an amount');
    await h.input(qty, '2');
    assert.equal(h.node(TEST_IDS.order.executeSubmit).props.accessibilityHint, '예상 결제금액 140,140원');
    // The guide's 금액과 수수료 step points at the fee and total rows only.
    assert.deepEqual(idsWithin(h, 'order-summary-amounts').filter((id) => id.endsWith('-value')),
      ['order-summary-fee-value', 'order-summary-total-value']);
    assert.equal(idsWithin(h, 'order-indicative-preview').includes('order-summary-amounts'), true);
  });

  it('a failed holdings read shows its error on 보유 without the 익절/손절 action', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    h.holdings = { general: [holding('samsung', '12')] };
    await h.mount(); t.after(h.close);
    await h.press('order-tab-holdings');
    await waitFor(h, () => h.node('holding-samsung-tp-sl') !== undefined);
    h.holdingsError = new Error('holdings unavailable');
    await h.client.refetchQueries({ queryKey: ['tradingAccount'] });
    await waitFor(h, () => h.node('holdings-retry') !== undefined);
    assert.equal(h.node('holding-samsung-tp-sl') === undefined, true);
    assert.equal(count(h, 'order-holding-figures'), 0, 'no stale figures beside the error');
  });

  it('a US stock uses the same card in USD', async (t) => {
    const h = inlineTradingHarness();
    h.assets.aapl = { ...h.assets.samsung, id: 'aapl', name: 'Apple', symbol: 'AAPL', assetType: 'us_stock', market: 'NASDAQ',
      priceCurrency: 'USD', settlementCurrency: 'USD', displayPriceDecimals: 2, marketStatus: 'open', tradable: true,
      price: { ...h.assets.samsung.price, currentPrice: '190.12', priceCurrency: 'USD', changeRate: '-0.46', priceCapturedAt: new Date().toISOString() } };
    h.accountId = 'general';
    h.assetId = 'aapl';
    await h.mount(); t.after(h.close);
    await h.input(qty, '2');
    assert.deepEqual(['order-summary-fee', 'order-summary-total', 'order-summary-after'].map((id) => value(h, id)), ['$0.38', '$380.62', '$9,619.38']);
    assert.equal(deepText(h.node('order-change-rate')), '전일대비 ▼ -0.46%');
    assert.equal(text(h.node('order-price-label')), '현재가 · USD');
  });

  it('crypto keeps its form beside the order book', async (t) => {
    const h = inlineTradingHarness();
    await h.mount(); t.after(h.close);
    await h.input(qty, '0.5');
    assert.deepEqual(['order-quote-toggle', 'order-holding-summary'].map((id) => count(h, id)), [0, 0]);
    assert.equal(count(h, 'asset-price-column'), 1, 'the book beside the form');
    assert.equal(idsWithin(h, 'asset-order-column').includes('order-indicative-preview'), true, 'the preview stays under the inputs');
    assert.equal(h.node(TEST_IDS.order.executeSubmit).props.label, '매수');
    assert.equal(h.node(`${qty}-unit`) === undefined, true);
    assert.equal(h.node('order-tab-holdings') !== undefined, true);
  });
});
