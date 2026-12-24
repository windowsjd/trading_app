import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { TEST_IDS } from '../../constants/testIds.ts';
const require = createRequire(import.meta.url);
const { inlineTradingHarness, deferred, act } = require('../../../test/inlineTradingHarness.cjs');
const { futuresHarness } = require('../../../test/futuresHarness.cjs');

const qty = TEST_IDS.order.quantityInput;
const limitPrice = TEST_IDS.order.limitPriceInput;
const order = TEST_IDS.order.executeSubmit;
const CONFIRM = 'order-confirm-submit';
const CANCEL = 'order-confirm-cancel';

/** The strings rendered under one host node (never the instance itself). */
const textOf = (node: any): string => node === undefined ? '' : node.findAll((n: any) => typeof n.type === 'string')
  .flatMap((n: any) => [n.props.children].flat().filter((child: unknown) => typeof child === 'string' || typeof child === 'number')).join(' ');
const isOpen = (h: any) => h.node(CONFIRM) !== undefined;
const sheet = (h: any) => textOf(h.node('order-confirm'));
const row = (h: any, key: string) => textOf(h.node(`order-confirm-${key}`));
const buyList = (id: string) => ({
  tradingAccountId: id,
  capabilities: { enabled: true, canCreate: true, canCancel: true, canUseLimit: true, markets: ['KRX', 'CRYPTO_SPOT'], maxLivePerAccount: 20 },
  conditionalOrders: [], pagination: { limit: 100, offset: 0, total: 0, returned: 0, nextOffset: null },
});
const sellList = (id: string) => ({
  tradingAccountId: id,
  capabilities: { enabled: true, condition: { enabled: true, canCreate: true, canUseLimit: true }, protection: { enabled: true, canCreate: true, canUseLimit: true },
    canCancel: true, markets: ['KRX', 'CRYPTO_SPOT'], maxLivePerAccount: 30 },
  conditionalOrders: [], pagination: { limit: 100, offset: 0, total: 0, returned: 0, nextOffset: null },
});
function stock(h: any) {
  h.assetId = 'samsung';
  h.assets.samsung.marketStatus = 'open';
  h.assets.samsung.tradable = true;
}

