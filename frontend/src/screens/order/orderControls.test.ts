import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { TEST_IDS } from '../../constants/testIds.ts';
import { financial } from '../../theme/financialColors.ts';
import { semantic } from '../../theme/tokens.ts';
const require = createRequire(import.meta.url);
const { inlineTradingHarness, act } = require('../../../test/inlineTradingHarness.cjs');
const { layoutSheets } = require('../../../test/sheetLayout.cjs');
const { interactionHarness, flatten, React } = require('../../../test/interactionTestHarness.cjs');

const buy = TEST_IDS.assetDetail.buyButton;
const sell = TEST_IDS.assetDetail.sellButton;

function segmentHarness(initial: 'buy' | 'sell' = 'buy') {
  const h = interactionHarness('android');
  const Segment = h.load('src/screens/order/OrderSideSegment.tsx').default;
  const changes: string[] = [];
  let side = initial;
  const element = () => React.createElement(Segment, { side, onChange: (next: string) => changes.push(next) });
  const renderer = h.render(element());
  const node = (id: string) => renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === id)[0];
  return {
    h, changes, node,
    setSide: (next: 'buy' | 'sell') => { side = next; act(() => renderer.update(element())); },
    layout: (width: number) => act(() => node('order-side-segment').props.onLayout({ nativeEvent: { layout: { width } } })),
    thumb: () => renderer.root.findAll((n: any) => n.type === 'AnimatedView' && flatten(n.props.style).position === 'absolute' && flatten(n.props.style).width !== undefined)[0],
  };
}

describe('buy/sell segmented control', () => {
  it('shares one track and keeps the existing BUY/SELL colors on the moving thumb', () => {
    const s = segmentHarness();
    assert.equal(flatten(s.node('order-side-segment').props.style).backgroundColor !== undefined, true);
    // Before measurement the selected segment paints its own color.
    assert.equal(flatten(s.node(buy).props.style).backgroundColor, financial.buyAction);
    assert.equal(s.thumb() === undefined, true);
    s.layout(206);
    assert.equal(flatten(s.thumb().props.style).width, 100);
    assert.equal(flatten(s.node('order-side-thumb-buy').props.style).backgroundColor, financial.buyAction);
    assert.equal(flatten(s.node('order-side-thumb-sell').props.style).backgroundColor, financial.sellAction);
    assert.equal(flatten(s.node(buy).props.style).backgroundColor, undefined);
    assert.equal(flatten(s.node(buy).props.style).flex, 1);
    assert.equal(flatten(s.node(sell).props.style).flex, 1);
    assert.equal(flatten(s.node(buy).props.style).minHeight, 44);
    assert.equal(s.h.animations.length, 0, 'mount does not animate');
  });

  it('reports only a real change and leaves the selection to the caller', () => {
    const s = segmentHarness();
    act(() => s.node(buy).props.onPress());
    act(() => s.node(sell).props.onPress());
    assert.deepEqual(s.changes, ['sell']);
    assert.equal(s.node(buy).props.accessibilityState.selected, true);
    assert.equal(s.node('order-side-segment').props.accessibilityRole, 'tablist');
    assert.equal(s.node(sell).props.accessibilityRole, 'tab');
  });

  it('slides the thumb, and a quick second change continues from the current point to the final side', () => {
    const s = segmentHarness();
    s.layout(206);
    const thumbX = () => flatten(s.thumb().props.style).transform[0].translateX;
    const measured = thumbX();
    s.setSide('sell');
    s.setSide('buy');
    const [first, second] = s.h.animations;
    assert.deepEqual([first.options.toValue, second.options.toValue], [1, 0]);
    // The shared selection spring, same as every segmented control.
    const { selectionMotion } = s.h.load('src/components/common/SegmentedControl.tsx');
    assert.deepEqual([first.type, first.options.stiffness, first.options.damping], ['spring', selectionMotion.stiffness, selectionMotion.damping]);
    assert.equal(first.options.overshootClamping, true);
    assert.equal(first.options.useNativeDriver, true);
    assert.equal(first.value.animation === first, false, 'the first run was stopped');
    assert.equal(thumbX() === measured, true, 're-renders keep one native interpolation node');
    s.h.finish();
    assert.equal(second.value.value, 0);
    assert.equal(s.node(buy).props.accessibilityState.selected, true);
    assert.equal(s.node(sell).props.accessibilityState.selected, false);
  });

  it('a press tints only its target: no ink over the moving thumb, no measurement, no extra clock', (t) => {
    const h = interactionHarness('android');
    const Segment = h.load('src/screens/order/OrderSideSegment.tsx', {
      '../../components/common/ActionPressable': { default: h.ActionPressable, __esModule: true },
    }).default;
    const renderer = h.render(React.createElement(Segment, { side: 'buy', onChange() {} }));
    t.after(() => act(() => renderer.unmount()));
    const target = () => renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === sell)[0];
    const press = { nativeEvent: { pageX: 150, pageY: 20, locationX: 40, locationY: 20 } };
    act(() => target().props.onPressIn(press));
    const tint = () => target().findAll((n: any) => n.type === 'View' && n.props.pointerEvents === 'none' && !n.props.onLayout)[0];
    assert.equal(flatten(tint().props.style).opacity > 0, true, 'the pressed side is tinted at once');
    assert.equal(target().findAll((n: any) => typeof n.props.onLayout === 'function' && n.props.accessibilityElementsHidden === true).length, 0, 'no ink layer');
    assert.equal(h.animations.length, 0); assert.equal(h.measures.length, 0);
    act(() => target().props.onPressOut(press));
    assert.equal(flatten(tint().props.style).opacity, 0);
  });

  it('Reduced Motion moves the thumb without an animation', () => {
    const s = segmentHarness();
    s.h.reduced = true;
    s.layout(206);
    s.setSide('sell');
    assert.equal(s.h.animations.length, 0);
    assert.equal(s.node(sell).props.accessibilityState.selected, true);
  });
});

