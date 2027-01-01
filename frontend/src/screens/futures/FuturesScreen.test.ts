import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
const { futuresHarness, deferred } = createRequire(import.meta.url)(
  "../../../test/futuresHarness.cjs",
);

const words = (node: any) => [node?.props.children].flat(Infinity).filter((part: unknown) => typeof part === 'string').join('');
// Every text inside a node (the book's current-price row is a View of Texts).
const allText = (node: any) => node ? node.findAll((n: any) => n.type === 'Text').map(words).join(' ') : '';
// Open = the sheet takes touches; this harness's motion never ends, so a closing sheet stays drawn without them.
const sheetOpen = (h: any) => h.node('futures-close-sheet')?.props.pointerEvents === 'auto';

for (const mode of ['ENABLED', 'REDUCE_ONLY', 'DISABLED']) test(`${mode}: the card pairs 익절/손절 설정 with 포지션 종료, whose sheet (never the trade form) follows the capability`, async t => {
  const h = futuresHarness({ position: true, mode });
  await h.start(); t.after(h.close);
  const form = h.node('futures-submit').props.label;
  await h.amount('51');
  // The positions are on the 포지션 tab (2026-12-24).
  await h.view('positions');
  const card = 'futures-position-A:position';
  // No 포지션 증가 / 포지션 감소 shortcuts and no 누적 실현 손익 box: two actions, side by side.
  for (const removed of ['increase', 'reduce', 'realized']) assert.equal(h.node(`${card}-${removed}`) === undefined, true, removed);
  const tpSl = h.node(`${card}-protection`), close = h.node(`${card}-close`);
  assert.deepEqual([tpSl.props.label, close.props.label], ['익절/손절 설정', '포지션 종료']);
  const rowStyle = Object.assign({}, ...[close.parent.props.style].flat(Infinity).filter(Boolean));
  assert.equal(tpSl.parent === close.parent && rowStyle.flexDirection === 'row', true, 'one row');
  assert.deepEqual([tpSl.props.style, close.props.style].map((style: any) => [style.flexGrow, style.flexBasis]), [[1, 0], [1, 0]], 'equal halves');
  assert.equal(tpSl.props.state ?? 'enabled', 'enabled');
  assert.equal(close.props.state, mode === 'DISABLED' ? 'disabled' : 'enabled');
  if (mode === 'DISABLED') return;
  await h.press(`${card}-close`);
  assert.equal(sheetOpen(h), true);
  assert.equal(h.keyboardDismissals >= 1, true, 'the form\'s keyboard goes down under the sheet');
  assert.equal(h.requests.length, 0);
  assert.deepEqual(h.navigation, []);
  await h.press('futures-close-sheet-close');
  await h.view('order');
  assert.equal(h.node('futures-submit').props.label, form, 'the trade form is left as it was');
  assert.equal(h.node('futures-amount').props.value, '51');
});

test('the card shows the side as an L box and the estimated closing fee where 보유 수량 was; no 격리 담보 or 유지 증거금 + 종료 수수료', async t => {
  for (const [direction, letter, spoken] of [['long', 'L', '롱(Long)'], ['short', 'S', '숏(Short)']]) {
    const h = futuresHarness({ position: true, direction });
    await h.start(); t.after(h.close);
    await h.view('positions');
    const card = h.node('futures-position-A:position');
    const badge = h.node('futures-position-A:position-direction');
    assert.deepEqual([badge.props.accessibilityLabel, words(badge.findAll((n: any) => n.type === 'Text')[0])], [spoken, letter]);
    const text = JSON.stringify(card.findAll((n: any) => n.type === 'Text').map((n: any) => words(n)));
    assert.equal(/LONG|SHORT/.test(text), false, direction);
    // 수익률 and 평가 기준가 (2026-11-06): the same ROI and Mark Price, in Korean.
    for (const label of ['수익률', '포지션 규모', '기준 초기 증거금', '예상 종료 수수료', '평균 진입가', '평가 기준가', '예상 청산가'])
      assert.equal(text.includes(label), true, label);
    // 3×2 figures on a phone: 규모 · 증거금 · 수수료 / 진입가 · 평가 기준가 · 청산가.
    const widths = card.findAll((n: any) => typeof n.type === 'string' && n.props.style && [n.props.style].flat(Infinity)
      .some((style: any) => style?.width === '30%')).length;
    assert.equal(widths, 6, 'six figures in three columns');
    for (const label of ['보유 수량', '격리 담보', '유지 증거금 + 종료 수수료', '누적 실현 손익', 'ROI', 'Mark Price'])
      assert.equal(text.includes(label), false, label);
    // The server's estimate for closing the whole position on Mark (fixture: 0.2).
    assert.equal(words(h.node('futures-position-A:position-fee')), '$0.2');
  }
  const stale = futuresHarness({ position: true, stale: true });
  await stale.start(); t.after(stale.close);
  await stale.view('positions');
  assert.equal(words(stale.node('futures-position-A:position-fee')), '-', 'no fee estimate without a fresh Mark');
});