describe('주문 확인 · spot', () => {
  it('the order button only opens the sheet; 취소 keeps the input; 매수 확인 sends exactly what it showed', async (t) => {
    const h = inlineTradingHarness();
    await h.mount(); t.after(h.close);
    await h.input(qty, '100');
    await h.press(order); await h.flush();
    assert.equal(isOpen(h), true);
    assert.equal(h.requests.length, 0, 'no quote, reservation or order before the confirm');
    assert.match(row(h, 'asset'), /BNB/);
    assert.match(row(h, 'type'), /시장가/);
    assert.match(row(h, 'amount'), /\$100/);
    assert.match(row(h, 'fee'), /\$/);
    assert.match(row(h, 'total'), /예상 결제금액 \$/);
    assert.match(sheet(h), /실제 체결가격과 금액은 체결 시점에 정해져요/);
    assert.equal(h.node(CONFIRM).props.label, '매수 확인');

    await h.press(CANCEL); await h.flush();
    assert.equal(isOpen(h), false);
    assert.equal(h.requests.length, 0);
    assert.equal(h.node(qty).props.value, '100', 'the input stays');

    await h.press(order);
    await h.press(CONFIRM); await h.flush();
    assert.equal(isOpen(h), false);
    assert.deepEqual(h.requests.map((request: any) => [request.body.side, request.body.amount]), [['buy', '100'], ['buy', '100']]);
    assert.equal(h.success().visible, true);
  });

  it('pressing either button again and again opens one sheet and sends one order', async (t) => {
    const h = inlineTradingHarness();
    h.createGate = deferred();
    await h.mount(); t.after(h.close);
    await h.input(qty, '100');
    const ask = h.node(order).props.onPress;
    await act(async () => { ask(); ask(); });
    assert.equal(h.renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === CONFIRM).length, 1);
    const confirm = h.node(CONFIRM).props.onPress;
    await act(async () => { confirm(); confirm(); });
    await h.flush();
    await act(async () => { confirm(); ask(); });
    assert.equal(isOpen(h), false, 'an order in flight asks nothing more');
    await act(async () => h.createGate.resolve()); await h.flush();
    assert.equal(h.requests.filter((request: any) => !request.url.endsWith('/quote')).length, 1);
  });

  it('a changed amount, side, asset or account drops the confirmation, and a retained press of it sends nothing', async (t) => {
    const changes: Array<[string, (h: any) => Promise<void>]> = [
      ['amount', (h) => h.input(qty, '200')],
      ['side', (h) => h.press(TEST_IDS.assetDetail.sellButton)],
      ['asset', async (h) => { h.assetId = 'btc'; await h.update(); }],
      ['account', async (h) => { h.accountId = 'season'; h.routeAccountId = 'season'; await h.update(); }],
    ];
    for (const [name, change] of changes) {
      const h = inlineTradingHarness();
      await h.mount();
      t.after(h.close);
      await h.input(qty, '100');
      await h.press(order);
      const stale = h.node(CONFIRM).props.onPress;
      await change(h); await h.flush();
      assert.equal(isOpen(h), false, name);
      await act(async () => stale()); await h.flush();
      assert.equal(h.requests.length, 0, name);
    }
  });

  it('a price move keeps the sheet and refreshes its estimate; the order stays the entered amount', async (t) => {
    const h = inlineTradingHarness();
    await h.mount(); t.after(h.close);
    await h.press(TEST_IDS.assetDetail.sellButton);
    await h.input(qty, '700');
    await h.press(order);
    const before = sheet(h);
    assert.match(before, /매도 금액/);
    h.ticker = { type: 'asset_ticker', assetId: 'bnb', priceLocal: '790', priceCurrency: 'USD', priceKrw: null,
      priceCapturedAt: new Date().toISOString(), priceEffectiveAt: new Date().toISOString(), freshnessAgeSeconds: 0 };
    await h.update();
    assert.equal(isOpen(h), true);
    assert.notEqual(sheet(h), before, 'the estimated quantity follows the price');
    await h.press(CONFIRM); await h.flush();
    assert.equal(h.requests[0].body.amount, '700');
  });

  it('what the form refuses meanwhile cannot be confirmed: the balance was spent elsewhere', async (t) => {
    const h = inlineTradingHarness();
    await h.mount(); t.after(h.close);
    await h.input(qty, '100');
    await h.press(order);
    assert.equal(h.node(CONFIRM).props.state, 'enabled');
    const stale = h.node(CONFIRM).props.onPress;
    h.usdBalance = '50'; h.usdReserved = '0';
    await h.update(); await h.flush();
    assert.equal(h.node(CONFIRM).props.state, 'disabled');
    assert.equal(textOf(h.node('order-confirm-blocked')), '잔액이 부족합니다.');
    await act(async () => stale()); await h.flush();
    assert.equal(h.requests.length, 0);
  });

  it('a limit order says it is a registration and what it reserves; LOC names the final close', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    h.method = 'limit';
    await h.mount(); t.after(h.close);
    await h.input(limitPrice, '69000'); await h.input(qty, '2');
    await h.press(order);
    assert.match(row(h, 'asset'), /삼성전자 · 005930/);
    assert.match(row(h, 'price'), /지정가 69,000원/);
    assert.match(row(h, 'quantity'), /2주/);
    assert.match(row(h, 'total'), /예상 예약금액 138,\d{3}원/);
    assert.match(sheet(h), /등록은 체결이 아니며/);
    await h.press(CONFIRM); await h.flush();
    assert.equal(h.requests[0].body.orderType, 'limit');
    assert.equal(h.requests[0].body.limitPrice, '69000');
    assert.equal(h.requests[0].body.quantity, '2');
  });

  it('a fractional market share keeps its quantity', async (t) => {
    const h = inlineTradingHarness();
    stock(h);
    await h.mount(); t.after(h.close);
    await h.input(qty, '0.5');
    await h.press(order);
    assert.match(row(h, 'quantity'), /0\.5주/);
    assert.match(row(h, 'total'), /원/);
    await h.press(CONFIRM); await h.flush();
    assert.equal(h.requests[0].body.quantity, '0.5');
  });

  it('an unknown result is re-checked as the same request, never asked as a new order; a refusal is asked again', async (t) => {
    const h = inlineTradingHarness();
    h.failure = new Error('connection lost');
    await h.mount(); t.after(h.close);
    await h.input(qty, '100');
    await h.press(order); await h.press(CONFIRM); await h.flush();
    assert.equal(h.requests.length, 2);
    await h.press(order); await h.flush();
    assert.equal(isOpen(h), false, 'the same request goes straight to the server');
    assert.deepEqual(h.requests[2], h.requests[1], 'same quote, same key');
    h.failure = { response: { status: 409, data: { error: { code: 'INSUFFICIENT_BALANCE' } } } };
    await h.press(order); await h.flush();
    const sent = h.requests.length;
    h.failure = null;
    await h.input(qty, '90');
    await h.press(order); await h.flush();
    assert.equal(isOpen(h), true, 'an edited order is a new one');
    assert.equal(h.requests.length, sent);
  });
});

