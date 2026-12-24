import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';
const require = createRequire(import.meta.url);
const { futuresHarness, deferred } = require('../../../test/futuresHarness.cjs');
const { act } = require('react-test-renderer');
const { layoutSheets } = require('../../../test/sheetLayout.cjs');
const { getQuestGuideFacts } = require('../../features/quest/questGuideBridge.ts');

// Fixture: contract btc, Futures Last 102, Mark 101, fee 0.1%, flat unless
// `position` (2 BTC long, 100x isolated); free collateral 9995, Cross base
// 10000, liquidation buffer 9996.79. The form opens at 1x isolated long.
const COLLATERAL_SHORT = '사용 가능한 담보가 부족합니다. 주문 금액이나 레버리지를 조정해주세요.';
type H = ReturnType<typeof futuresHarness>;
const flat = (style: unknown): Record<string, unknown> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : (style as Record<string, unknown>) || {};
const text = (h: H, id: string) => [h.node(id)?.props.children].flat().join('');
const words = (node: any) => [node?.props.children].flat(Infinity).filter((part: unknown) => typeof part === 'string').join('');
const slider = (h: H, id = 'futures-amount-slider') =>
  h.renderer.root.findAll((n: any) => n.type === 'input' && n.props['data-testid'] === id)[0];
const ids = (node: any) => node.children.filter((child: any) => typeof child !== 'string').map((child: any) => child.props.testID);
const contains = (h: H, parent: string, child: string) =>
  h.node(parent).findAll((n: any) => typeof n.type === 'string' && n.props.testID === child).length;
// The sticky footer's figures (2026-12-24): 가용 증거금 · 예상 증거금 · 예상 청산가.
const figure = (h: H, id: string) => text(h, `${id}-value`);
const footer = (h: H) => ['futures-available-collateral', 'futures-footer-margin', 'futures-footer-liquidation'].map((id) => figure(h, id));
const pressed = (h: H) => [25, 50, 75, 100].filter((ratio) => h.node(`futures-ratio-${ratio}`).props['aria-pressed'] === true);

test('the book (38%) sits left of the form (62%) on every phone width; folded, the form takes the whole width', async t => {
  for (const dimensions of [{ width: 320, height: 640, fontScale: 2 }, { width: 360, height: 760, fontScale: 1.5 }, { width: 430, height: 932, fontScale: 1 }]) {
    const h = futuresHarness({ dimensions });
    await h.start(); t.after(h.close);
    const row = h.node('futures-trading-columns');
    assert.equal(flat(row.props.style).flexDirection, 'row', `${dimensions.width}/${dimensions.fontScale}`);
    assert.deepEqual(ids(row), ['futures-price-column', 'futures-trade']);
    assert.deepEqual([flat(h.node('futures-price-column').props.style).flex, flat(h.node('futures-trade').props.style).flex], [38, 62]);
    assert.equal(contains(h, 'futures-price-column', 'futures-order-book-card'), 1, 'the book is the left column');
    assert.equal(contains(h, 'futures-trade', 'futures-order-book-card'), 0);
    assert.equal(h.node('futures-lists') === undefined, true, 'the positions are on their own tab');
    // The header keeps the book's collapse toggle; the book its Futures Last row.
    assert.equal(h.node('futures-order-book-toggle').props.accessibilityState.expanded, true);
    assert.equal(h.node('futures-order-book-last') !== undefined, true);
    await h.press('futures-order-book-toggle');
    assert.equal(flat(h.node('futures-price-column').props.style).display, 'none');
    assert.equal(flat(h.node('futures-trade').props.style).flex, 1, 'one full-width column');
    assert.equal(h.node('futures-order-book-card') === undefined, true);
  }
});

test('removed copy: the book note and the 시장가 price box; the footer\'s 가용 증거금 shows the free collateral in USD', async t => {
  const h = futuresHarness();
  await h.start(); t.after(h.close);
  assert.doesNotMatch(h.text(), /바이낸스 USDⓈ-M 실제 호가입니다/);
  assert.doesNotMatch(h.text(), /시장가 · 선물 Last 기준 체결/);
  assert.doesNotMatch(h.text(), /가격 \(USD\)/);
  assert.equal(figure(h, 'futures-available-collateral'), '$9,995');
  assert.equal(h.node('futures-available-collateral').props.accessibilityLabel, '가용 증거금 $9,995');
  assert.equal(/주문가능 /.test(h.text()), false, 'no second 주문가능 line in the form');
  assert.equal(h.node('futures-amount').props.placeholder, 'USD 금액');
  assert.match(h.text(), /주문 금액 \(USD\)/);
  // No separate wallet card repeats it; no Last/Mark row over the form (the book keeps the price).
  assert.equal(/사용 가능 담보|선물 USD 현금/.test(h.text()), false);
  assert.equal(h.node('futures-last-price') === undefined && h.node('futures-mark-price') === undefined, true);
  const unknown = futuresHarness({ freeCollateral: null });
  await unknown.start(); t.after(unknown.close);
  assert.equal(figure(unknown, 'futures-available-collateral'), '평가 대기');
});

test('50 means $50 of BTC: the quantity is the amount over Futures Last, rounded down to 8 decimals', async t => {
  const h = futuresHarness();
  await h.start(); t.after(h.close);
  await h.amount('50');
  // 예상 수량 and 예상 수수료 under the amount; 예상 증거금 and 예상 청산가 in the footer.
  const lines = () => h.node('futures-amount-estimate').children.map((n: any) => n.props.children);
  assert.deepEqual(lines(), ['예상 수량 0.49019607 BTC', '예상 수수료 $0.05']);
  assert.deepEqual(footer(h), ['$9,995', '$50', '-']);
  // 10x isolated long computes pre-entry liquidation price; Cross has none (shared collateral).
  await h.setLeverage(10);
  assert.deepEqual(lines(), ['예상 수량 0.49019607 BTC', '예상 수수료 $0.05']);
  assert.deepEqual(footer(h), ['$9,995', '$5', '$92.35']);
  await h.choose('교차(Cross)');
  assert.deepEqual(footer(h), ['$9,995', '$5', '해당 없음']);
  await h.choose('격리(Isolated)');
  await h.setLeverage(1);
  await h.submit('futures-submit');
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].body.quantity, '0.49019607', 'never 50 BTC');
  assert.equal(h.requests[0].body.operation, 'open');
  assert.equal(h.requests[0].body.leverage, 1);
});