test('the card 익절/손절 설정 opens that position\'s sheet; an existing OCO group shows there with its cancel and blocks new settings', async t => {
  const h = futuresHarness({ position: true, protectionEnabled: true });
  // A whole-position group registered before 2026-10-16 on this lifetime.
  h.protectionOptions = { active: true, positionId: 'A:position' };
  await h.start(); t.after(h.close);
  await h.view('positions');
  const card = 'futures-position-A:position-protection';
  assert.equal(h.node(card).props.label, '익절/손절 설정');
  assert.equal(h.node('tp-sl-futures-position') === undefined, true);
  await h.press(card);
  assert.equal(h.orderType(), '시장가', 'the trade form keeps its method');
  assert.equal(h.node('tp-sl-futures-position') !== undefined, true, 'the position sheet is open');
  assert.equal(h.node('tp-sl-legacy-oco') !== undefined, true, 'the existing OCO group is shown');
  assert.equal(h.node('tp-sl-legacy-oco-cancel').props.label, '기존 TP/SL(OCO) 취소');
  assert.match(words(h.node('tp-sl-blocked')), /기존 TP\/SL\(OCO\) 보호가 있어 함께 설정할 수 없어요/);
  assert.equal(h.node('tp-sl-take-profit-toggle').props.disabled, true, 'no new setting next to the group');
  assert.equal(h.node('tp-sl-submit').props.state, 'disabled');
  assert.equal(h.node('futures-conditional-fields') === undefined, true, '손절가/익절가 is not a new-position 조건주문');
  assert.equal(h.requests.length, 0);
  await h.press('tp-sl-legacy-oco-cancel');
  assert.equal(h.requests.length, 1);
  assert.match(h.requests[0].path, /^\/trading-accounts\/A\/protections\/[^/]+\/cancel$/);
});

test('a Long position registers independent partial 손절가/익절가 on Futures Last: shares become contract quantities to reduce', async t => {
  const h = futuresHarness({ position: true });
  await h.start(); t.after(h.close);
  await h.view('positions');
  await h.press('futures-position-A:position-protection');
  // The position sheets' shared top, as 포지션 종료: contract with its L box and margin, 진입가, Mark Price.
  const summary = h.node('tp-sl-summary');
  assert.equal(h.node('tp-sl-summary-direction').props.accessibilityLabel, '롱(Long)');
  assert.deepEqual(['name', 'entry', 'mark'].map((id) => words(h.node(`tp-sl-summary-${id}`))), ['비트코인', '$100', '$101']);
  assert.equal(summary.findAll((n: any) => n.type === 'Text').some((n: any) => /^(Long|LONG)\b/.test(words(n))), false);
  assert.match(words(h.node('tp-sl-position')), /포지션 수량 2 BTC/);
  await h.press('tp-sl-take-profit-toggle');
  await h.change('tp-sl-take-profit-trigger-price', '110');
  await h.press('tp-sl-take-profit-ratio-25');
  assert.match(words(h.node('tp-sl-take-profit-quantity')), /^감소 수량 0\.5 BTC/);
  await h.press('tp-sl-stop-loss-toggle');
  await h.change('tp-sl-stop-loss-trigger-price', '95');
  await h.press('tp-sl-stop-loss-ratio-100');
  assert.match(words(h.node('tp-sl-stop-loss-quantity')), /^감소 수량 2 BTC/);
  assert.equal(h.node('tp-sl-take-profit-warning') === undefined && h.node('tp-sl-stop-loss-warning') === undefined, true);
  await h.press('tp-sl-submit');
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].path, '/trading-accounts/A/futures/tp-sl-settings');
  assert.deepEqual({ ...h.requests[0].body, idempotencyKey: '<key>' }, {
    positionId: 'A:position', takeProfit: { triggerPrice: '110', quantity: '0.5' }, stopLoss: { triggerPrice: '95', quantity: '2' }, idempotencyKey: '<key>',
  });
  assert.match(h.requests[0].body.idempotencyKey, /^futures_tp_sl_/);
  assert.equal(words(h.node('tp-sl-registered')), '익절가와 손절가를 등록했어요.');
  // Nothing opened, increased or flipped the position: the only request was the settings.
  assert.equal(h.requests.some((r: { path: string }) => r.path.endsWith('/execute')), false);
});

test('a Short position watches the other sides: a take-profit above Futures Last is flagged as already reached', async t => {
  const h = futuresHarness({ position: true, direction: 'short' });
  await h.start(); t.after(h.close);
  await h.view('positions');
  await h.press('futures-position-A:position-protection');
  await h.press('tp-sl-take-profit-toggle');
  assert.equal(h.node('tp-sl-take-profit-trigger-price').props.placeholder, '현재가보다 낮은 가격');
  await h.change('tp-sl-take-profit-trigger-price', '110');
  await h.press('tp-sl-take-profit-ratio-50');
  assert.match(words(h.node('tp-sl-take-profit-warning')), /이미 이 가격에 도달/);
  await h.change('tp-sl-take-profit-trigger-price', '90');
  assert.equal(h.node('tp-sl-take-profit-warning') === undefined, true);
  await h.press('tp-sl-stop-loss-toggle');
  assert.equal(h.node('tp-sl-stop-loss-trigger-price').props.placeholder, '현재가보다 높은 가격');
});

