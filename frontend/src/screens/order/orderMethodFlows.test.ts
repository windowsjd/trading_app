import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { TEST_IDS } from '../../constants/testIds.ts';
const require = createRequire(import.meta.url);
const { inlineTradingHarness, deferred, act } = require('../../../test/inlineTradingHarness.cjs');
// The same module instance the screens load (CommonJS require cache).
const fillEvents = require('../../features/order/fillEvents.ts');

const qty = TEST_IDS.order.quantityInput;
const limitPrice = TEST_IDS.order.limitPriceInput;
const submit = TEST_IDS.order.executeSubmit;
const text = (h: any) => JSON.stringify(h.renderer.toJSON());
/** Only the strings rendered under one host node (never the instance itself). */
const panelText = (node: any): string => node === undefined ? '' : node.findAll((n: any) => typeof n.type === 'string')
  .flatMap((n: any) => [n.props.children].flat().filter((child: unknown) => typeof child === 'string' || typeof child === 'number'))
  .join(' ');
const capabilities = (overrides: Record<string, unknown> = {}) => (id: string) => ({
  tradingAccountId: id,
  capabilities: { enabled: true, canCreate: true, canCancel: true, canUseLimit: true, markets: ['KRX', 'CRYPTO_SPOT'], maxLivePerAccount: 20, ...overrides },
  conditionalOrders: [],
  pagination: { limit: 100, offset: 0, total: 0, returned: 0, nextOffset: null },
});
const locPreview = {
  market: 'KRX', sessionDate: '2026-10-13', sessionOpenAt: '2026-10-13T00:00:00.000Z',
  sessionCloseAt: '2026-10-13T06:30:00.000Z', evidenceDeadlineAt: '2026-10-13T09:30:00.000Z',
  executionPricePolicy: 'final_regular_session_close',
};
function recordEvents(t: any) {
  const events: any[] = [];
  const stop = fillEvents.subscribeOrderFillEvents((event: any) => events.push(event));
  t.after(stop);
  return events;
}
function stock(h: any, accountId = 'general') {
  h.accountId = accountId;
  h.assetId = 'samsung';
  h.assets.samsung.marketStatus = 'open';
  h.assets.samsung.tradable = true;
}