test('amount validation: a bad amount or a missing Futures Last never becomes a quantity', async t => {
  const h = futuresHarness();
  await h.start(); t.after(h.close);
  for (const amount of ['0', '1.234', 'abc']) {
    await h.amount(amount);
    assert.match(text(h, 'futures-amount-error'), /주문 금액은 0보다 큰 USD 금액으로/, amount);
    assert.equal(h.node('futures-submit').props.state, 'disabled');
  }
  const stale = futuresHarness({ expiredReference: true });
  await stale.start(); t.after(stale.close);
  await stale.amount('102');
  assert.equal(text(stale, 'futures-amount-error'), '현재 선물 Last를 확인할 수 없어 계약 수량을 계산할 수 없습니다.');
  assert.equal(stale.node('futures-amount-estimate') === undefined, true);
  assert.equal(stale.node('futures-submit').props.state, 'disabled');
  await stale.press('futures-ratio-50');
  assert.equal(text(stale, 'futures-ratio-message'), '현재 선물 Last를 확인할 수 없어 계약 수량을 계산할 수 없습니다.');
  assert.equal(stale.requests.length + h.requests.length, 0);
});

test('ratios: 25–100% of what the collateral carries after margin and fee, synced both ways, recomputed with leverage', async t => {
  const h = futuresHarness();
  await h.start(); t.after(h.close);
  // 1x isolated: 9995 / (1 + 0.001) = 9985.01…, less 0.5% headroom → 9935.08.
  for (const [ratio, amount] of [['25', '2483.77'], ['50', '4967.54'], ['75', '7451.31'], ['100', '9935.08']] as const) {
    await h.press(`futures-ratio-${ratio}`);
    assert.equal(h.node('futures-amount').props.value, amount, ratio);
    assert.deepEqual(pressed(h), [Number(ratio)], ratio);
  }
  // The order form has the four chips only: no ratio slider (2026-12-24).
  assert.equal(slider(h) === undefined, true);
  assert.equal(h.node('futures-collateral-insufficient') === undefined, true, '100% fits');
  assert.equal(h.node('futures-submit').props.state, 'enabled');
  // A typed amount equal to a ratio's is not that quick ratio.
  await h.amount('4967.54');
  assert.deepEqual(pressed(h), [], 'a typed amount is not a quick ratio');
  // 10x: 9995 / 0.101 = 98960.39…, less headroom → 98465.59; the amount stays.
  await h.setLeverage(10);
  assert.equal(h.node('futures-amount').props.value, '4967.54');
  await h.press('futures-ratio-100');
  assert.equal(h.node('futures-amount').props.value, '98465.59');
  await h.submit('futures-submit');
  // 98465.59 / 102, rounded down.
  assert.equal(h.requests[0].body.quantity, '965.34892156');
  assert.equal(h.requests[0].body.leverage, 10);
});

test('isolated and cross carry different amounts: a Cross entry counts its Mark loss', async t => {
  const h = futuresHarness();
  await h.start(); t.after(h.close);
  await h.press('futures-ratio-100');
  const isolated = Number(h.node('futures-amount').props.value);
  await h.choose('교차(Cross)');
  await h.press('futures-ratio-100');
  const cross = Number(h.node('futures-amount').props.value);
  // Long with Mark 1% under Last: the Cross requirement includes that loss.
  assert.equal(cross < isolated, true);
  assert.equal(h.node('futures-collateral-insufficient') === undefined, true);
});

test('an amount above what the collateral carries is refused before the server; zero collateral too', async t => {
  const h = futuresHarness();
  await h.start(); t.after(h.close);
  // 1x: the estimated limit is 9985.01 (margin + fee use all 9995).
  await h.amount('9990');
  assert.equal(h.node('futures-collateral-insufficient') === undefined, true);
  assert.equal(h.node('futures-submit').props.state, 'enabled');
  await h.submit('futures-submit');
  assert.equal(text(h, 'futures-order-notice'), COLLATERAL_SHORT);
  assert.equal(h.requests.length, 0);
  await h.amount('9985');
  assert.equal(h.node('futures-collateral-insufficient') === undefined, true);
  assert.equal(h.node('futures-submit').props.state, 'enabled');
  // The reported order: 50 BTC at 1x is about $5,100 here — far above $70 of collateral.
  const small = futuresHarness({ freeCollateral: '70', crossBase: '70', liquidationBuffer: '70' });
  await small.start(); t.after(small.close);
  await small.amount('5100');
  await small.submit('futures-submit');
  assert.equal(text(small, 'futures-order-notice'), COLLATERAL_SHORT);
  assert.equal(small.requests.length, 0);
  await small.amount('50');
  assert.equal(small.node('futures-collateral-insufficient') === undefined, true, '$50 fits in $70');
  assert.equal(small.node('futures-submit').props.state, 'enabled');
});

test('a new 100x isolated long that would start under maintenance on Mark is refused with its reason', async t => {
  // Mark 101 is 1% under Last 102: 1% margin cannot cover that loss + maintenance.
  const h = futuresHarness();
  await h.start(); t.after(h.close);
  await h.setLeverage(100);
  await h.amount('100');
  assert.equal(text(h, 'futures-collateral-insufficient'), '현재 평가 기준가로는 유지 증거금을 충족하지 못합니다. 레버리지를 낮춰주세요.');
  assert.equal(h.node('futures-submit').props.state, 'disabled');
  await h.choose('숏(Short)');
  assert.equal(h.node('futures-collateral-insufficient') === undefined, true, 'for a short that Mark is a gain');
  assert.equal(h.node('futures-submit').props.state, 'enabled');
});