test('주문방식 starts at 시장가 and offers only 시장가, 지정가 and 조건주문, with or without a position held', async t => {
  const methods = (h: any) => ['market', 'limit', 'conditional', 'loc', 'protection'].filter(m => h.node(`order-method-${m}`) !== undefined);
  const flat = futuresHarness({ protectionEnabled: true });
  await flat.start(); t.after(flat.close);
  assert.equal(flat.orderType(), '시장가');
  assert.equal(flat.node('order-type-select').props.accessibilityLabel, '주문방식 시장가');
  await flat.press('order-type-select');
  assert.deepEqual(methods(flat), ['market', 'limit', 'conditional']);
  assert.equal(flat.node('order-method-conditional').props.disabled, false);
  await flat.press('order-method-conditional');
  assert.equal(flat.orderType(), '조건주문');
  assert.equal(flat.node('futures-conditional-trigger-price').props.value, '');
  assert.equal(flat.node('futures-submit') === undefined, true, 'a conditional entry registers through its own form');
  const tradeCardPanels = flat.node('futures-trade').findAll((n: any) => typeof n.type === 'string' && n.props.testID === 'protection-panel').length;
  assert.equal(tradeCardPanels, 0, 'a 조건주문 is not position TP/SL');
  await flat.selectMethod('limit');
  assert.equal(flat.orderType(), '지정가');
  assert.equal(flat.node('futures-limit-price').props.value, '');
  assert.equal(flat.node('futures-submit') === undefined, true, 'the limit entry submits through its own form');
  // Two-way (2026-11-06): a held position no longer limits the methods — an
  // order of its direction adds to it.
  const held = futuresHarness({ position: true, protectionEnabled: true });
  await held.start(); t.after(held.close);
  assert.equal(held.orderType(), '시장가');
  await held.press('order-type-select');
  assert.deepEqual(methods(held), ['market', 'limit', 'conditional']);
  assert.equal(held.node('order-method-limit').props.disabled, false);
  assert.equal(held.node('order-method-conditional').props.disabled, false);
  await held.press('order-method-limit');
  assert.equal(held.orderType(), '지정가');
  assert.equal(held.node('futures-method-unavailable') === undefined, true);
  assert.equal(held.requests.length + flat.requests.length, 0);
});

test('a contract change starts at 시장가 with the entry draft cleared', async t => {
  const h = futuresHarness({ futuresOnly: true });
  await h.start(); t.after(h.close);
  await h.selectMethod('limit');
  await h.change('futures-limit-price', '100');
  await h.amount('100');
  await h.selectInstrument('hype');
  assert.equal(h.orderType(), '시장가');
  assert.equal(h.node('futures-amount').props.value, '', 'another contract never inherits the amount');
  assert.equal(h.node('futures-limit-price') === undefined, true);
  await h.selectMethod('limit');
  assert.equal(h.node('futures-limit-price').props.value, '');
  assert.equal(h.requests.length, 0);
});