describe('futures 롱/숏 segment: the full names whenever they fit', () => {
  const FULL = { buy: '롱(Long)', sell: '숏(Short)' };
  function futuresSegment(compactAtFirst: boolean) {
    const h = interactionHarness('android');
    const Segment = h.load('src/screens/order/OrderSideSegment.tsx').default;
    const renderer = h.render(React.createElement(Segment, { side: 'buy', onChange() {}, labels: FULL, compactLabels: { buy: '롱', sell: '숏' },
      compactAtFirst, accessibilityLabels: FULL, testID: 'futures-direction', testIDs: { buy: 'futures-direction-long', sell: 'futures-direction-short' } }));
    const host = (id: string) => renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === id)[0];
    const sides = ['futures-direction-long', 'futures-direction-short'];
    return {
      host,
      shown: () => sides.map((id) => host(id).findAll((n: any) => n.type === 'Text').map((n: any) => n.props.children).join('|')).join(' / '),
      spoken: () => sides.map((id) => host(id).props.accessibilityLabel).join(' / '),
      layout: (width: number) => act(() => host('futures-direction').props.onLayout({ nativeEvent: { layout: { width } } })),
      measure: (long: number, short: number) => act(() => {
        const [a, b] = host('futures-direction-measure').findAll((n: any) => n.type === 'Text');
        a.props.onLayout({ nativeEvent: { layout: { width: long } } });
        b.props.onLayout({ nativeEvent: { layout: { width: short } } });
      }),
    };
  }

  it("starts from the caller's estimate, then follows the measured names: full when both fit their half, else 롱/숏", () => {
    const s = futuresSegment(false);
    assert.equal(s.shown(), '롱(Long)|롱(Long) / 숏(Short)|숏(Short)');
    // Track 206 → each half 100, less 4 + 4 padding: 92 for a name.
    s.layout(206);
    s.measure(60, 69);
    assert.equal(s.shown(), '롱(Long)|롱(Long) / 숏(Short)|숏(Short)');
    s.measure(60, 93);
    assert.equal(s.shown(), '롱|롱 / 숏|숏', 'one name too wide: both short, never a wrapped name');
    s.measure(60, 92.4);
    assert.equal(s.shown(), '롱(Long)|롱(Long) / 숏(Short)|숏(Short)', 'within half a point fits');
    s.layout(150);
    assert.equal(s.shown(), '롱|롱 / 숏|숏', 'a narrower track: 64 is too little');
    assert.equal(s.spoken(), '롱(Long) / 숏(Short)', 'the spoken names stay whole');
  });

  it('an estimate of "too narrow" is overruled once the names are measured to fit', () => {
    const s = futuresSegment(true);
    assert.equal(s.shown(), '롱|롱 / 숏|숏');
    s.layout(206);
    assert.equal(s.shown(), '롱|롱 / 숏|숏', 'the track alone decides nothing');
    s.measure(60, 69);
    assert.equal(s.shown(), '롱(Long)|롱(Long) / 숏(Short)|숏(Short)');
  });

  it('the measurer is never seen, touched or read aloud; 매수/매도 has none', () => {
    const s = futuresSegment(false);
    const measurer = s.host('futures-direction-measure');
    assert.deepEqual([measurer.props.pointerEvents, measurer.props.accessible, measurer.props['aria-hidden'], measurer.props.importantForAccessibility],
      ['none', false, true, 'no-hide-descendants']);
    const clip = flatten(measurer.props.style);
    assert.deepEqual([clip.position, clip.width, clip.height, clip.overflow], ['absolute', 0, 0, 'hidden']);
    const spot = segmentHarness();
    assert.equal(spot.node('order-side-segment-measure') === undefined, true);
  });
});

