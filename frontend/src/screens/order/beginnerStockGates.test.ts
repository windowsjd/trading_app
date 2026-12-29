import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { TEST_IDS } from '../../constants/testIds.ts';
const require = createRequire(import.meta.url);
const { inlineTradingHarness } = require('../../../test/inlineTradingHarness.cjs');

const submit = TEST_IDS.order.executeSubmit;
const sell = TEST_IDS.assetDetail.sellButton;

/** A fresh beginner on a Korean stock, the market open, every operational gate enabled. */
function beginner(overrides: { limitOnCloseEnabled?: boolean } = {}) {
  const h = inlineTradingHarness();
  h.accounts.push({ id: 'beginner-1', mode: 'beginner', status: 'active', season: null });
  h.accountId = 'beginner-1';
  h.assetId = 'samsung';
  h.assets.samsung.marketStatus = 'open';
  h.assets.samsung.tradable = true;
  h.positions['beginner-1'] = '3';
  h.questFailure = new Error('quest API unavailable');
  h.orderCapabilities = {
    tradingAccountId: 'beginner-1',
    limitOrder: { enabled: true, autoExecutionEnabled: true },
    limitOnClose: { enabled: overrides.limitOnCloseEnabled ?? true, markets: ['KRX'], sides: ['buy'], attachedProtection: false },
  };
  return h;
}
const learningLocked = (h: any, method: string) =>
  String(h.node(`order-method-${method}`)?.props.accessibilityLabel ?? '').includes('학습 제한');

describe('beginner unrestricted stock trading (2026-12-29)', () => {
  for (const phase of ['quote', 'execute'] as const) {
    it(`${phase}: a legacy server 403 BEGINNER_FEATURE_LOCKED still shows a clear notice without claiming success`, async t => {
      const h = beginner();
      await h.mount(); t.after(h.close);
      await h.input(TEST_IDS.order.quantityInput, '1');
      const error = { response: { status: 403, data: { success: false, error: { code: 'BEGINNER_FEATURE_LOCKED' } } } };
      if (phase === 'quote') h.quoteFailure = error;
      else h.failure = error;
      await h.submit(submit); await h.flush();
      assert.equal(h.requests.length, phase === 'quote' ? 1 : 2);
      assert.equal(h.success().visible, false);
      const notices = h.renderer.root.findAll((node: any) => typeof node.type === 'string' && node.props.accessibilityLiveRegion === 'polite');
      assert.equal(notices.some((node: any) => node.props.children === '학습을 더 진행하면 이용할 수 있는 기능입니다.'), true);
    });
  }

  it('fresh beginner can select market, limit and LOC BUY without quest locks or quest fetches', async (t) => {
    const h = beginner();
    await h.mount(); t.after(h.close);
    assert.equal(h.node(submit).props.learningHint === undefined, true);
    assert.equal(h.questReads ?? 0, 0, 'order panel never fetches quest progress');
    await h.press('order-type-select');
    assert.deepEqual([learningLocked(h, 'market'), learningLocked(h, 'limit'), learningLocked(h, 'loc')], [false, false, false]);
    assert.equal(h.node('order-method-limit-learning-caption') === undefined, true);
    assert.equal(h.node('order-method-loc-learning-caption') === undefined, true);
    await h.press('order-method-limit');
    assert.equal(h.orderType(), '지정가');
    await h.press('order-type-select');
    await h.press('order-method-loc');
    assert.equal(h.orderType(), 'LOC 주문');
    assert.equal(h.alerts.length, 0);
  });

  it('fresh beginner can select market, limit, conditional and LOC SELL without quest locks', async (t) => {
    const h = beginner();
    await h.mount(); t.after(h.close);
    await h.press(sell);
    assert.equal(h.node(submit).props.learningHint === undefined, true);
    await h.press('order-type-select');
    assert.deepEqual([learningLocked(h, 'market'), learningLocked(h, 'limit'), learningLocked(h, 'conditional'), learningLocked(h, 'loc')],
      [false, false, false, false]);
    await h.press('order-method-limit');
    assert.equal(h.orderType(), '지정가');
    assert.equal(h.alerts.length, 0);
  });

  it('operational server flags still disable methods on a beginner account', async (t) => {
    const h = beginner({ limitOnCloseEnabled: false });
    await h.mount(); t.after(h.close);
    await h.press('order-type-select');
    assert.equal(h.node('order-method-loc').props.accessibilityState.disabled, true);
    assert.equal(learningLocked(h, 'loc'), false);
  });
});