test('포지션 종료 sends the existing close of the whole captured quantity from its sheet, then shows its result over the refreshed positions', async t => {
  const h = futuresHarness({ position: true });
  await h.start(); t.after(h.close);
  await h.amount('51');
  await h.view('positions');
  await h.press('futures-position-A:position-close');
  assert.equal(h.requests.length, 0);
  h.options.position = false;
  await h.press('futures-close-submit');
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].path, '/trading-accounts/A/futures/execute');
  assert.deepEqual([h.requests[0].body.operation, h.requests[0].body.quantity, h.requests[0].body.positionId], ['close', '2', 'A:position']);
  assert.equal(sheetOpen(h), false, 'the sheet closes on its fill');
  assert.equal(words(h.node('futures-closed-title')), '포지션을 종료했어요');
  assert.deepEqual(h.resultReads, ['A:execution:execution-1'], 'the server reads that very fill back');
  assert.equal(h.node('futures-order-notice') === undefined, true, 'the trade form says nothing');
  assert.equal(h.node('futures-amount').props.value, '51', 'the trade form keeps its draft');
  assert.equal(h.node('futures-position-A:position') === undefined, true);
  assert.equal(h.invalidations.some(key => key.includes('A') && key.includes('futures')), true);
  assert.equal(h.reads.filter(path => path.endsWith('/futures/positions')).length >= 2, true);
});
test("Reduce/Close accepts a quiet market's re-confirmed older Futures Last trade", async (t) => {
  const h = futuresHarness({ position: true, stale: true, oldReference: true });
  await h.start();
  t.after(h.close);
  // The book beside the form keeps showing the contract's Last.
  assert.equal(allText(h.node("futures-order-book-last")).includes("$102"), true);
  // A close is the position card's 포지션 종료 (the trade form only enters).
  await h.view("positions");
  await h.press("futures-position-A:position-close");
  assert.equal(h.node("futures-close-submit").props.state, "enabled");
  await h.press("futures-close-submit");
  assert.equal(h.requests[0].body.operation, "close");
});
test("a Futures Last trade older than 60 seconds is not shown or executable", async (t) => {
  const h = futuresHarness({ position: true, stale: true, expiredReference: true });
  await h.start();
  t.after(h.close);
  assert.match(h.text(), /시세 확인 불가/);
  await h.view("positions");
  await h.press("futures-position-A:position-close");
  assert.equal(h.node("futures-close-submit").props.state, "disabled");
  assert.equal(h.requests.length, 0);
});
for (const accountId of ["A", "B"])
  for (const direction of ["롱(Long)", "숏(Short)"])
    for (const marginMode of ["격리(Isolated)", "교차(Cross)"])
      for (const leverage of [1, 37, 100])
        test(`${accountId} ${direction} ${marginMode} ${leverage}x opens through account API`, async (t) => {
          // Mark = Last: no entry starts under maintenance (the Mark check has its own test).
          const h = futuresHarness({ accountId, markPrice: "102" });
          await h.start();
          t.after(h.close);
          await h.choose(direction);
          await h.choose(marginMode);
          await h.setLeverage(leverage);
          assert.equal(h.leverage(), `${leverage}x`);
          // $127.50 at Futures Last 102 is 1.25 contracts.
          await h.amount("127.5");
          assert.equal(h.node("futures-submit").props.state, "enabled");
          await h.submit("futures-submit");
          assert.equal(h.requests.length, 1);
          const request = h.requests[0];
          assert.equal(
            request.path,
            `/trading-accounts/${accountId}/futures/execute`,
          );
          assert.equal(
            request.body.direction,
            direction.startsWith("롱") ? "long" : "short",
          );
          assert.equal(
            request.body.marginMode,
            marginMode.startsWith("격리") ? "isolated" : "cross",
          );
          assert.equal(request.body.leverage, leverage);
          assert.equal(request.body.quantity, "1.25");
          assert.match(h.text(), /체결 완료/);
          assert.ok(
            h.invalidations.some(
              (key) => key.includes(accountId) && key.includes("wallets"),
            ),
          );
        });
for (const marginMode of ["isolated", "cross"]) {
  test(`increase of a held short follows its direction, leverage and ${marginMode}`, async (t) => {
    const h = futuresHarness({ position: true, direction: "short", marginMode, leverage: 37 });
    await h.start();
    t.after(h.close);
    // The form keeps 롱/숏, margin mode and leverage; on the short side it
    // shows the short's own terms (followed, never forced).
    await h.choose("숏(Short)");
    assert.equal(h.leverage(), "37x");
    assert.match(words(h.node("futures-position-add-hint")), /보유 숏 포지션에 추가/);
    await h.amount("51");
    await h.submit("futures-submit");
    assert.deepEqual(
      [h.requests[0].body.operation, h.requests[0].body.positionId, h.requests[0].body.direction, h.requests[0].body.leverage, h.requests[0].body.marginMode],
      ["increase", "A:position", "short", 37, marginMode],
    );
    assert.equal(h.requests[0].body.fromLeverage, undefined, "the same leverage changes nothing");
    assert.equal(h.requests[0].body.quantity, "0.5");
  });
  for (const op of ["reduce", "close"])
    test(`${op} of a held short goes through 포지션 종료 with its lifetime terms (${marginMode})`, async (t) => {
      const h = futuresHarness({ position: true, direction: "short", marginMode, leverage: 37 });
      await h.start();
      t.after(h.close);
      assert.equal(h.node("futures-operation") === undefined, true, "no 수량 감소/전량 종료 in the trade form");
      await h.view("positions");
      await h.press("futures-position-A:position-close");
      if (op === "reduce") await h.press("futures-close-amount-ratio-25");
      await h.press("futures-close-submit");
      assert.deepEqual(
        [h.requests[0].body.operation, h.requests[0].body.direction, h.requests[0].body.leverage, h.requests[0].body.marginMode],
        [op, "short", 37, marginMode],
      );
      assert.equal(h.requests[0].body.quantity, op === "close" ? "2" : "0.5");
    });
}
for (const mode of ["ENABLED", "REDUCE_ONLY", "DISABLED"])
  test(`${mode} follows server capability and stale Mark still permits reduction`, async (t) => {
    const h = futuresHarness({ position: true, stale: true, mode });
    await h.start();
    t.after(h.close);
    await h.amount("51");
    // No add without a fresh 평가 기준가 (the card says so too).
    assert.equal(h.node("futures-submit").props.state, "disabled");
    await h.view("positions");
    assert.match(h.text(), /평가 기준가 확인 불가/);
    assert.doesNotMatch(h.text(), /99\.5/);
    if (mode === "DISABLED") {
      assert.equal(h.node("futures-position-A:position-close").props.state, "disabled", "no close without the capability");
      return;
    }
    await h.press("futures-position-A:position-close");
    assert.equal(h.node("futures-close-submit").props.state, "enabled");
    await h.press("futures-close-amount-ratio-25");
    assert.equal(h.node("futures-close-submit").props.state, "enabled");
  });