describe('order panel side change', () => {
  it('remounts a clean form for the new side behind a short fade, without motion under Reduced Motion', async (t) => {
    const h = inlineTradingHarness();
    h.method = null;
    await h.mount(); t.after(h.close);
    await h.selectOrderType('limit');
    await h.input(TEST_IDS.order.limitPriceInput, '700');
    await h.input(TEST_IDS.order.quantityInput, '1');
    assert.equal(h.freshForm(), false);
    h.animations.length = 0;
    await h.press(sell);
    // The form fade starts in the press handler; the thumb springs to the committed side.
    assert.deepEqual(h.animations.map((a: any) => [a.toValue, a.spring ? 'spring' : a.duration]), [[1, 180], [1, 'spring']]);
    // The new side starts at 시장가 with no draft.
    assert.equal(h.freshForm(), true);
    assert.equal(h.node(TEST_IDS.order.executeSubmit).props.label, '매도');
    h.reduced = true;
    await h.update();
    await h.press(buy);
    assert.equal(h.animations.length, 2);
    assert.equal(h.node(TEST_IDS.order.executeSubmit).props.label, '매수');
    assert.equal(h.freshForm(), true);
  });
});

const methods = (h: any) => ['market', 'limit', 'conditional', 'loc', 'protection']
  .filter((method) => h.node(`order-method-${method}`) !== undefined);

