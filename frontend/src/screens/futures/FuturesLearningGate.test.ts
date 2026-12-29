import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const { futuresHarness } = createRequire(import.meta.url)('../../../test/futuresHarness.cjs');

/** Account A selected as a beginner, with quest reads failing to prove independence. */
function beginner(options: Record<string, unknown> = {}) {
  const h = futuresHarness(options);
  h.questFailure = new Error('quest API unavailable');
  h.accountState = { selectedAccount: { id: 'A', mode: 'beginner', status: 'active', season: null } };
  return h;
}

test('fresh beginner opens Futures at 1x and >1x in both directions without quest locks or quest fetches', async t => {
  const h = beginner();
  await h.start(); t.after(h.close);
  await h.amount('50');
  assert.equal(h.node('futures-submit').props.learningHint === undefined, true);
  assert.equal(h.questReads ?? 0, 0, 'futures screen never fetches quest progress');
  await h.submit('futures-submit');
  assert.equal(h.alerts.length, 0);
  assert.equal(h.requests.length, 1);
  assert.deepEqual([h.requests[0].body.operation, h.requests[0].body.direction, h.requests[0].body.leverage], ['open', 'long', 1]);

  await h.press('futures-direction-short');
  await h.setLeverage(3);
  await h.amount('50');
  await h.submit('futures-submit');
  assert.equal(h.requests.length, 2);
  assert.deepEqual([h.requests[1].body.operation, h.requests[1].body.direction, h.requests[1].body.leverage], ['open', 'short', 3]);
});

test('fresh beginner can increase an open position and switch to limit and conditional methods', async t => {
  const open = beginner({ position: true });
  await open.start(); t.after(open.close);
  await open.amount('50');
  assert.equal(open.node('futures-submit').props.learningHint === undefined, true);
  await open.submit('futures-submit');
  assert.equal(open.alerts.length, 0);
  assert.equal(open.requests.length, 1);
  assert.equal(open.requests[0].body.operation, 'increase');

  const h = beginner();
  await h.start(); t.after(h.close);
  for (const method of ['limit', 'conditional'] as const) {
    await h.selectMethod(method);
    const submitId = `futures-${method}-submit`;
    assert.equal(h.node(submitId) !== undefined, true, method);
    assert.equal(h.node(submitId).props.learningHint === undefined, true, method);
  }
  assert.equal(h.alerts.length, 0);
  assert.equal(h.questReads ?? 0, 0);
});

test('operational tradingMode restrictions still block beginner entries', async t => {
  const h = beginner({ mode: 'REDUCE_ONLY' });
  await h.start(); t.after(h.close);
  await h.amount('50');
  assert.equal(h.node('futures-submit').props.state, 'disabled');
  assert.equal(h.node('futures-mode-notice') !== undefined, true);
});

for (const method of ['market', 'limit', 'conditional'] as const) {
  test(`${method}: a legacy server 403 BEGINNER_FEATURE_LOCKED still shows a clear message without uncertain retry`, async t => {
    const h = beginner();
    await h.start(); t.after(h.close);
    if (method !== 'market') await h.selectMethod(method);
    await h.amount('50');
    if (method === 'limit') await h.change('futures-limit-price', '100');
    if (method === 'conditional') await h.change('futures-conditional-trigger-price', '110');
    h.failure = { response: { status: 403, data: { success: false, error: { code: 'BEGINNER_FEATURE_LOCKED' } } } };
    const submit = method === 'market' ? 'futures-submit' : `futures-${method}-submit`;
    await h.submit(submit);
    await h.flush();
    assert.equal(h.requests.length, 1);
    assert.match(h.text(), /학습을 더 진행하면 이용할 수 있는 기능입니다/);
    assert.equal(h.node('futures-retry') === undefined, true, 'a definite 403 is not an uncertain execution');
    assert.equal(h.text().includes('체결 완료'), false);
  });
}

test('compact trading chrome keeps 가용 증거금 mounted only while the quest guide highlights futures-funding', async t => {
  const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } });
  const h = beginner({
    dimensions: { width: 320, height: 740, fontScale: 2 },
    guide: { highlightedTarget: 'futures-funding' },
  });
  await h.start(); t.after(h.close);
  let topView = h.node('trading-header').parent;
  while (topView && typeof topView.props?.onLayout !== 'function') topView = topView.parent;
  const footerView = h.node('futures-footer');
  assert.equal(topView !== null && footerView !== undefined, true);
  // Measure full chrome tall enough to trigger useCompactTradingChrome (740 - 320 - 300 = 120 < 128).
  const { act } = createRequire(import.meta.url)('react-test-renderer');
  await act(async () => {
    topView.props.onLayout(layout(320));
    footerView.props.onLayout(layout(300));
  });
  // Header collapses, while 가용 증거금 stays mounted for the active futures-funding step.
  assert.equal(h.node('futures-header-last') === undefined, true, 'header price collapses on compact screen');
  assert.equal(h.node('futures-available-collateral') !== undefined, true, 'futures-funding target stays mounted while highlighted');
  // Moving to the next step restores normal compact footer behavior.
  h.guide = { highlightedTarget: 'futures-instrument' };
  await h.update();
  assert.equal(h.node('futures-available-collateral') === undefined, true, 'footer figures collapse once guide moves on');
  assert.equal(h.node('futures-submit') !== undefined, true, 'main submit button stays mounted');
});