test("uncertain execution retries its committed idempotency key; duplicate clicks submit once", async (t) => {
  const h = futuresHarness();
  await h.start();
  t.after(h.close);
  await h.amount("102");
  h.failure = new Error("network");
  h.gate = deferred();
  await h.submit("futures-submit");
  await h.submit("futures-submit");
  assert.equal(h.requests.length, 1);
  h.gate.resolve();
  await h.flush();
  h.gate = null;
  h.failure = null;
  await h.press("futures-retry");
  assert.deepEqual(h.requests[1], h.requests[0]);
  assert.match(h.text(), /체결 완료/);
});
test("route-bound account and scope epoch suppress a late A mutation after A→B→A", async (t) => {
  const h = futuresHarness();
  await h.start();
  t.after(h.close);
  await h.amount("102");
  h.gate = deferred();
  await h.submit("futures-submit");
  h.accountId = "B";
  await h.update();
  assert.match(h.text(), /선택한 계정이 변경/);
  h.accountId = "A";
  await h.update();
  h.gate.resolve();
  await h.flush();
  assert.doesNotMatch(h.text(), /체결 완료/);
  assert.ok(
    h.invalidations
      .filter((key) => key[0] === "tradingAccount")
      .every((key) => !key.includes("B")),
  );
});
test("logout/login generation suppresses old success and cache invalidation", async (t) => {
  const h = futuresHarness();
  await h.start();
  t.after(h.close);
  await h.amount("102");
  h.gate = deferred();
  await h.submit("futures-submit");
  h.session++;
  h.gate.resolve();
  await h.flush();
  assert.doesNotMatch(h.text(), /체결 완료/);
  assert.equal(h.invalidations.length, 0);
});
test("scope mismatch and failed refresh hide financial data", async (t) => {
  const h = futuresHarness();
  h.wrongScope = "B";
  await h.start();
  t.after(h.close);
  assert.match(h.text(), /불러오지 못했습니다/);
  assert.equal(h.node("futures-submit") === undefined, true);
});

test("uncertain open replays the original command after poll shows a position and mode becomes DISABLED", async (t) => {
  const h = futuresHarness();
  await h.start();
  t.after(h.close);
  await h.amount("102");
  h.failure = new Error("lost response");
  await h.submit("futures-submit");
  h.options.position = true;
  h.options.mode = "DISABLED";
  await h.client.invalidateQueries();
  await h.flush();
  assert.equal(h.node("futures-submit").props.state, "disabled");
  h.failure = null;
  await h.press("futures-retry");
  assert.deepEqual(h.requests[1], h.requests[0]);
  assert.equal(h.requests[1].body.operation, "open");
});

test("opening with no free collateral is refused on press; reduce and unknown collateral are not", async (t) => {
  const h = futuresHarness({ freeCollateral: "0.00000000" });
  await h.start();
  t.after(h.close);
  await h.amount("102");
  assert.equal(h.node("futures-submit").props.state, "enabled");
  await h.submit("futures-submit");
  assert.equal(h.requests.length, 0);
  assert.equal(h.node("futures-order-notice")?.props.children, "사용 가능한 담보가 부족합니다. 주문 금액이나 레버리지를 조정해주세요.");
  assert.equal(h.node("futures-submit").props.state, "enabled");
  await h.submit("futures-submit");
  assert.equal(h.requests.length, 0, "the server is never asked for a certain rejection");
  const unknown = futuresHarness({ freeCollateral: null });
  await unknown.start();
  t.after(unknown.close);
  await unknown.amount("102");
  assert.equal(unknown.node("futures-collateral-insufficient") === undefined, true, "unknown never counts as short");
  const reducing = futuresHarness({ position: true, freeCollateral: "0.00000000" });
  await reducing.start();
  t.after(reducing.close);
  await reducing.view("positions");
  await reducing.press("futures-position-A:position-close");
  await reducing.press("futures-close-amount-ratio-25");
  assert.equal(reducing.node("futures-close-submit").props.state, "enabled", "risk reduction needs no new collateral");
});