describe('Conditional BUY', () => {
  for (const accountId of ['general', 'season'])
    it(`${accountId} KRX: watch and limit prices stay separate; registration is not a fill`, async (t) => {
      const h = inlineTradingHarness();
      stock(h, accountId);
      h.conditionalList = capabilities()(accountId);
      h.method = 'conditional';
      const events = recordEvents(t);
      await h.mount(); t.after(h.close);
      assert.equal(h.node(submit) === undefined, true, 'the ordinary submit is replaced');
      assert.equal(h.node('conditional-submit').props.state, 'disabled');
      await h.input('conditional-trigger-price', '69000');
      // 70,000 KRW now: a lower watch price waits for a fall.
      assert.equal(panelText(h.node('conditional-trigger-direction')), '감시 조건 · 69000 KRW 이하 도달 시');
      await h.press('conditional-execution-limit');
      await h.input('conditional-limit-price', '68500');
      await h.input('conditional-size', '2');
      // The general notes are in the 감시가격 ⓘ sheet (2026-12-24), not in the form.
      assert.equal(h.node('conditional-watch-notice') === undefined, true);
      await h.press('conditional-trigger-price-info');
      assert.match(panelText(h.node('conditional-watch-notice')), /감시 중에는 금액을 예약하지 않아요/);
      await h.press('conditional-trigger-price-info-sheet-close');
      await h.submit('conditional-submit'); await h.flush();
      assert.equal(h.requests.length, 1);
      assert.equal(h.requests[0].url, `/trading-accounts/${accountId}/conditional-buy-orders`);
      const body = h.requests[0].body;
      assert.deepEqual({ ...body, idempotencyKey: undefined }, {
        assetId: 'samsung', triggerCondition: 'at_or_below', triggerPrice: '69000', executionType: 'limit',
        limitPrice: '68500', quantity: '2', idempotencyKey: undefined,
      });
      assert.match(body.idempotencyKey, /^conditional_buy_[A-Za-z0-9:_-]{8,}$/);
      assert.equal(h.node('conditional-registered') !== undefined, true);
      assert.match(text(h), /조건주문이 등록되었습니다\. 감시 중입니다\./);
      assert.doesNotMatch(text(h), /체결 완료|체결되었습니다/);
      assert.deepEqual(events.map((event) => [event.kind, event.accountId]), [['watch', accountId]]);
      assert.ok(h.invalidations.some((key: any[]) => key[1] === 'conditionalBuyOrders' && key[2] === accountId));
      // The draft is cleared for the next registration.
      assert.equal(h.node('conditional-trigger-price').props.value, '');
    });

  it('crypto Spot: fee-exclusive amount, market execution, no limit price or quantity', async (t) => {
    const h = inlineTradingHarness();
    h.conditionalList = capabilities()('general');
    h.method = 'conditional';
    await h.mount(); t.after(h.close);
    await h.input('conditional-trigger-price', '800.5');
    assert.equal(panelText(h.node('conditional-trigger-direction')), '감시 조건 · 800.5 USD 이상 도달 시', 'above 763.79');
    await h.input('conditional-size', '25');
    await h.submit('conditional-submit'); await h.flush();
    const body = h.requests[0].body;
    assert.equal(body.amount, '25');
    assert.equal('quantity' in body, false);
    assert.equal('limitPrice' in body, false);
    assert.equal(body.executionType, 'market');
    assert.equal(body.triggerCondition, 'at_or_above');
  });

  it('an uncertain create retries the same key and body; an edit is a new intent', async (t) => {
    const h = inlineTradingHarness();
    h.conditionalList = capabilities()('general');
    h.method = 'conditional';
    await h.mount(); t.after(h.close);
    await h.input('conditional-trigger-price', '700');
    await h.input('conditional-size', '10');
    h.conditionalFailure = new Error('socket hang up');
    await h.submit('conditional-submit'); await h.flush();
    assert.match(text(h), /등록 결과를 확인하지 못했어요/);
    assert.equal(h.node('conditional-registered') === undefined, true);
    assert.equal(h.node('conditional-submit').props.label, '같은 내용으로 다시 확인');
    await h.submit('conditional-submit'); await h.flush();
    assert.equal(h.requests.length, 2);
    assert.deepEqual(h.requests[1].body, h.requests[0].body, 'same key, same body: the server replays, never a second watch');
    await h.input('conditional-size', '11');
    await h.submit('conditional-submit'); await h.flush();
    assert.equal(h.requests.length, 3);
    assert.notEqual(h.requests[2].body.idempotencyKey, h.requests[0].body.idempotencyKey, 'an edit is a new intent');
    assert.equal(h.requests[2].body.quantity ?? h.requests[2].body.amount, '11');
    h.conditionalFailure = null;
    await h.submit('conditional-submit'); await h.flush();
    assert.deepEqual(h.requests[3].body, h.requests[2].body);
    assert.equal(h.node('conditional-registered') !== undefined, true);
  });

  it('a same-key replay shows the watch as the server has it now, never 감시 중 for a moved-on row', async (t) => {
    const cases: Array<[Record<string, unknown>, RegExp, RegExp | null]> = [
      [{ status: 'triggered', state: 'triggered' }, /조건이 충족되어 주문을 처리하고 있어요/, /체결됐어요/],
      [{ status: 'ordered', state: 'order_pending', order: { orderId: 'o-1', status: 'submitted' } }, /지정가 매수가 접수됐어요\. 체결을 기다리고 있어요/, /체결됐어요/],
      [{ status: 'ordered', state: 'filled', order: { orderId: 'o-1', status: 'executed' } }, /조건주문의 매수가 체결됐어요/, null],
      [{ status: 'failed', state: 'failed', failureCode: 'INSUFFICIENT_BALANCE' }, /주문을 실행하지 못했어요[\s\S]*발동 시점의 잔액이 부족했어요/, null],
      [{ status: 'canceled', state: 'canceled', terminalReason: 'season_ended' }, /취소된 조건주문이에요[\s\S]*시즌 종료로 감시가 끝났어요/, null],
      [{ status: 'ordered', state: 'order_canceled', order: { orderId: 'o-1', status: 'canceled', cancelReason: 'user_canceled' } }, /연결된 지정가 주문이 체결 없이 끝났어요/, null],
      [{ status: 'ordered', state: 'order_rejected', order: { orderId: 'o-1', status: 'rejected' } }, /연결된 주문이 거부됐어요/, null],
    ];
    for (const [result, expected, never] of cases) {
      const h = inlineTradingHarness();
      h.conditionalList = capabilities()('general');
      h.method = 'conditional';
      await h.mount();
      try {
        await h.input('conditional-trigger-price', '700');
        await h.input('conditional-size', '10');
        h.conditionalFailure = new Error('socket hang up');
        await h.submit('conditional-submit'); await h.flush();
        // Meanwhile the server registered it and the watch moved on.
        h.conditionalFailure = null;
        h.conditionalResult = result;
        await h.submit('conditional-submit'); await h.flush();
        assert.deepEqual(h.requests[1].body, h.requests[0].body, 'same key, same body');
        assert.equal(h.requests.length, 2, 'never a second registration');
        const panel = panelText(h.node('conditional-registered'));
        assert.match(panel, expected, String(result.state));
        assert.equal(panel.includes('감시 중입니다'), false, String(result.state));
        if (never) assert.equal(never.test(panel), false, `${String(result.state)} is not a fill`);
      } finally {
        await h.close();
      }
    }
  });

  it('a create answered after an account switch never lands in the new account form', async (t) => {
    const h = inlineTradingHarness();
    h.conditionalList = capabilities()('general');
    h.method = 'conditional';
    await h.mount(); t.after(h.close);
    await h.input('conditional-trigger-price', '700');
    await h.input('conditional-size', '10');
    h.conditionalGate = deferred();
    await h.submit('conditional-submit');
    h.accountId = 'season';
    h.routeAccountId = 'season';
    h.conditionalList = capabilities()('season');
    await h.update(); await h.flush();
    h.conditionalGate.resolve();
    await h.flush(); await h.flush();
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].url, '/trading-accounts/general/conditional-buy-orders');
    assert.equal(h.node('conditional-registered') === undefined, true, 'the season form shows nothing from general');
    assert.equal(h.node('conditional-error') === undefined, true);
  });

  it('a definite server refusal shows its reason and drops the key', async (t) => {
    const h = inlineTradingHarness();
    h.conditionalList = capabilities()('general');
    h.method = 'conditional';
    await h.mount(); t.after(h.close);
    await h.input('conditional-trigger-price', '700');
    await h.input('conditional-size', '10');
    h.conditionalFailure = { response: { status: 409, data: { error: { code: 'CONDITIONAL_BUY_ALREADY_MET' } } } };
    await h.submit('conditional-submit'); await h.flush();
    assert.match(text(h), /이미 감시가격에 도달해 등록하지 않았습니다/);
    h.conditionalFailure = null;
    await h.submit('conditional-submit'); await h.flush();
    assert.notEqual(h.requests[1].body.idempotencyKey, h.requests[0].body.idempotencyKey);
    assert.equal(h.requests[1].body.triggerCondition, 'at_or_below', 'decided again from the current price');
  });

  it('이상/이하 is never chosen by hand: it follows the watch price; equal or no fresh price cannot register', async (t) => {
    const h = inlineTradingHarness();
    h.conditionalList = capabilities()('general');
    h.method = 'conditional';
    await h.mount(); t.after(h.close);
    assert.equal(h.renderer.root.findAll((n: any) => typeof n.props?.testID === 'string' && n.props.testID.startsWith('conditional-trigger-at_or')).length, 0);
    // A BUY watch keeps 감시가격 (only a Spot SELL's trigger reads 매도 기준가).
    const triggerInput = h.node('conditional-trigger-price');
    assert.deepEqual([triggerInput.props.accessibilityLabel, triggerInput.props.placeholder], ['감시가격 USD', '감시가격 입력']);
    await h.input('conditional-size', '10');
    await h.input('conditional-trigger-price', '763.79');
    assert.equal(panelText(h.node('conditional-trigger-direction')), '현재가와 같은 가격은 감시가격으로 쓸 수 없어요.');
    assert.equal(h.node('conditional-submit').props.state, 'disabled');
    await h.input('conditional-trigger-price', '800');
    assert.equal(panelText(h.node('conditional-trigger-direction')), '감시 조건 · 800 USD 이상 도달 시');
    await h.input('conditional-trigger-price', '700');
    assert.equal(panelText(h.node('conditional-trigger-direction')), '감시 조건 · 700 USD 이하 도달 시');
    assert.equal(h.node('conditional-submit').props.state, 'enabled');
    assert.equal(h.requests.length, 0);
  });

  it('without a fresh current price no direction is decided and nothing registers; the price can be read again', async (t) => {
    const h = inlineTradingHarness();
    h.conditionalList = capabilities()('general');
    h.method = 'conditional';
    h.assets.bnb.price.priceCapturedAt = new Date(Date.now() - 3_600_000).toISOString();
    await h.mount(); t.after(h.close);
    await h.input('conditional-size', '10');
    await h.input('conditional-trigger-price', '700');
    // Crypto never closes: a missing price is a price failure, never a closure.
    assert.equal(panelText(h.node('conditional-trigger-direction')), '현재가를 확인할 수 없습니다. 시세가 업데이트된 후 다시 시도해주세요.');
    assert.equal(h.node('conditional-off-session-notice') === undefined, true);
    assert.equal(h.renderer.root.findAll((n: any) => typeof n.props?.testID === 'string' && n.props.testID.startsWith('conditional-trigger-at_or')).length, 0);
    assert.equal(h.node('conditional-submit').props.state, 'disabled');
    await h.submit('conditional-submit'); await h.flush();
    assert.equal(h.requests.length, 0);
    const reads = h.refetches;
    await h.press('conditional-price-refresh');
    assert.equal(h.refetches, reads + 1, 'the screen price is read again');
  });

  it('a price move never flips the decided direction silently; sending re-decides and asks again', async (t) => {
    const h = inlineTradingHarness();
    h.conditionalList = capabilities()('general');
    h.method = 'conditional';
    await h.mount(); t.after(h.close);
    await h.input('conditional-size', '10');
    await h.input('conditional-trigger-price', '780');
    assert.equal(panelText(h.node('conditional-trigger-direction')), '감시 조건 · 780 USD 이상 도달 시');
    // The price rises past the watch price after the direction was decided.
    const now = new Date().toISOString();
    h.ticker = { type: 'asset_ticker', assetId: 'bnb', priceLocal: '790', priceCurrency: 'USD', priceKrw: null,
      priceKrwState: 'unavailable', changeRate: '0.5', priceCapturedAt: now, priceEffectiveAt: now };
    await h.update(); await h.flush();
    assert.equal(panelText(h.node('conditional-trigger-direction')), '감시 조건 · 780 USD 이상 도달 시', 'kept, not flipped');
    assert.equal(h.node('conditional-already-met') !== undefined, true, 'the crossing is shown');
    await h.submit('conditional-submit'); await h.flush();
    assert.equal(h.requests.length, 0, 'the stale direction is never sent');
    assert.match(panelText(h.node('conditional-direction-changed')), /현재가가 바뀌어 감시 방향이 달라졌어요/);
    assert.equal(panelText(h.node('conditional-trigger-direction')), '감시 조건 · 780 USD 이하 도달 시', 're-decided from the latest price');
    await h.submit('conditional-submit'); await h.flush();
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].body.triggerCondition, 'at_or_below');
    assert.equal(h.requests[0].body.triggerPrice, '780');
  });

  it('limit execution follows the server: unavailable means the choice is disabled', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    h.conditionalList = capabilities({ canUseLimit: false })('general');
    h.method = 'conditional';
    await h.mount(); t.after(h.close);
    assert.equal(h.node('conditional-execution-limit').props.disabled, true);
    assert.match(text(h), /지정가 발동은 현재 운영 상태에서 이용할 수 없어요/);
  });

  it('server flag off: listed but not selectable, and nothing can be registered', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    h.conditionalList = capabilities({ enabled: false, canCreate: false })('general');
    h.method = null;
    await h.mount(); t.after(h.close);
    await h.press(TEST_IDS.order.typeSelect);
    assert.equal(h.node('order-method-conditional').props.disabled, true);
    await h.press('order-method-conditional');
    assert.equal(h.node('conditional-buy-form') === undefined, true);
    assert.equal(h.requests.length, 0);
  });
});