describe('주문 확인 · conditional orders', () => {
  it('BUY: the trigger estimate is told apart from the registration, which reserves nothing', async (t) => {
    const h = inlineTradingHarness();
    h.conditionalList = buyList('general');
    h.method = 'conditional';
    await h.mount(); t.after(h.close);
    await h.input('conditional-trigger-price', '700');
    await h.input('conditional-size', '10');
    await h.press('conditional-submit'); await h.flush();
    assert.equal(h.requests.length, 0);
    assert.match(row(h, 'price'), /\$700 이하 도달/);
    assert.match(row(h, 'reserved'), /등록 시 예약금액 없음/);
    assert.match(row(h, 'total'), /발동 시 예상 주문금액 \$10/);
    assert.match(sheet(h), /감시 중에는 금액을 예약하지 않아요/);
    assert.equal(h.node(CONFIRM).props.label, '조건주문 등록 확인');
    await h.press(CANCEL);
    assert.equal(h.node('conditional-trigger-price').props.value, '700');
    await h.press('conditional-submit');
    const stale = h.node(CONFIRM).props.onPress;
    await h.input('conditional-size', '11');
    assert.equal(isOpen(h), false);
    await act(async () => stale());
    assert.equal(h.requests.length, 0);
    await h.press('conditional-submit'); await h.press(CONFIRM); await h.flush();
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].body.amount, '11');
  });

  it('SELL: the same step with its own words', async (t) => {
    const h = inlineTradingHarness();
    h.sellList = sellList('general');
    await h.mount(); t.after(h.close);
    await h.press(TEST_IDS.assetDetail.sellButton);
    await h.selectOrderType('conditional');
    await h.input('sell-condition-trigger-price', '800');
    await h.input('sell-condition-quantity', '1');
    await h.press('sell-intent-submit'); await h.flush();
    assert.equal(h.requests.length, 0);
    assert.match(row(h, 'price'), /매도 기준가 \$800 이상 도달/);
    assert.match(row(h, 'reserved'), /없음/);
    await h.press(CONFIRM); await h.flush();
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].body.triggerPrice, '800');
  });
});