test("the fixed header shows the contract, its Futures Last (never Mark) and the chart; no subtitle, wallet card or 기록 view", async (t) => {
  const h = futuresHarness({ position: true });
  await h.start();
  t.after(h.close);
  const text = h.text();
  assert.equal(/USD 가상 무기한 계약|선물 Last 거래 기준|평가\/청산 기준/.test(text), false);
  // 2026-12-24: the price is in the fixed header — the Futures Last (102), never the Mark (101).
  assert.equal(words(h.node("futures-header-last")), "$102");
  assert.equal(words(h.node("futures-header-last-label")), "선물 Last · USD");
  assert.equal(h.node("futures-prices") === undefined && h.node("futures-last-price") === undefined && h.node("futures-mark-price") === undefined, true);
  assert.equal(/"Mark"/.test(text), false);
  assert.equal(allText(h.node("futures-order-book-last")).includes("$102"), true, "the book's current price stays");
  assert.equal(h.node("futures-open-chart") !== undefined, true);
  assert.equal(h.node("futures-wallet") === undefined, true, "the futures wallet card is gone");
  // The footer: 가용 증거금 · 예상 증거금 · 예상 청산가 over the one main button.
  assert.equal(words(h.node("futures-available-collateral-value")), "$9,995");
  assert.deepEqual(["futures-footer-margin", "futures-footer-liquidation"].map((id) => words(h.node(`${id}-value`))), ["-", "-"], "no amount yet");
  assert.equal(h.node("futures-footer") !== undefined, true);
  // 주문 · 포지션 · 대기, no counts; the records moved to the central 거래 내역.
  assert.deepEqual(["order", "positions", "pending"].map((tab) => words(h.node(`futures-tab-${tab}`).findAll((n: any) => n.type === "Text")[0])), ["주문", "포지션", "대기"]);
  assert.equal(h.node("futures-view-history") === undefined && h.node("futures-lists-view") === undefined, true);
  assert.equal(h.node("futures-position-A:position") === undefined, true, "positions wait for their tab");
  await h.view("positions");
  assert.equal(h.node("futures-footer") === undefined, true, "no footer off the 주문 tab");
  assert.equal(h.node("futures-cross") === undefined, true, "isolated: no Cross card");
  assert.equal(h.node("futures-position-A:position") !== undefined, true);
  assert.equal(h.node("futures-position-A:position-protection") !== undefined, true, "익절/손절 설정 stays");
});

test("a Cross position keeps its shared-collateral risk card", async (t) => {
  const h = futuresHarness({ position: true, marginMode: "cross" });
  await h.start();
  t.after(h.close);
  await h.view("positions");
  assert.equal(h.node("futures-cross") !== undefined, true);
  assert.equal(/청산 여유/.test(h.text()), true);
  // No individual liquidation price is made up for a Cross position.
  assert.equal(words(h.node("futures-position-A:position-liquidation")), "해당 없음");
});

/** Advance the device clock without a new read (the screen re-renders each second). */
async function deviceClockPlus(h: any, t: any, ms: number) {
  const real = Date.now;
  Date.now = () => real() + ms;
  t.after(() => { Date.now = real; });
  await h.update();
}

for (const [label, offset] of [["2 s ahead of", -2000], ["1.5 s behind", 1500]] as const)
  test(`a device clock ${label} the server keeps a fresh Mark fresh between reads`, async (t) => {
    const h = futuresHarness({ serverClockOffsetMs: offset, markPrice: "102" });
    await h.start();
    t.after(h.close);
    // 2.1 s without a new read: on the device clock a device 2 s ahead sees this
    // Mark 5.1 s old; on the read's server clock it is 3.1 s (still fresh).
    await deviceClockPlus(h, t, 2100);
    assert.equal(/Mark가 없거나 오래되었습니다/.test(h.text()), false);
    assert.equal(h.node("futures-mark-notice") === undefined, true);
    await h.amount("51");
    assert.equal(h.node("futures-submit").props.state, "enabled");
  });

/** A device clock only the test moves (frozen otherwise, so a host clock step cannot shift it). */
function deviceClock(t: any) {
  const real = Date.now;
  const base = real();
  let offset = 0;
  Date.now = () => base + offset;
  t.after(() => { Date.now = real; });
  return {
    /** The screen in front for `ms`, re-rendering at least every 2 s (no read arrives). */
    watch: async (h: any, ms: number) => {
      for (let left = ms; left > 0; left -= 2000) { offset += Math.min(2000, left); await h.update(); }
    },
    /** Time passing in one step, as when the app was in the background. */
    jump: async (h: any, ms: number) => { offset += ms; await h.update(); },
    reset: () => { offset = 0; },
  };
}
const MARK_DIAGNOSIS = "Mark가 없거나 오래되었습니다. Open/Increase는 제한되며, 현재가가 유효하면 Reduce/Close를 요청할 수 있습니다.";
const MEMBER_NOTICE = "가격 확인이 지연되어 신규 진입과 추가 주문이 잠시 제한될 수 있습니다.";
// The screen no longer shows the Mark itself (2026-11-06); what it says about a missing one stays.
const markSays = (h: any) => ({
  diagnosis: h.node("futures-mark-diagnostic") ? words(h.node("futures-mark-diagnostic")).replace(/\s+/g, " ") : null,
  notice: h.node("futures-mark-notice") ? words(h.node("futures-mark-notice")) : null,
});
const MARK_REASON = "평가 기준가를 확인할 수 없어 주문 가능 금액을 계산할 수 없습니다.";