test('an unknown fee rate leaves the quick ratios unavailable with their reason; a typed amount still goes to the server', async t => {
  const h = futuresHarness();
  h.feeFailure = new Error('fee policy unavailable');
  await h.start(); t.after(h.close);
  assert.equal([25, 50, 75, 100].every((ratio) => h.node(`futures-ratio-${ratio}`).props.disabled === true), true);
  await h.press('futures-ratio-25');
  assert.equal(text(h, 'futures-ratio-message'), '수수료 정보를 확인할 수 없어 비율을 계산할 수 없습니다.');
  assert.equal(h.node('futures-amount').props.value, '');
  await h.amount('102');
  assert.equal(h.node('futures-ratio-message') === undefined, true);
  assert.equal(h.node('futures-submit').props.state, 'enabled');
});

test('the trade form only enters: no 수량 감소/전량 종료 there (포지션 종료 reduces or closes)', async t => {
  const h = futuresHarness({ position: true });
  await h.start(); t.after(h.close);
  for (const removed of ['futures-operation', 'futures-operation-reduce', 'futures-operation-close', 'futures-close-summary'])
    assert.equal(h.node(removed) === undefined, true, removed);
  assert.equal(h.node('futures-amount').props.accessibilityLabel, '추가 금액 (USD)');
  assert.equal(h.node('futures-submit').props.label, '롱(Long) 수량 추가');
  // The card's 포지션 종료 (on the 포지션 tab) keeps the reduce/close (its own tests cover the sheet).
  await h.view('positions');
  assert.equal(h.node('futures-position-A:position-close').props.label, '포지션 종료');
});

test('increase uses the collateral like an entry; the form follows the held position\'s direction terms', async t => {
  const h = futuresHarness({ position: true, direction: 'short', marginMode: 'cross', leverage: 37 });
  await h.start(); t.after(h.close);
  // Two-way: 롱/숏, margin mode and leverage stay in the form; the short side shows the short's terms.
  assert.equal(h.node('futures-direction') !== undefined && h.node('futures-leverage-select') !== undefined, true);
  await h.choose('숏(Short)');
  assert.equal(h.leverage(), '37x');
  assert.equal(figure(h, 'futures-available-collateral'), '$9,995');
  assert.equal(figure(h, 'futures-footer-liquidation'), '해당 없음', 'a Cross add has no individual liquidation price');
  assert.equal(h.node('futures-amount').props.accessibilityLabel, '추가 금액 (USD)');
  await h.press('futures-ratio-25');
  assert.notEqual(h.node('futures-amount').props.value, '');
  await h.submit('futures-submit');
  assert.deepEqual([h.requests[0].body.operation, h.requests[0].body.positionId, h.requests[0].body.direction, h.requests[0].body.leverage, h.requests[0].body.marginMode],
    ['increase', 'A:position', 'short', 37, 'cross']);
});

test('two-way: with a long held, 숏 opens an independent short and 롱 adds to the long', async t => {
  const h = futuresHarness({ position: true, markPrice: '102' });
  await h.start(); t.after(h.close);
  // Never forced to the held direction: the selector stays as chosen.
  await h.choose('숏(Short)');
  assert.equal(h.node('futures-position-add-hint') === undefined, true, 'no short is held: a new position');
  assert.equal(h.leverage(), '100x', 'the shown leverage carries over to the new side');
  await h.setLeverage(5);
  await h.amount('102');
  assert.equal(h.node('futures-submit').props.label, '숏(Short) 진입');
  await h.submit('futures-submit');
  assert.deepEqual([h.requests[0].body.operation, h.requests[0].body.direction, h.requests[0].body.leverage, h.requests[0].body.positionId],
    ['open', 'short', 5, undefined]);
  await h.choose('롱(Long)');
  assert.equal(h.leverage(), '100x', 'back on the long: its own leverage');
  assert.match(text(h, 'futures-position-add-hint'), /보유 롱 포지션에 추가/);
  await h.amount('102');
  await h.submit('futures-submit');
  assert.deepEqual([h.requests[1].body.operation, h.requests[1].body.direction, h.requests[1].body.positionId, h.requests[1].body.leverage],
    ['increase', 'long', 'A:position', 100]);
});

test('a held position\'s margin mode is fixed: another mode is explained and never sent', async t => {
  const h = futuresHarness({ position: true, markPrice: '102' });
  await h.start(); t.after(h.close);
  await h.choose('교차(Cross)');
  assert.equal(text(h, 'futures-margin-locked').replace(/\s+/gu, ' '), '보유 롱 포지션은 격리로 고정돼 있어요. 격리로만 추가할 수 있어요.');
  await h.amount('102');
  assert.equal(h.node('futures-submit').props.state, 'disabled');
  await h.submit('futures-submit');
  assert.equal(h.requests.length, 0);
  // Its own mode adds again.
  await h.choose('격리(Isolated)');
  assert.equal(h.node('futures-margin-locked') === undefined, true);
  assert.equal(h.node('futures-submit').props.state, 'enabled');
});

test('held position leverage applies directly on 설정하기 without an extra confirmation sheet', async t => {
  const h = futuresHarness({ position: true, markPrice: '102' });
  await h.start(); t.after(h.close);
  assert.equal(h.leverage(), '100x');
  await h.press('futures-leverage-select');
  layoutSheets(h.renderer);
  await h.press('futures-leverage-option-50');
  // Selecting a preset updates the sheet draft only; nothing is sent before 설정하기.
  assert.equal(h.requests.length, 0);
  assert.equal(h.node('futures-leverage-input').props.value, '50');
  await h.press('futures-leverage-apply');
  assert.equal(h.node('futures-leverage-change-sheet') === undefined, true, 'no extra confirmation modal');
  assert.equal(h.node('futures-leverage-only') === undefined, true, 'no extra change button');
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].path, '/trading-accounts/A/futures/positions/A%3Aposition/leverage');
  assert.deepEqual({ ...h.requests[0].body, idempotencyKey: '<key>' }, { leverage: 50, fromLeverage: 100, idempotencyKey: '<key>' });
  assert.match(h.requests[0].body.idempotencyKey, /^futures-leverage/);
  assert.equal(h.leverage(), '50x');
  assert.equal(h.node('futures-leverage-sheet').props.pointerEvents, 'none', 'closes after server confirms');
  assert.equal(text(h, 'futures-order-notice'), '레버리지 100x → 50x 변경 완료');
  assert.equal(h.requests.some((r: any) => r.path.endsWith('/execute')), false, 'no order');
});