describe('주문 확인 · futures entries', () => {
  for (const direction of ['long', 'short'] as const) it(`${direction} market: terms and margin first, one request after ${direction === 'long' ? '롱' : '숏'} 확인`, async (t) => {
    const h = futuresHarness(); await h.start(); t.after(h.close);
    await h.choose(direction === 'long' ? '롱(Long)' : '숏(Short)');
    await h.setLeverage(10);
    await h.amount('102');
    await h.press('futures-submit');
    assert.equal(h.requests.length, 0);
    assert.match(row(h, 'side'), direction === 'long' ? /롱\(Long\) 진입/ : /숏\(Short\) 진입/);
    assert.match(row(h, 'leverage'), /10x/);
    assert.match(row(h, 'amount'), /\$102/);
    assert.match(row(h, 'total'), /예상 증거금 \$10\.2/);
    assert.match(sheet(h), /격리/);
    assert.equal(h.node(CONFIRM).props.label, direction === 'long' ? '롱 확인' : '숏 확인');
    const stale = h.node(CONFIRM).props.onPress;
    await h.press(CANCEL);
    assert.equal(h.node('futures-amount').props.value, '102');
    await act(async () => stale()); await h.flush();
    assert.equal(h.requests.length, 0, 'a canceled sheet cannot send');
    await h.press('futures-submit');
    await h.amount('51');
    assert.equal(isOpen(h), false, 'another amount is asked again');
    await h.submit('futures-submit');
    assert.equal(h.requests.length, 1);
    assert.deepEqual([h.requests[0].body.direction, h.requests[0].body.leverage, h.requests[0].body.quantity], [direction, 10, '0.5']);
  });

  it('limit and 조건주문 entries ask once too; Cross shows no liquidation price', async (t) => {
    const h = futuresHarness(); await h.start(); t.after(h.close);
    await h.choose('교차(Cross)');
    await h.selectMethod('limit');
    await h.change('futures-limit-price', '100');
    await h.amount('100');
    await h.press('futures-limit-submit');
    assert.equal(h.requests.length, 0);
    assert.match(row(h, 'price'), /진입 지정가 \$100/);
    assert.match(sheet(h), /접수는 체결이 아니며/);
    assert.equal(h.node('order-confirm-liquidation') === undefined, true);
    await h.press(CONFIRM);
    assert.equal(h.requests.length, 1);

    await h.selectMethod('conditional');
    await h.change('futures-conditional-trigger-price', '110');
    await h.press('futures-conditional-submit');
    assert.equal(h.requests.length, 1);
    assert.match(row(h, 'reserved'), /등록 시 예약 담보 없음/);
    assert.match(row(h, 'total'), /발동 시 예상 증거금/);
    assert.equal(h.node(CONFIRM).props.label, '조건주문 등록 확인');
    await h.press(CONFIRM);
    assert.equal(h.requests.length, 2);
  });
});

describe('주문 확인 · the sheet itself', () => {
  it('leaving the screen drops the confirmation; coming back does not bring it back', () => {
    const { interactionHarness, React, act: actNow } = require('../../../test/interactionTestHarness.cjs');
    const { NavigationContext } = require('@react-navigation/core');
    const h = interactionHarness();
    h.native.BackHandler = { addEventListener: () => ({ remove() {} }) };
    h.native.Keyboard = { dismiss() {} };
    const mocks = { '../../hooks/useKeyboardCover': { useKeyboardCover: () => 0 } };
    const host = h.load('src/components/common/ScreenSheetHost.tsx', mocks);
    const sheet = h.load('src/components/common/InlineBottomSheet.tsx', { ...mocks, './ScreenSheetHost': host });
    const module = h.load('src/screens/order/OrderConfirmSheet.tsx', { ...mocks,
      '../../components/common/ScreenSheetHost': host, '../../components/common/InlineBottomSheet': sheet });
    const listeners: Record<string, () => void> = {};
    let focused = true;
    const navigation = { isFocused: () => focused, addListener: (type: string, listener: () => void) => { listeners[type] = listener; return () => {}; } };
    const move = (next: boolean) => actNow(() => { focused = next; listeners[next ? 'focus' : 'blur'](); });
    let sent = 0;
    let ask = () => {};
    function Form() {
      const confirm = module.useOrderConfirm();
      ask = () => actNow(() => confirm.ask('order-1'));
      return React.createElement(module.default, { confirm, signature: 'order-1', side: 'buy', title: '매수 주문 확인', rows: [], confirmLabel: '매수 확인',
        blockedReason: null, onConfirm: () => { sent += 1; } });
    }
    const renderer = h.render(React.createElement(NavigationContext.Provider, { value: navigation }, React.createElement(Form)));
    const button = () => renderer.root.findAll((node: any) => typeof node.type === 'string' && node.props.testID === CONFIRM)[0];
    ask();
    assert.equal(button() !== undefined, true);
    const stale = button().props.onPress;
    move(false);
    actNow(() => stale());
    move(true);
    assert.equal(button() === undefined, true);
    assert.equal(sent, 0);
    ask();
    actNow(() => button().props.onPress());
    assert.equal(sent, 1);
  });
});