test("a member is not told about a short Mark gap, gets a short notice once it lasts, and Open stays blocked throughout", async (t) => {
  const h = futuresHarness({ serverClockOffsetMs: -2000, stale: true });
  await h.start();
  t.after(h.close);
  const clock = deviceClock(t);
  await h.amount("51");
  // Just missing: being checked; no diagnosis or notice, but Open is blocked at once.
  assert.deepEqual(markSays(h), { diagnosis: null, notice: null });
  assert.equal(h.node("futures-submit").props.state, "disabled");
  assert.equal(words(h.node("futures-ratio-reason")), "가격을 확인하는 중입니다.");
  await clock.watch(h, 8000);
  assert.deepEqual(markSays(h), { diagnosis: null, notice: null }, "8 s is still a short gap");
  // 10 s watched without a Mark: a short, plain notice (no Mark/Open/Reduce jargon).
  await clock.watch(h, 2000);
  assert.deepEqual(markSays(h), { diagnosis: null, notice: MEMBER_NOTICE });
  assert.equal(h.node("futures-submit").props.state, "disabled", "the notice changes nothing about what may be ordered");
  assert.equal(words(h.node("futures-ratio-reason")), MARK_REASON);
  // A fresh Mark ends it at once; a new gap starts quiet again (no flapping notice).
  h.options.stale = false;
  await h.client.refetchQueries();
  await h.flush();
  assert.deepEqual(markSays(h), { diagnosis: null, notice: null });
  assert.equal(h.node("futures-submit").props.state, "enabled");
  h.options.stale = true;
  await h.client.refetchQueries();
  await h.flush();
  assert.deepEqual(markSays(h), { diagnosis: null, notice: null });
  assert.equal(h.node("futures-submit").props.state, "disabled");
});

test("an admin sees the existing Mark diagnosis at once, with its diagnostic facts and the same restriction", async (t) => {
  const h = futuresHarness({ serverClockOffsetMs: -2000, stale: true, diagnostics: true });
  await h.start();
  t.after(h.close);
  await h.amount("51");
  assert.deepEqual(markSays(h), { diagnosis: MARK_DIAGNOSIS, notice: null });
  assert.equal(h.node("admin-diagnostic-panel") === undefined, false, "the admin-only diagnostic facts");
  assert.equal(words(h.node("futures-ratio-reason")), MARK_REASON);
  assert.equal(h.node("futures-submit").props.state, "disabled");
  // A member with the same data sees neither the diagnosis nor its facts.
  const member = futuresHarness({ serverClockOffsetMs: -2000, stale: true, diagnostics: true, role: "user" });
  await member.start();
  t.after(member.close);
  assert.deepEqual(markSays(member), { diagnosis: null, notice: null });
  assert.equal(member.node("admin-diagnostic-panel") === undefined, true);
});

test("reads that stop age the Mark out: Open is blocked at once, a member sees it being checked, an admin the diagnosis", async (t) => {
  const clock = deviceClock(t);
  for (const role of ["user", "admin"]) {
    clock.reset();
    const h = futuresHarness({ serverClockOffsetMs: -2000, markPrice: "102", role });
    await h.start();
    t.after(h.close);
    await h.amount("51");
    assert.equal(h.node("futures-submit").props.state, "enabled", role);
    // 4.5 s without a read: the Mark is 5.5 s old on the server clock.
    await clock.watch(h, 4500);
    assert.equal(h.node("futures-submit").props.state, "disabled", role);
    assert.deepEqual(markSays(h), role === "admin"
      ? { diagnosis: MARK_DIAGNOSIS, notice: null }
      : { diagnosis: null, notice: null }, role);
    // The next read recovers it.
    await h.client.refetchQueries();
    await h.flush();
    assert.deepEqual(markSays(h), { diagnosis: null, notice: null }, role);
    assert.equal(h.node("futures-submit").props.state, "enabled", role);
  }
});

test("time the screen was not watching (the chart in front, the app in the background) never counts toward the notice", async (t) => {
  const h = futuresHarness({ serverClockOffsetMs: -2000, markPrice: "102" });
  await h.start();
  t.after(h.close);
  const clock = deviceClock(t);
  // The full-screen chart in front for 30 s: no reads here, the Mark ages out meanwhile.
  h.focused = false;
  await clock.watch(h, 30_000);
  // Back in front, before the first read answers: being checked, not a lasting gap.
  h.readGate = deferred();
  h.focused = true;
  await h.update();
  assert.deepEqual(markSays(h), { diagnosis: null, notice: null });
  // The app in the background for 20 s (one silent jump): still not watched.
  await clock.jump(h, 20_000);
  assert.deepEqual(markSays(h), { diagnosis: null, notice: null });
  // Watched for 10 s with still no Mark: now it is a lasting gap.
  await clock.watch(h, 10_000);
  assert.equal(markSays(h).notice, MEMBER_NOTICE);
  await h.amount("51");
  assert.equal(h.node("futures-submit").props.state, "disabled");
  h.readGate.resolve();
  h.readGate = null;
  await h.client.refetchQueries();
  await h.flush();
  assert.deepEqual(markSays(h), { diagnosis: null, notice: null });
});