test('a failed leverage change keeps the previous leverage and surfaces the refusal inside the sheet', async t => {
  for (const [code, expected] of [
    ['INSUFFICIENT_FUTURES_FREE_COLLATERAL', /사용 가능한 담보가 부족합니다/],
    ['FUTURES_MAINTENANCE_UNSAFE', /유지 증거금을 충족하지 못합니다/],
    ['FUTURES_MARK_UNAVAILABLE', /평가 기준가를 확인할 수 없습니다/],
  ] as const) {
    const h = futuresHarness({ position: true, markPrice: '102' });
    h.leverageFailure = { response: { status: 409, data: { success: false, error: { code } } } };
    await h.start(); t.after(h.close);
    await h.press('futures-leverage-select');
    layoutSheets(h.renderer);
    await h.press('futures-leverage-option-50');
    await h.press('futures-leverage-apply');
    assert.equal(h.leverage(), '100x', `${code}: never pretends success`);
    assert.equal(h.node('futures-leverage-sheet').props.pointerEvents, 'auto', `${code}: sheet stays open with reason`);
    assert.match(text(h, 'futures-leverage-submit-error'), expected, code);
  }
});

test('uncertain leverage failure keeps the idempotency key for retry; REDUCE_ONLY blocks position leverage change', async t => {
  const h = futuresHarness({ position: true, markPrice: '102' });
  h.leverageFailure = new Error('network timeout');
  await h.start(); t.after(h.close);
  await h.press('futures-leverage-select');
  layoutSheets(h.renderer);
  await h.press('futures-leverage-option-50');
  await h.press('futures-leverage-apply');
  assert.equal(h.leverage(), '100x');
  assert.equal(h.node('futures-leverage-apply').props.label, '변경 결과 다시 확인');
  await h.press('futures-leverage-option-25');
  await h.press('futures-leverage-option-50');
  assert.equal(h.node('futures-leverage-apply').props.label, '변경 결과 다시 확인');
  h.leverageFailure = null;
  await h.press('futures-leverage-apply');
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[0].body.idempotencyKey, h.requests[1].body.idempotencyKey, 'retries with same key');
  assert.equal(h.leverage(), '50x');

  const restricted = futuresHarness({ position: true, markPrice: '102', mode: 'REDUCE_ONLY' });
  await restricted.start(); t.after(restricted.close);
  await restricted.press('futures-leverage-select');
  layoutSheets(restricted.renderer);
  await restricted.press('futures-leverage-option-50');
  assert.equal(restricted.node('futures-leverage-blocked') !== undefined, true);
  assert.equal(restricted.node('futures-leverage-apply').props.state, 'disabled');
  await restricted.press('futures-leverage-apply');
  assert.equal(restricted.requests.length, 0);
});

test('a position card\'s top opens its contract and direction in the form, never an order', async t => {
  const h = futuresHarness({ position: true, hedge: true, futuresOnly: true });
  await h.start(); t.after(h.close);
  await h.selectInstrument('hype');
  await h.amount('77');
  // The short card (hedge, 10x) of BTC: the form switches to BTC 숏 with the short's terms.
  await h.view('positions');
  await h.press('futures-position-A:hedge-trade');
  assert.equal(h.requests.length, 0, 'the tap orders nothing');
  assert.equal(h.node('futures-tab-order').props.accessibilityState.selected, true, 'back on the 주문 tab');
  assert.equal(h.node('futures-amount').props.value, '', 'another contract\'s amount never carries over');
  assert.equal(h.node('futures-direction-short').props['aria-selected'] ?? h.node('futures-direction-short').props.accessibilityState?.selected, true);
  assert.equal(h.leverage(), '10x');
  assert.match(text(h, 'futures-position-add-hint'), /보유 숏 포지션에 추가/);
  // The long card: same contract, its own direction and leverage.
  await h.view('positions');
  await h.press('futures-position-A:position-trade');
  assert.equal(h.leverage(), '100x');
  assert.match(text(h, 'futures-position-add-hint'), /보유 롱 포지션에 추가/);
  // The card's buttons stay separate targets.
  assert.equal(h.node('futures-position-A:position-protection') !== undefined && h.node('futures-position-A:position-close') !== undefined, true);
});