describe('KRX LOC BUY', () => {
  const locHarness = (t: any) => {
    const h = inlineTradingHarness();
    stock(h);
    h.orderCapabilities = { tradingAccountId: 'general', limitOrder: { enabled: true, autoExecutionEnabled: false },
      limitOnClose: { enabled: true, markets: ['KRX'], sides: ['buy'], attachedProtection: false } };
    h.protections = { tradingAccountId: 'general', capabilities: { enabled: true, canCreateSpot: true, canUseSpotLimit: true }, groups: [] };
    h.quoteOverride = { limitOnClose: locPreview };
    h.createOverride = { order: { orderId: 'loc-1', side: 'buy', orderType: 'limit', status: 'submitted', quantity: '2.000000',
      limitPrice: '70000.00000000', asset: h.assets.samsung, currencyCode: 'KRW', limitOnClose: { ...locPreview, status: 'pending' } },
      execution: { state: 'submitted' } };
    t.after(() => h.close?.());
    return h;
  };

  it('quote and create both carry limitOnClose; no 손절가/익절가; acceptance is not a fill', async (t) => {
    const h = locHarness(t);
    h.method = 'loc';
    h.entryTpSlList = { tradingAccountId: 'general', capabilities: { spot: { enabled: true, canCreate: true }, futures: { enabled: false, canCreate: false },
      canCancel: true, maxPendingPerAccount: 30, maxPerEntry: 10 }, entry: null, plans: [], pagination: { limit: 100, offset: 0, total: 0, returned: 0, nextOffset: null } };
    const events = recordEvents(t);
    await h.mount();
    assert.equal(h.orderType(), 'LOC 주문');
    assert.equal(h.node('order-tp-sl-button') === undefined, true, 'LOC takes no 손절가/익절가');
    assert.equal(panelText(h.node('loc-reservation')), '접수할 때 지정가 × 수량 + 수수료를 예약해요. 기한까지 체결되지 않으면 예약금이 해제돼요.');
    await h.input(limitPrice, '70000');
    await h.input(qty, '0.5');
    assert.equal(h.node(submit).props.state, 'disabled');
    assert.match(text(h), /정수 수량/);
    await h.input(qty, '2');
    await h.submit(submit); await h.flush();
    assert.equal(h.requests.length, 2);
    for (const request of h.requests) {
      assert.equal(request.body.limitOnClose, true);
      assert.equal(request.body.orderType, 'limit');
      assert.equal(request.body.side, 'buy');
      assert.equal('attachedProtection' in request.body, false);
      assert.equal('entryTpSl' in request.body, false);
    }
    assert.equal(h.success().visible, true);
    assert.equal(h.success().payload.order.limitOnClose.status, 'pending');
    // The open LOC order is watched app-wide for its later real fill.
    assert.deepEqual(events.map((event) => [event.kind, event.orderId]), [['order', 'loc-1']]);
  });

  it('an ordinary limit keeps its request byte-identical (no limitOnClose key)', async (t) => {
    const h = locHarness(t);
    h.quoteOverride = undefined;
    h.createOverride = undefined;
    h.method = 'limit';
    h.entryTpSlList = { tradingAccountId: 'general', capabilities: { spot: { enabled: true, canCreate: true }, futures: { enabled: false, canCreate: false },
      canCancel: true, maxPendingPerAccount: 30, maxPerEntry: 10 }, entry: null, plans: [], pagination: { limit: 100, offset: 0, total: 0, returned: 0, nextOffset: null } };
    await h.mount();
    assert.equal(h.node('order-tp-sl-button') !== undefined, true, 'an ordinary limit BUY offers 손절가/익절가');
    await h.input(limitPrice, '70000');
    await h.input(qty, '2');
    await h.submit(submit); await h.flush();
    for (const request of h.requests) assert.equal('limitOnClose' in request.body, false);
  });

  it('a quote without the LOC session preview never reaches create', async (t) => {
    const h = locHarness(t);
    h.quoteOverride = undefined;
    h.method = 'loc';
    await h.mount();
    await h.input(limitPrice, '70000');
    await h.input(qty, '2');
    await h.submit(submit); await h.flush();
    assert.equal(h.requests.length, 1, 'quote only');
    assert.match(text(h), /입력한 주문과 견적이 일치하지 않습니다/);
  });

  it('server LOC off or unknown: listed, never selectable', async (t) => {
    for (const capability of [null, { tradingAccountId: 'general', limitOrder: { enabled: true, autoExecutionEnabled: false },
      limitOnClose: { enabled: false, markets: ['KRX'], sides: ['buy'], attachedProtection: false } }]) {
      const h = locHarness(t);
      h.orderCapabilities = capability;
      h.method = null;
      await h.mount();
      await h.press(TEST_IDS.order.typeSelect);
      assert.equal(h.node('order-method-loc').props.disabled, true);
      await h.press('order-method-loc');
      assert.equal(h.orderType(), '시장가', 'a refused LOC keeps the default');
      await h.close();
    }
  });
});