test("the 선물 지갑 준비 guide step points at the footer's 가용 증거금 now that the wallet card is gone", async (t) => {
  const guide = createRequire(import.meta.url)("../../features/quest/questGuideBridge.ts");
  const { TRADING_GUIDE_STEPS } = createRequire(import.meta.url)("../../features/quest/tradingGuideSteps.ts");
  const h = futuresHarness();
  await h.start();
  t.after(h.close);
  const available = h.node("futures-available-collateral");
  assert.equal(available.props.ref === guide.questGuideTarget("futures-funding"), true);
  const step = (Object.values(TRADING_GUIDE_STEPS).flat() as Array<{ target: string; title: string; body: string }>).find((item) => item.target === "futures-funding")!;
  assert.equal(step.title, "선물 지갑 준비");
  assert.equal(/가용 증거금/.test(step.body) && /지갑 탭에서 USD를 이체/.test(step.body), true);
});

test("the header's 전일대비 is the detail's: this contract's fresh Futures Last against its settled previous UTC day close", async (t) => {
  const order = futuresHarness();
  await order.start();
  t.after(order.close);
  const detail = futuresHarness({ screen: "detail" });
  await detail.start();
  t.after(detail.close);
  // The header's line is 전일대비 then the colored rate (a nested span); the detail's one line.
  const line = (node: any): string => typeof node === "string" ? node : (node?.children ?? []).map(line).join("");
  // The fixture's previous UTC day closed at 101; Futures Last is 102 (Mark 101 never counts).
  assert.equal(line(order.node("futures-day-change")), "전일대비 +0.99%");
  assert.equal(line(order.node("futures-day-change")), line(detail.node("futures-day-change")));
  assert.equal(order.node("futures-day-change").props.accessibilityLabel, "전일대비 +0.99%");
  assert.deepEqual((order.candleWindows ?? []).filter((read: string) => read.startsWith("btc:")), ["btc:1d:1y:2"]);
  // Without a fresh Last: no price and no change (never 0%).
  const expired = futuresHarness({ expiredReference: true });
  await expired.start();
  t.after(expired.close);
  assert.equal(words(expired.node("futures-header-last")), "시세 확인 불가");
  assert.equal(line(expired.node("futures-day-change")), "전일대비 -");
});

test("tabs keep the form: 포지션 and 대기 hide the book (no subscription) and the footer; back on 주문 the draft is there", async (t) => {
  const h = futuresHarness({ position: true });
  await h.start();
  t.after(h.close);
  await h.amount("51");
  assert.equal(h.orderBookRequests.at(-1).enabled, true);
  await h.view("pending");
  assert.equal(h.orderBookRequests.at(-1).enabled, false, "no book off the 주문 tab");
  assert.equal(h.node("futures-footer") === undefined, true);
  assert.equal(h.node("futures-order-book-toggle").props.disabled, true, "the toggle waits for the 주문 tab");
  assert.equal(h.node("futures-tab-pending").props.accessibilityState.selected, true);
  // Futures orders only on this screen's 대기.
  assert.equal(h.reads.some((path: string) => path.includes("/futures/limit-orders")), true);
  await h.view("positions");
  assert.equal(h.node("futures-position-A:position") !== undefined, true);
  await h.view("order");
  assert.equal(h.node("futures-amount").props.value, "51", "the draft survives the tabs");
  assert.equal(h.node("futures-footer") !== undefined, true);
  assert.equal(h.orderBookRequests.at(-1).enabled, true);
  assert.equal(h.requests.length, 0);
});

test("this contract's positions come first in 포지션, long and short each their own row", async (t) => {
  const { QUERY_KEYS } = createRequire(import.meta.url)("../../constants/queryKeys.ts");
  const { act } = createRequire(import.meta.url)("react-test-renderer");
  const h = futuresHarness({ position: true, hedge: true, futuresOnly: true });
  await h.start();
  t.after(h.close);
  const rows = () => h.node("futures-positions-list").findAll((n: any) => typeof n.type === "string" && /^futures-position-[^-]+$/u.test(n.props.testID ?? ""))
    .map((n: any) => n.props.testID);
  await h.view("positions");
  assert.deepEqual(rows(), ["futures-position-A:position", "futures-position-A:hedge"], "BTC long and short: two rows");
  // A HYPE position listed last by the server comes first once HYPE is the contract on screen.
  await act(async () => h.client.setQueryData(QUERY_KEYS.tradingAccount.futures.positions("A"), (data: any) => ({
    ...data,
    positions: [...data.positions, { ...data.positions[0], id: "A:hype", instrumentId: "hype",
      instrument: { ...data.positions[0].instrument, id: "hype", underlying: { ...data.positions[0].instrument.underlying, symbol: "HYPEUSDT", name: "Hyperliquid" } } }],
  })));
  await h.flush();
  assert.deepEqual(rows(), ["futures-position-A:position", "futures-position-A:hedge", "futures-position-A:hype"]);
  await h.selectInstrument("hype");
  await h.view("positions");
  assert.deepEqual(rows(), ["futures-position-A:hype", "futures-position-A:position", "futures-position-A:hedge"]);
});