test('leverage: unified single sheet with presets and direct 1–100 slider/input, cancel keeps the previous value', async t => {
  const h = futuresHarness();
  await h.start(); t.after(h.close);
  assert.equal(h.leverage(), '1x');
  // `[격리 · 1x ▾] [주문 유형 ▾]` share one row; the sheet holds margin mode and leverage.
  assert.equal(flat(h.node('futures-margin-leverage-row').props.style).flexDirection, 'row');
  assert.deepEqual([words(h.node('futures-margin-value')), h.leverage()], ['격리', '1x']);
  assert.equal(contains(h, 'futures-margin-leverage-row', 'order-type-select'), 1, '주문 유형 on the same row');
  await h.press('futures-leverage-select');
  layoutSheets(h.renderer);
  for (const value of [1, 2, 3, 5, 10, 25, 50, 100]) assert.equal(h.node(`futures-leverage-option-${value}`) !== undefined, true, String(value));
  assert.equal(h.node('futures-leverage-option-1').props['aria-selected'], true);
  assert.equal(getQuestGuideFacts('futures')?.leverageSheet, 'list', 'the beginner guide can follow the sheet');
  assert.equal(h.node('futures-leverage-custom-sheet') === undefined, true, 'no second modal');
  await h.press('futures-leverage-option-10');
  assert.equal(h.leverage(), '1x', 'selecting a preset edits the draft until 설정하기');
  assert.equal(h.node('futures-leverage-input').props.value, '10');
  assert.equal(getQuestGuideFacts('futures')?.leverageSheet, 'custom', 'quest spotlight steps aside so 설정하기 is reachable');
  await h.press('futures-leverage-apply');
  assert.equal(h.leverage(), '10x');
  assert.equal(h.node('futures-leverage-sheet').props.pointerEvents, 'none', '설정하기 closes the sheet');
  assert.equal(getQuestGuideFacts('futures')?.leverageSheet === undefined, true);
  await h.press('futures-leverage-select');
  layoutSheets(h.renderer);
  assert.equal(h.node('futures-leverage-sheet').props.pointerEvents, 'auto');
  assert.equal(h.node('futures-leverage-input').props.value, '10', 'starts from the current leverage');
  for (const invalid of ['0', '101', '', '2.5']) {
    await h.change('futures-leverage-input', invalid);
    assert.equal(h.node('futures-leverage-error') !== undefined, true, invalid);
    assert.equal(h.node('futures-leverage-apply').props.state, 'disabled', invalid);
  }
  await h.change('futures-leverage-input', '37');
  await h.press('futures-leverage-increase');
  assert.equal(h.node('futures-leverage-input').props.value, '38');
  await h.press('futures-leverage-decrease');
  const { act } = require('react-test-renderer');
  await act(async () => slider(h, 'futures-leverage-slider').props.onChange({ currentTarget: { valueAsNumber: 49 } }));
  assert.equal(h.node('futures-leverage-input').props.value, '50', 'the slider sets whole multiples');
  await h.change('futures-leverage-input', '37');
  assert.equal(h.leverage(), '10x', 'nothing applies before 설정하기');
  await h.press('futures-leverage-apply');
  assert.equal(h.leverage(), '37x');
  assert.equal(h.node('futures-leverage-sheet').props.pointerEvents, 'none');
  // Closing without 설정하기 keeps 37x, and the next opening starts from it.
  await h.press('futures-leverage-select');
  layoutSheets(h.renderer);
  await h.change('futures-leverage-input', '80');
  await h.press('futures-leverage-sheet-close');
  assert.equal(h.leverage(), '37x');
  await h.press('futures-leverage-select');
  layoutSheets(h.renderer);
  assert.equal(h.node('futures-leverage-input').props.value, '37');
  await h.amount('102');
  await h.press('futures-leverage-apply');
  await h.submit('futures-submit');
  assert.equal(h.requests[0].body.leverage, 37);
});

test('증거금 모드 is in the 증거금 · 레버리지 sheet; its ⓘ explains 격리 and 교차 only in its help sheet', async t => {
  const h = futuresHarness();
  await h.start(); t.after(h.close);
  assert.doesNotMatch(h.text(), /교차 포지션이 선물 지갑의 담보를 함께 사용하는 방식입니다/);
  assert.equal(h.node('futures-margin-mode') === undefined, true, 'no separate switch on the form');
  await h.press('futures-leverage-select');
  layoutSheets(h.renderer);
  assert.equal(contains(h, 'futures-leverage-sheet', 'futures-margin-mode'), 1, 'margin mode in the one sheet');
  assert.equal(contains(h, 'futures-leverage-sheet', 'futures-leverage-option-2'), 1, 'with the leverage presets');
  const info = h.node('futures-margin-info');
  assert.equal(info.props.accessibilityLabel, '증거금 모드 설명');
  assert.equal(info.props.hitSlop, 10, 'a small mark with a 44pt target');
  await h.press('futures-margin-info');
  // The approved beginner wording (option A), word for word.
  assert.match(text(h, 'futures-margin-info-body') + h.text(), /이 포지션에 사용할 증거금을 따로 정해두는 방식입니다\. 다른 교차 포지션과 담보를 공유하지 않습니다\./);
  assert.match(h.text(), /여러 교차 포지션이 선물 지갑의 담보를 함께 사용하는 방식입니다\. 한 포지션의 손익이 다른 교차 포지션에도 영향을 줄 수 있습니다\./);
  await h.press('futures-margin-info-sheet-close');
  await h.choose('교차(Cross)');
  // Switched in the sheet at once (as before), shown on the trigger.
  assert.equal(words(h.node('futures-margin-value')), '교차');
  await h.press('futures-leverage-sheet-close');
  await h.amount('102');
  await h.submit('futures-submit');
  assert.equal(h.requests[0].body.marginMode, 'cross');
});

test('a clear 409 refusal shows its reason in the form, ends loading and allows an edited retry', async t => {
  const h = futuresHarness();
  await h.start(); t.after(h.close);
  await h.amount('102');
  h.gate = deferred();
  h.failure = { response: { status: 409, data: { success: false, error: { code: 'INSUFFICIENT_FUTURES_FREE_COLLATERAL', message: 'Available Futures collateral is insufficient.' } } } };
  await h.submit('futures-submit');
  assert.equal(h.node('futures-submit').props.state, 'loading');
  await h.submit('futures-submit');
  assert.equal(h.requests.length, 1, 'one request while in flight');
  h.gate.resolve(); await h.flush(); h.gate = null;
  assert.equal(h.node('futures-submit').props.state, 'enabled', 'the button is usable again');
  assert.equal(text(h, 'futures-order-notice'), COLLATERAL_SHORT);
  // The reason reads in the form, over the sticky footer's button (2026-12-24).
  assert.equal(contains(h, 'futures-trade', 'futures-order-notice'), 1, 'in the form');
  assert.equal(contains(h, 'futures-footer', 'futures-submit'), 1, 'the button in the footer');
  assert.equal(h.node('futures-retry') === undefined, true, 'a refusal is not an unknown result');
  assert.equal(h.node('futures-amount').props.editable, true);
  // Editing clears the refusal; the next order is a new request.
  await h.amount('51');
  assert.equal(h.node('futures-order-notice') === undefined, true);
  h.failure = null;
  await h.submit('futures-submit');
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].body.quantity, '0.5');
  assert.notEqual(h.requests[1].body.idempotencyKey, h.requests[0].body.idempotencyKey);
  assert.match(text(h, 'futures-order-notice'), /체결 완료/);
});