describe('order form reset policy', () => {
  it('returning to the screen starts a fresh form; sheets and re-renders keep the draft', async (t) => {
    const h = inlineTradingHarness();
    await h.mount(); t.after(h.close);
    await h.input(qty, '3');
    await h.press(TEST_IDS.order.typeSelect);
    await h.press('order-method-sheet-backdrop');
    await h.update();
    assert.equal(h.node(qty).props.value, '3', 'opening/closing the sheet or re-rendering keeps it');
    h.focused = false;
    await h.update();
    h.focused = true;
    await h.update();
    assert.equal(h.freshForm(), true);
  });
});

describe('fill hand-off from the order form', () => {
  it('an immediate fill shown in the result sheet is not repeated as a banner', async (t) => {
    const h = inlineTradingHarness();
    const events = recordEvents(t);
    h.createOverride = { order: { orderId: 'm-1', side: 'buy', status: 'executed', executedAt: '2026-10-13T01:00:00.000Z', quantity: '0.1', asset: h.assets.bnb },
      execution: { state: 'executed' } };
    await h.mount(); t.after(h.close);
    await h.input(qty, '10');
    await h.submit(submit); await h.flush();
    assert.equal(h.success().visible, true);
    assert.deepEqual(events, []);
  });

  it('an immediate fill whose form is gone is handed to the app banner, once', async (t) => {
    const h = inlineTradingHarness();
    const events = recordEvents(t);
    h.createGate = deferred();
    h.createOverride = { order: { orderId: 'm-2', side: 'buy', status: 'executed', executedAt: '2026-10-13T01:00:00.000Z', quantity: '0.1', asset: h.assets.bnb },
      execution: { state: 'executed' } };
    await h.mount(); t.after(h.close);
    await h.input(qty, '10');
    await h.submit(submit); await h.flush();
    h.assetId = 'btc';
    await h.update();
    await act(async () => h.createGate.resolve()); await h.flush();
    assert.equal(events.length, 1);
    assert.equal(events[0].kind, 'filled');
    assert.equal(events[0].accountId, 'general');
    assert.equal(events[0].order.orderId, 'm-2');
  });
});