describe('주문방식 field and sheet', () => {
  it('starts at 시장가: one full-width field, the method on the left and a large ▼ on the right, no extra hint; nothing submits until the draft is valid', async (t) => {
    const h = inlineTradingHarness();
    h.method = null;
    await h.mount(); t.after(h.close);
    const field = h.node(TEST_IDS.order.typeSelect);
    assert.equal(field.props.accessibilityRole, 'button');
    assert.ok(flatten(field.props.style).minHeight >= 44);
    assert.equal(h.orderType(), '시장가');
    assert.equal(field.props.accessibilityLabel, '주문방식 시장가');
    assert.equal(field.props.accessibilityHint, '주문방식 목록을 엽니다');
    assert.equal(flatten(field.props.style).flexDirection, 'row');
    assert.equal(flatten(field.props.style).justifyContent, 'space-between');
    // 「주문방식 선택하기」 is gone; the value comes first and the triangle last.
    assert.equal(h.node('order-type-select-hint') === undefined, true);
    const hosts = field.findAll((n: any) => typeof n.type === 'string' && typeof n.props.testID === 'string')
      .map((n: any) => n.props.testID).filter((id: string) => id !== TEST_IDS.order.typeSelect);
    assert.deepEqual(hosts, ['order-type-select-value', 'order-type-select-chevron']);
    const triangle = flatten(h.node('order-type-select-chevron').props.style);
    assert.deepEqual([triangle.borderLeftWidth, triangle.borderTopWidth], [7, 9], 'the larger ▼ (14 × 9)');
    assert.equal(JSON.stringify(h.renderer.toJSON()).includes('주문방식 선택하기'), false);
    // The market draft is ready and empty: no limit price, no unselected notice.
    assert.equal(h.node(TEST_IDS.order.quantityInput).props.value, '');
    assert.equal(h.node(TEST_IDS.order.limitPriceInput) === undefined, true);
    assert.equal(h.node('order-method-required') === undefined, true);
    assert.equal(h.node(TEST_IDS.order.executeSubmit).props.state, 'disabled');
    await h.submit(TEST_IDS.order.executeSubmit);
    assert.equal(h.requests.length, 0);
    // The old segmented 시장가/지정가 pair is gone.
    assert.equal(h.node(TEST_IDS.order.typeToggleMarket) === undefined, true);
    assert.equal(h.node(TEST_IDS.order.typeToggleLimit) === undefined, true);
  });

  it('crypto BUY lists 시장가, 지정가 and a server-gated 조건주문; never LOC', async (t) => {
    const h = inlineTradingHarness();
    h.method = null;
    await h.mount(); t.after(h.close);
    await h.press(TEST_IDS.order.typeSelect);
    assert.equal(h.node(TEST_IDS.order.typeSelect).props.accessibilityState.expanded, true);
    assert.deepEqual(methods(h), ['market', 'limit', 'conditional']);
    // The server reports new Conditional BUY off: listed, not selectable.
    assert.equal(h.node('order-method-conditional').props.disabled, true);
    assert.equal(h.node('order-method-conditional-badge').props.children, '이용 불가');
    await h.press('order-method-conditional');
    assert.equal(h.orderType(), '시장가', 'a refused choice keeps the default');
    await h.press('order-method-market');
    assert.equal(h.node('order-method-market') === undefined, true, 'a choice closes the sheet');
    assert.equal(h.orderType(), '시장가');
    await h.press(TEST_IDS.order.typeSelect);
    assert.equal(h.node('order-method-market').props.accessibilityState.selected, true);
    assert.equal(h.node('order-method-limit').props.accessibilityState.selected, false);
  });

  for (const [assetType, expected, ready] of [
    ['domestic_stock', ['market', 'limit', 'conditional', 'loc'], { conditional: '이용 불가', loc: '이용 불가' }],
    // US follows the same server gates (2026-10-17): closed here.
    ['us_stock', ['market', 'limit', 'conditional', 'loc'], { conditional: '이용 불가', loc: '이용 불가' }],
  ] as const) {
    it(`${assetType} BUY lists four methods; new conditional/LOC follow the server`, async (t) => {
      const h = inlineTradingHarness();
      h.method = null;
      h.assetId = 'samsung';
      h.assets.samsung.assetType = assetType;
      await h.mount(); t.after(h.close);
      await h.press(TEST_IDS.order.typeSelect);
      assert.deepEqual(methods(h), expected);
      for (const [method, badge] of Object.entries(ready)) {
        assert.equal(h.node(`order-method-${method}`).props.disabled, true, method);
        assert.equal(h.node(`order-method-${method}-badge`).props.children, badge);
      }
    });
    it(`${assetType} SELL lists 시장가 and three server-gated methods (지정가 restored 2026-11-07 (3)), never 손절가/익절가`, async (t) => {
      const h = inlineTradingHarness();
      h.method = null;
      h.assetId = 'samsung';
      h.assets.samsung.assetType = assetType;
      await h.mount(); t.after(h.close);
      await h.press(sell);
      await h.press(TEST_IDS.order.typeSelect);
      assert.deepEqual(methods(h), ['market', 'limit', 'conditional', 'loc']);
      // Every one follows its (default off) server gate: the default
      // capabilities register limits but do not match them.
      for (const method of ['limit', 'conditional', 'loc']) {
        assert.equal(h.node(`order-method-${method}`).props.disabled, true, method);
        assert.equal(h.node(`order-method-${method}-badge`).props.children, '이용 불가');
      }
    });
  }

  it('us_stock: once the server lists US, 조건주문 and LOC open on both sides (and only for US)', async (t) => {
    const h = inlineTradingHarness();
    h.method = null;
    h.assetId = 'samsung';
    h.assets.samsung.assetType = 'us_stock';
    h.conditionalList = { tradingAccountId: 'general',
      capabilities: { enabled: true, canCreate: true, canCancel: true, canUseLimit: true, markets: ['KRX', 'CRYPTO_SPOT', 'US'], maxLivePerAccount: 20 },
      conditionalOrders: [], pagination: { limit: 100, offset: 0, total: 0, returned: 0, nextOffset: null } };
    h.sellList = { tradingAccountId: 'general',
      capabilities: { enabled: true, condition: { enabled: true, canCreate: true, canUseLimit: true },
        protection: { enabled: true, canCreate: true, canUseLimit: false }, canCancel: true, markets: ['KRX', 'CRYPTO_SPOT', 'US'], maxLivePerAccount: 30 },
      conditionalOrders: [], pagination: { limit: 100, offset: 0, total: 0, returned: 0, nextOffset: null } };
    h.orderCapabilities = { tradingAccountId: 'general', limitOrder: { enabled: true, autoExecutionEnabled: false },
      limitOnClose: { enabled: true, markets: ['US'], sides: ['buy'], attachedProtection: false },
      limitOnCloseSell: { enabled: true, markets: ['US'] } };
    await h.mount(); t.after(h.close);
    await h.press(TEST_IDS.order.typeSelect);
    for (const method of ['conditional', 'loc']) {
      assert.equal(h.node(`order-method-${method}`).props.disabled === true, false, method);
      assert.equal(h.node(`order-method-${method}-badge`) === undefined, true, method);
    }
    await h.press('order-method-market');
    await h.press(sell);
    await h.press(TEST_IDS.order.typeSelect);
    for (const method of ['conditional', 'loc'])
      assert.equal(h.node(`order-method-${method}`).props.disabled === true, false, `sell ${method}`);
  });

  it('each method has its own line icon (bolt, target, bell, clock); no arrow or circle glyphs, no 손절가/익절가 row', async (t) => {
    const h = inlineTradingHarness();
    h.method = null;
    h.assetId = 'samsung';
    h.assets.samsung.assetType = 'domestic_stock';
    await h.mount(); t.after(h.close);
    await h.press(TEST_IDS.order.typeSelect);
    assert.deepEqual(methods(h), ['market', 'limit', 'conditional', 'loc']);
    const paths = methods(h).map((method) => {
      const icon = h.node(`order-method-${method}-icon`);
      assert.equal(icon !== undefined, true, method);
      const drawn = icon.findAll((n: any) => n.type === 'Path');
      assert.equal(drawn.length, 1, method);
      assert.equal(icon.findAll((n: any) => n.type === 'Text').length, 0, `${method}: no text glyph`);
      // SVG props are not resolved by the themed StyleSheet: a semantic
      // sentinel (#0f00xx) would draw a near-black stroke in both appearances.
      const stroke = String(icon.findAll((n: any) => n.type === 'Svg')[0]?.props.stroke);
      assert.equal(/^#[0-9a-f]{6}$/i.test(stroke) && !Object.values(semantic).includes(stroke as never), true, `${method}: palette stroke ${stroke}`);
      return drawn[0].props.d;
    });
    assert.equal(new Set(paths).size, 4);
    const sheet = JSON.stringify(h.node('order-method-sheet') ? h.renderer.toJSON() : null);
    assert.equal(/[→↓◎◑]/.test(sheet), false, 'the character glyphs are gone');
    assert.equal(h.node('order-method-protection') === undefined, true, '손절가/익절가 stays off the method list');
  });

  it('the backdrop, the close button and Android back close the sheet without choosing', async (t) => {
    const h = inlineTradingHarness();
    h.method = 'limit';
    await h.mount(); t.after(h.close);
    await h.input(TEST_IDS.order.limitPriceInput, '700');
    for (const close of ['order-method-sheet-backdrop', 'order-method-sheet-close', 'back']) {
      await h.press(TEST_IDS.order.typeSelect);
      assert.equal(h.node('order-method-sheet') !== undefined, true);
      if (close === 'back') {
        let handled = false;
        await act(async () => { handled = h.backHandler(); });
        assert.equal(handled, true);
      } else await h.press(close);
      assert.equal(h.node('order-method-sheet') === undefined, true, close);
      assert.equal(h.orderType(), '지정가');
      assert.equal(h.node(TEST_IDS.order.limitPriceInput).props.value, '700', 'closing keeps the draft');
    }
  });

  it('a method change clears the draft and quote; re-choosing the same method keeps them', async (t) => {
    const h = inlineTradingHarness();
    await h.mount(); t.after(h.close);
    await h.input(TEST_IDS.order.quantityInput, '3');
    await h.selectOrderType('market');
    assert.equal(h.node(TEST_IDS.order.quantityInput).props.value, '3', 're-choosing the same method keeps inputs');
    await h.selectOrderType('limit');
    assert.equal(h.orderType(), '지정가');
    assert.equal(h.node(TEST_IDS.order.quantityInput).props.value, '');
    await h.input(TEST_IDS.order.limitPriceInput, '700');
    await h.input(TEST_IDS.order.quantityInput, '2');
    await h.selectOrderType('market');
    assert.equal(h.node(TEST_IDS.order.limitPriceInput) === undefined, true);
    assert.equal(h.node(TEST_IDS.order.quantityInput).props.value, '');
    await h.selectOrderType('limit');
    assert.equal(h.node(TEST_IDS.order.limitPriceInput).props.value, '', 'market cleared the limit price');
  });

  it('the sheet rises and falls with the shared sheet motion, and opens without motion under Reduced Motion', async (t) => {
    const h = inlineTradingHarness();
    h.method = null;
    await h.mount(); t.after(h.close);
    h.animations.length = 0;
    await h.press(TEST_IDS.order.typeSelect);
    assert.equal(h.animations.length, 0, 'it rises once it knows its own height');
    layoutSheets(h.renderer);
    await h.press('order-method-market');
    // Critically damped springs (InlineBottomSheet sheetMotion): rise ω 13, close ω 18.
    assert.deepEqual(h.animations.map((a: any) => [a.spring, a.toValue, a.stiffness, a.damping]), [[true, 1, 169, 26], [true, 0, 324, 36]]);
    h.reduced = true;
    await h.update();
    h.animations.length = 0;
    await h.press(TEST_IDS.order.typeSelect);
    assert.equal(h.node('order-method-sheet') !== undefined, true);
    await h.press('order-method-limit');
    assert.equal(h.animations.length, 0);
    assert.equal(h.orderType(), '지정가');
  });
});