test('a lost response keeps its key for the same-request check, unlike a refusal', async t => {
  const h = futuresHarness();
  await h.start(); t.after(h.close);
  await h.amount('102');
  h.failure = new Error('network');
  await h.submit('futures-submit');
  assert.equal(text(h, 'futures-order-notice'), '체결을 확인하지 못했습니다. 같은 요청을 다시 누르면 중복 체결 없이 결과를 확인합니다.');
  assert.equal(h.node('futures-retry') !== undefined, true);
  assert.equal(h.node('futures-amount').props.editable, false, 'the unknown request keeps its inputs');
  for (const unknown of [{ response: { status: 503, data: { success: false, error: { code: 'SERVICE_UNAVAILABLE' } } } }]) {
    h.failure = unknown;
    await h.press('futures-retry');
    assert.equal(h.node('futures-retry') !== undefined, true);
  }
  h.failure = null;
  await h.press('futures-retry');
  assert.equal(h.requests.length, 3);
  assert.equal(new Set(h.requests.map((r: any) => r.body.idempotencyKey)).size, 1);
});

test('other refusals say what failed instead of asking for a result check', async t => {
  for (const [code, message] of [
    ['FUTURES_MAINTENANCE_UNSAFE', '현재 평가 기준가로는 유지 증거금을 충족하지 못합니다. 레버리지를 낮춰주세요.'],
    ['FUTURES_VALUE_TOO_SMALL', '주문 금액이 너무 작습니다. 금액을 늘려주세요.'],
    ['SOMETHING_NEW', '주문이 접수되지 않았습니다. 입력값과 거래 가능 상태를 확인해주세요.'],
  ]) {
    const h = futuresHarness();
    await h.start(); t.after(h.close);
    await h.amount('102');
    h.failure = { response: { status: code === 'FUTURES_VALUE_TOO_SMALL' ? 400 : 409, data: { success: false, error: { code } } } };
    await h.submit('futures-submit');
    assert.equal(text(h, 'futures-order-notice'), message, code);
    assert.equal(h.node('futures-retry') === undefined, true, code);
  }
});

test('another contract starts without the previous amount or ratio', async t => {
  const h = futuresHarness({ futuresOnly: true });
  await h.start(); t.after(h.close);
  await h.press('futures-ratio-50');
  assert.notEqual(h.node('futures-amount').props.value, '');
  await h.selectInstrument('hype');
  assert.equal(h.node('futures-amount').props.value, '');
  assert.deepEqual(pressed(h), [], 'no quick ratio carries over');
});

test('large fonts in the narrow column: 롱/숏 segment labels keep Long/Short as spoken names', async t => {
  const narrow = futuresHarness({ dimensions: { width: 360, height: 760, fontScale: 1.5 } });
  await narrow.start(); t.after(narrow.close);
  const labels = (h: H) => h.renderer.root.findAll((n: any) => typeof n.type === 'string' && ['futures-direction-long', 'futures-direction-short'].includes(n.props.testID))
    .map((n: any) => [n.props.accessibilityLabel, n.findAll((c: any) => c.type === 'Text').map((c: any) => c.props.children)[0]]);
  assert.deepEqual(labels(narrow), [['롱(Long)', '롱'], ['숏(Short)', '숏']]);
  await narrow.choose('숏(Short)');
  await narrow.amount('102');
  await narrow.submit('futures-submit');
  assert.equal(narrow.requests[0].body.direction, 'short');
  const wide = futuresHarness({ dimensions: { width: 390, height: 844, fontScale: 1 } });
  await wide.start(); t.after(wide.close);
  assert.deepEqual(labels(wide), [['롱(Long)', '롱(Long)'], ['숏(Short)', '숏(Short)']]);
});

test('[격리 · 10x ▾] [주문 유형 ▾] stay 1-row on normal phones and stack cleanly when the order column is narrow or scaled', async t => {
  const normal = futuresHarness({ dimensions: { width: 390, height: 844, fontScale: 1 } });
  await normal.start(); t.after(normal.close);
  assert.equal(flat(normal.node('futures-margin-leverage-row').props.style).flexDirection, 'row');
  // 360dp beside the book still fits one line at 1x; folded, 320dp does too.
  const common = futuresHarness({ dimensions: { width: 360, height: 760, fontScale: 1 } });
  await common.start(); t.after(common.close);
  assert.equal(flat(common.node('futures-margin-leverage-row').props.style).flexDirection, 'row');

  const narrowPhone = futuresHarness({ dimensions: { width: 320, height: 700, fontScale: 1 } });
  await narrowPhone.start(); t.after(narrowPhone.close);
  assert.equal(flat(narrowPhone.node('futures-margin-leverage-row').props.style).flexDirection, 'column');
  await narrowPhone.press('futures-order-book-toggle');
  assert.equal(flat(narrowPhone.node('futures-margin-leverage-row').props.style).flexDirection, 'row', 'the whole width fits');

  const scaled = futuresHarness({ dimensions: { width: 360, height: 760, fontScale: 1.5 } });
  await scaled.start(); t.after(scaled.close);
  assert.equal(flat(scaled.node('futures-margin-leverage-row').props.style).flexDirection, 'column');
  assert.equal(scaled.node('futures-leverage-value').props.numberOfLines, undefined);

  // The label's own width in the device's font decides once it is measured: never cut to `10…`.
  const label = normal.renderer.root.findAll((n: any) => n.type === 'Text' && typeof n.props.onLayout === 'function'
    && [n.props.children].flat()[0] === '격리');
  assert.equal(label.length, 1);
  for (const [width, direction] of [[110, 'column'], [62, 'row']] as const) {
    await act(async () => label[0].props.onLayout({ nativeEvent: { layout: { width } } }));
    assert.equal(flat(normal.node('futures-margin-leverage-row').props.style).flexDirection, direction, String(width));
  }
});

const positionsKey = QUERY_KEYS.tradingAccount.futures.positions('A');
async function openLeverageDraft(h: H) {
  await h.press('futures-leverage-select');
  layoutSheets(h.renderer);
  await h.press('futures-leverage-option-50');
}

for (const change of ['opened', 'closed', 'replaced', 'leverage', 'quantity'] as const) {
  test(`leverage draft refuses a position that was ${change} during editing`, async t => {
    const h = futuresHarness({ position: change !== 'opened' });
    await h.start(); t.after(h.close);
    await openLeverageDraft(h);
    h.options.position = change !== 'closed';
    if (change === 'leverage') h.options.leverage = 25;
    await act(async () => {
      await h.client.refetchQueries({ queryKey: positionsKey });
      if (change === 'replaced' || change === 'quantity') {
        const patch = change === 'replaced' ? { id: 'other-lifetime' } : { quantity: '1' };
        h.client.setQueryData(positionsKey, (data: any) => ({
          ...data, positions: [{ ...data.positions[0], ...patch }],
        }));
      }
    });
    await h.flush();
    await h.press('futures-leverage-apply');
    assert.equal(h.requests.length, 0);
    assert.match(text(h, 'futures-leverage-submit-error'), /포지션 상태가 바뀌어 레버리지를 변경하지 않았어요/);
    assert.equal(h.leverage(), change === 'closed' ? '1x' : change === 'leverage' ? '25x' : '100x');
  });
}

test('a retained apply callback cannot follow another direction, instrument, account or session', async t => {
  const h = futuresHarness({ position: true, hedge: true, futuresOnly: true });
  await h.start(); t.after(h.close);
  for (const change of ['side', 'instrument', 'account', 'session']) {
    await openLeverageDraft(h);
    const apply = h.node('futures-leverage-apply').props.onPress;
    if (change === 'side') await h.press('futures-direction-short');
    if (change === 'instrument') await h.selectInstrument('hype');
    if (change === 'account') { h.accountId = 'B'; await h.update(); }
    if (change === 'session') { h.session++; await h.update(); }
    await act(async () => { apply(); });
    assert.equal(h.requests.length, 0, change);
    if (change === 'account') { h.accountId = 'A'; await h.update(); }
    assert.notEqual(h.leverage(), '50x', change);
    if (change === 'account') await h.press('futures-leverage-sheet-close');
  }
});

test('a lost receipt replays its original command after polling sees the target leverage, never on a replacement', async t => {
  const h = futuresHarness({ position: true });
  await h.start(); t.after(h.close);
  await openLeverageDraft(h);
  h.leverageFailure = new Error('timeout');
  h.options.leverage = 50;
  await h.press('futures-leverage-apply');
  await h.flush();
  assert.equal(h.leverage(), '50x');
  assert.equal(h.node('futures-leverage-apply').props.label, '변경 결과 다시 확인');
  const retry = h.node('futures-leverage-apply').props.onPress;
  await act(async () => { retry(); retry(); });
  await h.flush();
  assert.equal(h.requests.length, 2, 'two taps in the same render replay the original command once');
  assert.deepEqual(h.requests[1], h.requests[0]);
  assert.equal(h.requests[1].body.fromLeverage, 100);
  await act(async () => {
    h.client.setQueryData(positionsKey, (data: any) => ({
      ...data, positions: [{ ...data.positions[0], id: 'replacement' }],
    }));
  });
  await h.flush();
  await h.press('futures-leverage-apply');
  assert.equal(h.requests.length, 2);
  assert.match(text(h, 'futures-leverage-submit-error'), /최신 상태/);
});

test('an older replay receipt cannot roll back a more recent update of the same lifetime', async t => {
  const h = futuresHarness({ position: true });
  await h.start(); t.after(h.close);
  await openLeverageDraft(h);
  h.leverageFailure = new Error('timeout');
  await h.press('futures-leverage-apply');
  h.leverageFailure = null;
  h.gate = deferred();
  await h.press('futures-leverage-apply');
  assert.equal(h.requests.length, 2);
  assert.deepEqual(h.requests[1], h.requests[0]);
  h.readGate = deferred();
  await act(async () => {
    h.client.setQueryData(positionsKey, (data: any) => ({
      ...data, positions: [{ ...data.positions[0], leverage: 25, updatedAt: new Date(Date.now() + 10000).toISOString() }],
    }));
    h.gate.resolve();
  });
  await h.flush();
  assert.equal(h.leverage(), '25x');
  assert.equal(h.node('futures-order-notice') === undefined, true);
  assert.equal(h.client.getQueryData(positionsKey).positions[0].leverage, 25);
  h.readGate.resolve();
});

test('delayed positions read publishes no old ROI, liquidation, mark or cross metrics to shared observers', async t => {
  const h = futuresHarness({ position: true });
  await h.start(); t.after(h.close);
  await openLeverageDraft(h);
  const snapshot = () => h.client.getQueryData(positionsKey);
  assert.equal(snapshot().positions[0].risk.liquidationPrice, '99.5');
  h.readGate = deferred();
  await h.press('futures-leverage-apply');
  const pending = snapshot();
  assert.equal(pending.positions[0].leverage, 50);
  assert.equal(pending.positions[0].initialMargin, '4');
  for (const field of ['markPrice', 'markNotional', 'markUnrealizedPnl', 'roi', 'risk']) {
    assert.equal(pending.positions[0][field] === null, true, field);
  }
  assert.equal(pending.cross.metrics === null, true);
  assert.equal(pending.collateral.freeCollateral === null, true);
  assert.equal(figure(h, 'futures-available-collateral'), '평가 대기');
  assert.equal(h.node('futures-leverage-sheet').props.pointerEvents, 'none');
  await h.view('positions');
  assert.equal(text(h, 'futures-position-A:position-roi'), '-');
  assert.equal(h.requests.length, 1);
  h.readGate.resolve();
  await h.flush();
  assert.equal(snapshot().positions[0].roi, '-50');
  assert.equal(snapshot().positions[0].risk.liquidationPrice, '98.6');
  assert.equal(text(h, 'futures-position-A:position-roi'), '-50.00%');
  await h.view('order');
  assert.equal(figure(h, 'futures-available-collateral'), '$9,996');
});

test('a failed positions refresh hides the financial snapshot and recovers from the next server read', async t => {
  const h = futuresHarness({ position: true, marginMode: 'cross' });
  await h.start(); t.after(h.close);
  await openLeverageDraft(h);
  h.readFailures = { '/trading-accounts/A/futures/positions': new Error('offline') };
  await h.press('futures-leverage-apply');
  await h.flush();
  assert.equal(h.client.getQueryState(positionsKey).status, 'error');
  assert.equal(h.node('futures-position-A:position') === undefined, true);
  assert.equal(h.node('futures-order-notice') === undefined, true);
  assert.equal(h.node('futures-available-collateral') === undefined, true);
  assert.equal(h.client.getQueryData(positionsKey).cross.metrics === null, true);
  h.readFailures = {};
  await act(async () => { await h.client.refetchQueries({ queryKey: positionsKey }); });
  await h.flush();
  assert.equal(h.leverage(), '50x');
  await h.view('positions');
  assert.equal(text(h, 'futures-position-A:position-roi'), '-50.00%');
  assert.equal(h.requests.length, 1);
});

test('− / + step the USD amount by 10 (the typed cents kept), never to 0 or below; the form validates it as typed', async t => {
  const h = futuresHarness();
  await h.start(); t.after(h.close);
  assert.equal(h.node('futures-amount-decrease').props.disabled, true, 'nothing to decrease');
  await h.press('futures-amount-increase');
  assert.equal(h.node('futures-amount').props.value, '10');
  await h.amount('51.25');
  await h.press('futures-ratio-25');
  await h.press('futures-amount-increase');
  assert.equal(h.node('futures-amount').props.value, '2493.77', '25% then +10');
  assert.deepEqual(pressed(h), [], 'a stepped amount is not the quick ratio');
  await h.amount('51.25');
  await h.press('futures-amount-decrease');
  assert.equal(h.node('futures-amount').props.value, '41.25');
  assert.equal(h.node('futures-amount-increase').props.accessibilityLabel, '주문 금액 10 USD 늘리기');
  await h.amount('5');
  assert.equal(h.node('futures-amount-decrease').props.disabled, true, '5 − 10 would not stay above zero');
  await h.press('futures-amount-increase');
  await h.submit('futures-submit');
  assert.equal(h.requests[0].body.quantity, '0.14705882', '15 USD over Futures Last 102');
});

test('a tapped book row fills the 진입 지정가 (exact price), the 조건주문 field last focused, never a 시장가 order', async t => {
  const book = { assetId: 'btc', priceUnit: 'USDT', quantityUnit: 'BTC', marketLabel: 'BTC / USDT 무기한',
    asks: [{ price: '102.5', quantity: '1.25' }], bids: [{ price: '101.48765432', quantity: '0.5' }],
    capturedAt: new Date().toISOString(), effectiveAt: null };
  const h = futuresHarness();
  h.orderBookState = { latestOrderBook: book, statusMessage: null };
  await h.start(); t.after(h.close);
  // 시장가: the rows are not buttons.
  assert.equal(h.node('asset-order-book-bids-1').props.onPress === undefined, true);
  await h.selectMethod('limit');
  assert.match(h.node('asset-order-book-bids-1').props.accessibilityHint, /진입 지정가에 이 가격을 입력합니다/);
  await h.press('asset-order-book-bids-1');
  assert.equal(h.node('futures-limit-price').props.value, '101.48765432', 'the raw price, never the display rounding');
  await h.selectMethod('conditional');
  await h.press('asset-order-book-asks-1');
  assert.equal(h.node('futures-conditional-trigger-price').props.value, '102.5', '감시가격 by default');
  await h.press('futures-conditional-execution-limit');
  // Focusing the field (the screen's keyboard scroll waits a frame: a still one here).
  const frames = { request: globalThis.requestAnimationFrame, cancel: globalThis.cancelAnimationFrame };
  globalThis.requestAnimationFrame = (() => 0) as any;
  globalThis.cancelAnimationFrame = (() => undefined) as any;
  t.after(() => { globalThis.requestAnimationFrame = frames.request; globalThis.cancelAnimationFrame = frames.cancel; });
  await act(async () => h.node('futures-conditional-limit-price').props.onFocus?.({}));
  await h.press('asset-order-book-bids-1');
  assert.equal(h.node('futures-conditional-limit-price').props.value, '101.48765432', 'the focused 발동 시 지정가격');
  assert.equal(h.node('futures-conditional-trigger-price').props.value, '102.5');
  // A stale or reconnecting book offers no rows to tap.
  h.orderBookState = { latestOrderBook: book, statusMessage: '실시간 호가 연결을 복구하고 있습니다.' };
  await h.update();
  assert.equal(h.node('asset-order-book-bids-1') === undefined || h.node('asset-order-book-bids-1').props.onPress === undefined, true);
  assert.equal(h.requests.length, 0, 'a fill never orders');
});

test('the 25/50/75/100% chips beside the book become two rows of two at large fonts, and still size the amount', async t => {
  const h = futuresHarness({ dimensions: { width: 320, height: 700, fontScale: 2 } });
  await h.start(); t.after(h.close);
  const row = () => {
    for (let node = h.node('futures-ratio-25'); node; node = node.parent)
      if (typeof node.type === 'string' && node.props.onLayout) return node;
    throw new Error('the chips row measures itself');
  };
  const wraps = () => flat(row().props.style).flexWrap === 'wrap';
  assert.equal(wraps(), false, 'one row before the first layout');
  // 320dp beside the 38% book: a 172 row; bold "100%" at 2x needs 2.95em × 26 = 76.7 a chip.
  await act(async () => row().props.onLayout({ nativeEvent: { layout: { width: 172 } } }));
  assert.equal(wraps(), true);
  assert.deepEqual([25, 50, 75, 100].map((p) => flat(h.node(`futures-ratio-${p}`).props.style).flexBasis), ['40%', '40%', '40%', '40%']);
  // Folded (the form takes the row): 67.5 a chip still cannot hold the glyphs at 320dp; 360dp's 328 row can.
  await act(async () => row().props.onLayout({ nativeEvent: { layout: { width: 288 } } }));
  assert.equal(wraps(), true);
  await act(async () => row().props.onLayout({ nativeEvent: { layout: { width: 328 } } }));
  assert.equal(wraps(), false);
  await h.press('futures-ratio-50');
  assert.equal(h.node('futures-ratio-50').props['aria-pressed'], true);
});
