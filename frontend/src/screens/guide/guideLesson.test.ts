import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';
import { TEST_IDS } from '../../constants/testIds.ts';

const require = createRequire(import.meta.url);
const { interactionHarness, React, act, flatten } = require('../../../test/interactionTestHarness.cjs');

function setup(t: TestContext, home = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = interactionHarness();
  h.focused = true;
  h.native.SafeAreaView = 'SafeAreaView';
  h.scrolls = [];
  h.native.ScrollView = ({ ref, ...props }: any) => {
    React.useImperativeHandle(ref, () => ({ scrollTo: (options: any) => h.scrolls.push(options) }), []);
    return React.createElement('ScrollView', props);
  };
  const lessonModule = h.load('src/screens/guide/useOrderBookLesson.ts', {
    '@react-navigation/native': {
      useFocusEffect: (effect: () => void) => React.useEffect(() => h.focused ? effect() : undefined, [effect, h.focused]),
    },
  });
  h.rootRoutes = [];
  h.Screen = h.load(`src/screens/guide/${home ? 'GuideScreen' : 'MarketBasicsScreen'}.tsx`, {
    './useOrderBookLesson': lessonModule,
    '../../components/common/ActionPressable': { default: h.ActionPressable, __esModule: true },
    '../../app/navigation/navigationHooks': { useRootNavigation: () => ({ navigate: (...args: any[]) => h.rootRoutes.push(args) }) },
  }).default;
  h.routes = [];
  h.props = { navigation: { navigate: (route: string) => h.routes.push(route) } };
  h.renderer = h.render(React.createElement(h.Screen, h.props));
  h.find = (id: string) => h.renderer.root.findAll((node: any) => typeof node.type === 'string' && node.props.testID === id)[0];
  h.tick = (milliseconds: number) => act(() => t.mock.timers.tick(milliseconds));
  h.press = (id: string) => act(() => h.find(id).props.onPress());
  // Gradient buttons carry Animated style nodes (cyclic): keep each object once.
  h.text = () => {
    const seen = new WeakSet();
    return JSON.stringify(h.renderer.toJSON(), (_key, value) => {
      if (typeof value !== 'object' || value === null) return value;
      if (seen.has(value)) return undefined;
      seen.add(value);
      return value;
    });
  };
  h.update = () => act(() => h.renderer.update(React.createElement(h.Screen, h.props)));
  h.layout = (id: string, layout: { y?: number; height?: number }) => act(() =>
    h.find(id).props.onLayout({ nativeEvent: { layout } }),
  );
  h.viewport = (y: number, height = 568) => act(() =>
    h.renderer.root.findByType('ScrollView').props.onScroll({
      nativeEvent: { contentOffset: { y }, layoutMeasurement: { height } },
    }),
  );
  t.after(() => act(() => h.renderer.unmount()));
  return h;
}

const ids = TEST_IDS.guide;

function textContent(node: any): string {
  return typeof node === 'string' || typeof node === 'number'
    ? String(node)
    : (node.children ?? []).map(textContent).join('');
}

function assertReadableText(h: any) {
  for (const text of h.renderer.root.findAllByType('Text')) {
    const style = flatten(text.props.style);
    assert.equal(text.props.numberOfLines, undefined);
    assert.equal(text.props.ellipsizeMode, undefined);
    assert.notEqual(text.props.allowFontScaling, false);
    assert.notEqual(text.props.adjustsFontSizeToFit, true);
    assert.equal(style.height, undefined);
    assert.equal(style.maxHeight, undefined);
    if (style.fontSize !== undefined) {
      assert.ok(style.fontSize >= 14, textContent(text));
      assert.ok(style.lineHeight >= style.fontSize * 1.4, textContent(text));
    }
  }
}

function assertLessonContent(h: any) {
  const heading = h.renderer.root.findAllByType('Text').find((node: any) => node.props.children === '호가창 용어');
  const glossary = heading.parent.findAllByType('Text').slice(1).map(textContent);
  assert.deepEqual(glossary.filter((_text: string, index: number) => index % 2 === 0), [
    '호가창 (Order Book)',
    '현재가 (Last Price)',
    '매도호가 (Ask)',
    '매수호가 (Bid)',
    '매도잔량 / 매수잔량',
    '체결 / 체결량 (Trade / Trade Size)',
  ]);
  assert.equal(glossary[3], '가장 최근에 거래가 체결된 가격입니다. 이 가이드에서는 현재가를 최근 체결가격 기준으로 표시합니다. 매수·매도호가가 변하더라도 실제 체결이 발생하지 않으면 현재가는 변하지 않을 수 있습니다.');
  assert.equal(glossary[9], '각 가격에 아직 체결되지 않고 대기 중인 매도·매수 주문의 수량입니다.');
  assert.equal(glossary[11], '매수 주문과 매도 주문이 실제 거래로 성사되는 것을 체결이라 하며, 이때 실제로 거래된 수량을 체결량이라고 합니다.');
  const copy = h.renderer.root.findAllByType('Text').map(textContent).join('\n');
  assert.doesNotMatch(copy, /즉시 체결되는 것으로 단순화|주문 방식의 차이는 별도 가이드|실제 계정이나 시장 데이터와 연결되지|학습 진행도는 저장하지/);
  assert.doesNotMatch(copy, /스프레드|호가단위|매도 1호가|매수 1호가/);
  assert.deepEqual(h.find(ids.lastPrice).findAllByType('Text').map(textContent).filter((text: string) => !/원/.test(text)), ['현재가', '최근 체결가 기준']);
}

function assertPurchaseSummary(h: any, expected: {
  orderQuantity: number;
  orderAmount: number;
  orderAverage: number | null;
  holdingQuantity: number;
  holdingAmount: number;
  holdingAverage: number | null;
}) {
  const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`;
  for (const [id, label, average, quantity, amount, empty, scope] of [
    [ids.orderAverage, '이번 주문 평균 체결가', expected.orderAverage, expected.orderQuantity, expected.orderAmount, '체결 전', '이번 주문 체결'],
    [ids.holdingAverage, '전체 보유 평단가', expected.holdingAverage, expected.holdingQuantity, expected.holdingAmount, '보유 없음', '보유 수량'],
  ] as const) {
    const node = h.find(id);
    assert.equal(node.props.accessible, true);
    assert.ok(node.props.accessibilityLabel.startsWith(`${label} ${average === null ? empty : won(average)}.`));
    assert.ok(node.props.accessibilityLabel.includes(`${scope} ${quantity}주`));
    assert.ok(node.props.accessibilityLabel.includes(won(amount)));
    if (average === null) {
      assert.ok(!textContent(node).includes('÷'), 'no average is computed before a fill');
    } else {
      assert.ok(textContent(node).includes(`${won(amount)} ÷ ${quantity}주 = ${won(average)}`));
    }
  }
  assert.doesNotMatch(textContent(h.find(ids.purchaseSummary)), /NaN|Infinity/);
}

const noPurchases = {
  orderQuantity: 0, orderAmount: 0, orderAverage: null,
  holdingQuantity: 0, holdingAmount: 0, holdingAverage: null,
};
const firstPurchase = {
  orderQuantity: 3, orderAmount: 30030, orderAverage: 10010,
  holdingQuantity: 3, holdingAmount: 30030, holdingAverage: 10010,
};
const partialSecondPurchase = {
  orderQuantity: 5, orderAmount: 50100, orderAverage: 10020,
  holdingQuantity: 8, holdingAmount: 80130, holdingAverage: 10016.25,
};
const allPurchases = {
  orderQuantity: 8, orderAmount: 80190, orderAverage: 10023.75,
  holdingQuantity: 11, holdingAmount: 110220, holdingAverage: 10020,
};

function assertRenderOrder(h: any, nodes: any[]) {
  const tree = h.renderer.root.findAll((node: any) => typeof node.type === 'string');
  const positions = nodes.map((node) => tree.indexOf(node));
  assert.ok(positions.every((position, index) => position >= 0 && (index === 0 || position > positions[index - 1])), `render positions: ${positions.join(', ')}`);
}

function header(h: any, title: string) {
  return h.renderer.root.findAllByType('Text').find((node: any) => node.props.accessibilityRole === 'header' && node.props.children === title);
}

function assertUniqueTestIds(h: any) {
  const testIds = h.renderer.root.findAll((node: any) => typeof node.type === 'string' && node.props.testID).map((node: any) => node.props.testID);
  assert.equal(testIds.length, new Set(testIds).size);
}

describe('guide home and market basics lesson', () => {
  it('opens all five available guides with the existing touch surface', (t) => {
    const h = setup(t, true);
    const buttons = h.renderer.root.findAllByType('Pressable');
    assert.equal(buttons.length, 5);
    assert.equal(buttons[0].props.testID, ids.marketBasicsCard);
    assert.equal(buttons[0].props.accessibilityRole, 'button');
    h.press(ids.marketBasicsCard);
    assert.deepEqual(h.routes, ['MarketBasics']);
    h.press('guide-candles-card');
    h.press('guide-order-types-card');
    assert.deepEqual(h.routes, ['MarketBasics', 'Candles', 'OrderTypes']);
    for (const route of ['StockCharacteristics', 'EtfIndex']) h.press(`guide-topic-card-${route}`);
    assert.deepEqual(h.routes, ['MarketBasics', 'Candles', 'OrderTypes', 'StockCharacteristics', 'EtfIndex']);
    for (const title of ['시장기초', '캔들', '주문방식', '주식특성', 'ETF와 지수']) assert.ok(h.text().includes(title));
    assert.equal(h.renderer.root.findAllByType('Text').filter((node: any) => node.props.children === '준비 중').length, 0);
    assert.equal(h.renderer.root.findAllByType('Text').filter((node: any) => node.props.children === '가이드').length, 0);
    // The shared touch feedback: the card's own ink layer starts at the touch.
    const layer = buttons[0].findAll((node: any) => node.type === 'View' && node.props.accessibilityElementsHidden === true && typeof node.props.onLayout === 'function')[0];
    act(() => layer.props.onLayout({ nativeEvent: { layout: { width: 300, height: 90 } } }));
    act(() => buttons[0].props.onPressIn({ nativeEvent: { pageX: 120, pageY: 210, locationX: 20, locationY: 10 } }));
    const ink = h.renderer.root.findAllByType('Pressable')[0].findAll((node: any) => node.type === 'View' && typeof node.props.onLayout === 'function')[0].findAllByType('AnimatedView')[0];
    assert.equal(flatten(ink.props.style).opacity.value.value, 1, 'available card keeps the shared pressed surface');
  });

  it('shows the resting book, visibly executes each price level in order, then fully resets', (t) => {
    const h = setup(t);
    const row = (price: number) => h.find(ids.ask(price));
    const lastPrice = () => {
      const label = h.find(ids.lastPrice).props.accessibilityLabel;
      assert.match(label, /^현재가 10,0[0-3]0원\. 최근 체결가 기준$/);
      return label;
    };
    const bids = () => [9990, 9980, 9970].map((price) => h.find(ids.bid(price)).props.accessibilityLabel);
    const initialBids = bids();
    const initialAsks = [10030, 10020, 10010].map((price) => row(price).props.accessibilityLabel);
    assert.match(lastPrice(), /10,000원/);
    assert.equal(h.find(ids.buyEight) === undefined, true);
    assert.equal(h.find(ids.restart) === undefined, true);
    assertLessonContent(h);
    assertPurchaseSummary(h, noPurchases);
    h.layout(ids.exercise(1), { y: 200 });
    h.layout(ids.orderBook, { y: 80 });
    h.layout(ids.ask(10010), { y: 120, height: 50 });
    h.viewport(700);

    const firstPress = h.find(ids.buyThree).props.onPress;
    act(() => { firstPress(); firstPress(); });
    assert.deepEqual(h.scrolls[0], { y: 400, animated: false }, 'only reveal the execution row');
    assert.match(row(10010).props.accessibilityLabel, /잔량 3주.*체결 대상/);
    assert.equal(h.find(ids.buyThree).props.disabled, true);
    assert.notEqual(flatten(row(10010).props.style).borderColor, 'transparent');
    assert.match(lastPrice(), /10,000원/);
    assertPurchaseSummary(h, noPurchases);
    h.tick(1000);
    assert.match(row(10010).props.accessibilityLabel, /잔량 0주.*3주 체결/);
    assert.match(lastPrice(), /10,010원/);
    assertPurchaseSummary(h, firstPurchase);
    h.tick(1300);
    assert.equal(row(10010), undefined);
    assert.match(row(10020).props.accessibilityLabel, /잔량 5주.*최우선 매도호가/);
    assert.ok(h.text().includes('대기 중인 매도호가가 실제 매수 주문에 의해 순차적으로 체결되면서 거래 가격이 형성됩니다.'));
    assert.ok(h.text().includes('가장 최근 체결가격이 10,010원이 되면서 현재가도 10,010원으로 변경됩니다.'));
    assert.equal(h.find(ids.buyEight).props.disabled, false);
    assertPurchaseSummary(h, firstPurchase);

    const secondPress = h.find(ids.buyEight).props.onPress;
    act(() => { secondPress(); secondPress(); });
    assert.match(row(10020).props.accessibilityLabel, /체결 대상/);
    assert.equal(h.find(ids.buyEight).props.disabled, true);
    assertPurchaseSummary(h, { ...firstPurchase, orderQuantity: 0, orderAmount: 0, orderAverage: null });
    h.tick(1000);
    assert.match(row(10020).props.accessibilityLabel, /잔량 0주.*5주 체결/);
    assert.match(lastPrice(), /10,020원/);
    assert.ok(h.text().includes('매수 요청 중 3주가 남았습니다'));
    assertPurchaseSummary(h, partialSecondPurchase);
    h.tick(1300);
    assert.equal(row(10020), undefined);
    assert.match(row(10030).props.accessibilityLabel, /잔량 8주.*최우선 매도호가.*체결 대상/);
    assertPurchaseSummary(h, partialSecondPurchase);
    h.tick(1200);
    assert.match(row(10030).props.accessibilityLabel, /잔량 5주.*3주 체결/);
    assert.match(lastPrice(), /10,030원/);
    assertPurchaseSummary(h, allPurchases);
    h.tick(1300);
    assert.equal(h.find(ids.buyEight) === undefined, true);
    assert.ok(h.text().includes('핵심 정리'));
    assert.ok(h.text().includes('10,020원에서 5주, 10,030원에서 3주'));
    assert.ok(h.text().includes('마지막 체결가격이 10,030원이므로 현재가 역시 10,030원으로 변경됩니다.'));
    const summary = h.renderer.root.findAllByType('Text').find((node: any) => node.props.children === '핵심 정리');
    assert.deepEqual(summary.parent.findAllByType('Text').slice(1, 6).map(textContent), [
      '1. 호가창에는 가격대별로 대기 중인 매수·매도 주문과 잔량이 표시됩니다.',
      '2. 거래는 매수 주문과 매도 주문이 실제로 체결될 때 발생합니다.',
      '3. 현재가는 가장 최근에 거래가 체결된 가격을 기준으로 표시됩니다.',
      '4. 매수 주문이 더 높은 가격대의 매도호가까지 순차적으로 체결되면 현재가가 상승할 수 있습니다.',
      '5. 평균 매입단가는 체결가격과 수량을 함께 반영합니다. 이번 주문의 평균 체결가와 전체 보유 평단가는 계산에 포함하는 범위가 다릅니다.',
    ]);
    assertLessonContent(h);
    assertPurchaseSummary(h, allPurchases);
    const fills = h.find(ids.orderFills).findAllByType('Text').map(textContent);
    assert.deepEqual(fills, [
      '실습 2 · 8주 매수',
      '이번 주문 체결 수량: 8주 / 8주',
      '10,020원 × 5주 = 50,100원',
      '10,030원 × 3주 = 30,090원',
    ]);
    assert.deepEqual(bids(), initialBids, 'buying only consumes the resting sell orders');

    h.press(ids.restart);
    assert.match(lastPrice(), /10,000원/);
    assert.deepEqual([10030, 10020, 10010].map((price) => row(price).props.accessibilityLabel), initialAsks);
    assert.equal(h.find(ids.buyThree).props.disabled, false);
    assert.equal(h.find(ids.buyEight) === undefined, true);
    assert.equal(h.find(ids.restart) === undefined, true);
    assert.ok(!h.text().includes('실습 1 · 체결 결과'));
    assertPurchaseSummary(h, noPurchases);
    h.tick(10000);
    assert.match(lastPrice(), /10,000원/, 'no stale execution survives reset');
    h.press(ids.buyThree);
    h.tick(1000);
    assert.match(lastPrice(), /10,010원/, 'the initial fixture remains reusable');
    assertPurchaseSummary(h, firstPurchase);
  });

  it('pauses while blurred, cancels on unmount, and opens a fresh lesson', (t) => {
    const h = setup(t);
    h.press(ids.buyThree);
    h.focused = false;
    h.update();
    h.tick(10000);
    assert.match(h.find(ids.lastPrice).props.accessibilityLabel, /10,000원/);
    assertPurchaseSummary(h, noPurchases);
    h.focused = true;
    h.update();
    h.tick(1000);
    assert.match(h.find(ids.lastPrice).props.accessibilityLabel, /10,010원/);
    assertPurchaseSummary(h, firstPurchase);
    h.update();
    assertPurchaseSummary(h, firstPurchase);
    const clear = t.mock.method(globalThis, 'clearTimeout');
    act(() => h.renderer.unmount());
    assert.ok(clear.mock.callCount() > 0);
    h.tick(10000);
    h.renderer = h.render(React.createElement(h.Screen, h.props));
    assert.match(h.find(ids.lastPrice).props.accessibilityLabel, /10,000원/);
    assert.equal(h.find(ids.buyThree).props.disabled, false);
    assertPurchaseSummary(h, noPurchases);
  });

  it('keeps text results and accessible quote labels, with unrestricted large-font layouts', (t) => {
    const h = setup(t);
    assert.equal(h.find(ids.executionStatus).props.accessibilityLiveRegion, 'polite');
    for (const [width, fontScale] of [[280, 1], [320, 1], [320, 1.3], [320, 2], [320, 3]]) {
      h.dimensions = { width, height: 568, fontScale };
      h.update();
      assert.equal(h.renderer.root.findAllByType('ScrollView').length, 1);
      assertReadableText(h);
      const quote = h.find(ids.ask(10010));
      assert.equal(quote.props.accessible, true);
      assert.match(quote.props.accessibilityLabel, /매도, 가격 10,010원, 잔량 3주/);
      assert.match(h.find(ids.bid(9990)).props.accessibilityLabel, /매수, 가격 9,990원, 잔량 4주/);
      assert.ok(quote.findAllByType('View').some((view: any) => flatten(view.props.style).flexDirection === (width / fontScale < 240 ? 'column' : 'row')));
      const price = h.find(ids.lastPrice).findAllByType('Text').find((node: any) => textContent(node) === '10,000원');
      assert.equal(flatten(price.props.style).maxWidth, '100%', 'large centered prices wrap within the book');
    }
    h.layout(ids.exercise(1), { y: 200 });
    h.layout(ids.orderBook, { y: 80 });
    h.layout(ids.ask(10010), { y: 650, height: 200 });
    h.viewport(1200);
    h.press(ids.buyThree);
    assert.deepEqual(h.scrolls.at(-1), { y: 930, animated: false }, 'the active quote stays visible with enlarged text');
    h.tick(1000);
    assertReadableText(h);
    h.tick(1300);
    h.press(ids.buyEight);
    for (const delay of [1000, 1300, 1200, 1300]) {
      h.tick(delay);
      assertReadableText(h);
    }
    for (const label of ['시장 가격은 어떻게 형성될까요?', '실습 2 · 체결 결과', '처음부터']) {
      const text = h.renderer.root.findAllByType('Text').find((node: any) => node.props.children === label);
      const minimum = label === '시장 가격은 어떻게 형성될까요?' ? 24 : label === '처음부터' ? 16 : 19;
      assert.ok(flatten(text.props.style).fontSize >= minimum);
    }
  });

  it('keeps each result and its purchase values before the next exercise, preserving the first snapshot', (t) => {
    const h = setup(t);
    assert.equal(h.find(ids.exercise(2)) === undefined, true);
    assertRenderOrder(h, [header(h, '실습 1 · 3주 매수'), h.find(ids.orderBook), h.find(ids.buyThree)]);
    h.press(ids.buyThree);
    h.tick(1000);
    h.tick(1300);
    assertRenderOrder(h, [
      h.find(ids.firstSnapshot(ids.orderBook)),
      header(h, '실습 1 · 체결 결과'),
      h.find(ids.purchaseSummary), h.find(ids.orderAverage), h.find(ids.holdingAverage),
      header(h, '실습 2 · 여러 가격대 체결'), h.find(ids.orderBook), h.find(ids.buyEight),
    ]);
    assertPurchaseSummary(h, firstPurchase);
    assert.equal(h.find(ids.buyThree) === undefined, true);
    const second = h.find(ids.exercise(2));
    assert.ok(second.findAll((node: any) => node === h.find(ids.orderBook)).length > 0);
    assert.match(h.find(ids.lastPrice).props.accessibilityLabel, /현재가 10,010원/);
    assert.equal(h.find(ids.ask(10010)) === undefined, true);
    assert.match(h.find(ids.ask(10020)).props.accessibilityLabel, /잔량 5주/);
    assert.match(h.find(ids.ask(10030)).props.accessibilityLabel, /잔량 8주/);
    assertUniqueTestIds(h);

    h.press(ids.buyEight);
    const frozen = { ...h, find: (id: string) => h.find(ids.firstSnapshot(id)) };
    assertPurchaseSummary(frozen, firstPurchase);
    h.tick(1000);
    assert.match(h.find(ids.ask(10020)).props.accessibilityLabel, /잔량 0주.*5주 체결/);
    assertPurchaseSummary(h, partialSecondPurchase);
    assertPurchaseSummary(frozen, firstPurchase);
    assert.match(frozen.find(ids.ask(10020)).props.accessibilityLabel, /잔량 5주/);
    h.tick(1300);
    assert.equal(h.find(ids.ask(10020)) === undefined, true);
    h.tick(1200);
    assert.match(h.find(ids.ask(10030)).props.accessibilityLabel, /잔량 5주.*3주 체결/);
    assert.ok(second.findAll((node: any) => node === h.find(ids.ask(10030))).length > 0);
    assert.match(frozen.find(ids.ask(10030)).props.accessibilityLabel, /잔량 8주/);
    assert.match(frozen.find(ids.lastPrice).props.accessibilityLabel, /현재가 10,010원/);
    h.tick(1300);
    assertRenderOrder(h, [
      h.find(ids.result(1)), frozen.find(ids.purchaseSummary),
      h.find(ids.exercise(2)), h.find(ids.orderBook),
      header(h, '실습 2 · 체결 결과'), h.find(ids.purchaseSummary),
      header(h, '호가창 용어'), header(h, '핵심 정리'),
    ]);
    assertPurchaseSummary(h, allPurchases);
    assertPurchaseSummary(frozen, firstPurchase);
    assertUniqueTestIds(h);

    h.press(ids.restart);
    assert.equal(h.find(ids.exercise(2)) === undefined, true);
    assert.equal(frozen.find(ids.orderBook) === undefined, true);
    assert.equal(frozen.find(ids.purchaseSummary) === undefined, true);
    assertPurchaseSummary(h, noPurchases);
    assert.deepEqual(h.scrolls.at(-1), { y: 0, animated: false });
  });

  for (const fontScale of [1, 3]) {
    it(`reveals only exercise 2's active row on a narrow screen at font scale ${fontScale}`, (t) => {
      const h = setup(t);
      h.dimensions = { width: 280, height: 568, fontScale };
      h.update();
      h.layout(ids.exercise(1), { y: 200 });
      h.layout(ids.orderBook, { y: 80 });
      h.layout(ids.ask(10010), { y: 120, height: 60 });
      h.viewport(350);
      h.press(ids.buyThree);
      assert.equal(h.scrolls.length, 0, 'an already visible row causes no scroll');
      h.tick(1000);
      h.tick(1300);

      const exerciseY = 5000;
      h.layout(ids.exercise(2), { y: exerciseY });
      h.layout(ids.orderBook, { y: 240 });
      h.layout(ids.ask(10020), { y: 260, height: 160 });
      h.layout(ids.ask(10030), { y: 100, height: 160 });
      h.viewport(6200);
      h.press(ids.buyEight);
      assert.deepEqual(h.scrolls, [{ y: 5500, animated: false }]);
      h.tick(1000);
      assertPurchaseSummary(h, partialSecondPurchase);
      h.tick(1300);
      assert.deepEqual(h.scrolls.at(-1), { y: 5340, animated: false });
      assert.ok(h.scrolls.every((scroll: any) => scroll.y >= exerciseY), 'never returns to exercise 1 or its results');
      h.tick(1200);
      h.tick(1300);
      assertPurchaseSummary(h, allPurchases);
      assertReadableText(h);
    });
  }

  it('waits for exercise 2 measurements and leaves visible rows in place', (t) => {
    const h = setup(t);
    h.layout(ids.exercise(1), { y: 200 });
    h.layout(ids.orderBook, { y: 80 });
    h.layout(ids.ask(10010), { y: 120, height: 60 });
    h.viewport(350);
    h.press(ids.buyThree);
    h.tick(1000);
    h.tick(1300);
    h.viewport(5400);
    h.press(ids.buyEight);
    assert.equal(h.scrolls.length, 0, 'missing second-exercise measurements never reuse the first book');
    h.layout(ids.exercise(2), { y: 5000 });
    h.layout(ids.ask(10020), { y: 260, height: 160 });
    h.layout(ids.orderBook, { y: 240 });
    assert.equal(h.scrolls.length, 0, 'the measured target already fits in the viewport');
    h.tick(1000);
    assertPurchaseSummary(h, partialSecondPurchase);
    assert.equal(h.scrolls.length, 0, 'a fill alone does not force a scroll');
  });

  it('states the simulation, links its protection notice and runs both buys on the app primary fill', (t) => {
    const h = setup(t);
    const texts = h.renderer.root.findAllByType('Text').map(textContent);
    assert.equal(texts.includes('호가창은 현재 거래소에 제출되어 대기 중인 주문을 보여줍니다.'), false);
    const link = h.find(ids.executionGapLink);
    assert.equal(link.props.accessibilityRole, 'link');
    assert.equal(link.props.accessibilityLabel, '모의투자에서 발생하는 거래는 실제 호가창에 적용되지 않습니다. 대신 체결괴리 방지시스템이 적용됩니다.');
    assert.equal(textContent(link), '모의투자에서 발생하는 거래는 실제 호가창에 적용되지 않습니다. 대신 체결괴리 방지시스템이 적용됩니다.');
    const term = link.findAll((node: any) => node.type === 'Text' && node.props.children === '체결괴리 방지시스템')[0];
    const style = flatten(term.props.style);
    assert.equal(style.textDecorationLine, 'underline', 'the link reads as a link, not body text');
    assert.equal(style.fontWeight, '700');
    assert.equal(flatten(link.props.style).minHeight >= 44, true);
    h.press(ids.executionGapLink);
    assert.deepEqual(h.rootRoutes, [['MainTabs', { screen: 'MyTab', params: {
      screen: 'Notices', initial: false, params: { noticeId: 'execution-gap-protection' },
    } }]]);
    // The app's primary action background: one flat brand-blue layer (2026-12-12; it was a two-stop gradient).
    const gradient = (id: string) => {
      const fills = h.find(id).findAll((node: any) => node.type?.name === 'PrimaryButtonBackground')
        .map((layer: any) => flatten(layer.findAll((node: any) => typeof node.type === 'string')[0].props.style).backgroundColor);
      return fills.length === 1 && fills[0] === '#326FE5' && h.find(id).findAll((node: any) => node.type === 'LinearGradient').length === 0;
    };
    assert.equal(gradient(ids.buyThree), true);
    h.press(ids.buyThree);
    h.tick(1000);
    h.tick(1300);
    assert.equal(gradient(ids.buyEight), true);
  });

  it('enlarges home typography without restricting card text or button labels', (t) => {
    const h = setup(t, true);
    assertReadableText(h);
    assert.equal(h.renderer.root.findAllByType('ScrollView').length, 1);
    const texts = h.renderer.root.findAllByType('Text');
    // The header already says 가이드: no repeated introduction or section title.
    for (const removed of ['기초 가이드', '시장 구조와 투자에 필요한 핵심 개념을 직접 체험하며 학습합니다.']) {
      assert.equal(texts.some((node: any) => textContent(node) === removed), false, removed);
    }
    assert.equal(texts.some((node: any) => textContent(node).includes('이용 가능')), false);
    for (const label of ['시장기초', '캔들', '주문방식', '주식특성']) {
      const text = texts.find((node: any) => node.props.children === label);
      assert.ok(flatten(text.props.style).fontSize >= 19);
    }
    // Each card: a larger number than before (14) that stays below a heavy title
    // in weight balance, and a visible 학습 시작 button inside the one touch target.
    const numbers = texts.filter((node: any) => /^0\d$/.test(textContent(node)));
    assert.equal(numbers.length, 5);
    for (const number of numbers) {
      const style = flatten(number.props.style);
      assert.equal(style.fontSize > 20 && style.fontSize <= 28, true);
      assert.equal(style.fontWeight, '800');
    }
    const cards = h.renderer.root.findAllByType('Pressable');
    for (const card of cards) {
      const start = card.findAll((node: any) => typeof node.type === 'string' && node.props.testID === `${card.props.testID}-start`)[0];
      assert.equal(start !== undefined && textContent(start) === '학습 시작', true, card.props.testID);
      assert.equal(flatten(start.props.style).minHeight >= 44, true);
      assert.match(card.props.accessibilityLabel, /학습 시작$/);
      assert.doesNotMatch(card.props.accessibilityLabel, /이용 가능/);
    }
    for (const text of h.renderer.root.findAllByType('Text')) {
      if (textContent(text).endsWith('합니다.') || textContent(text).endsWith('살펴봅니다.')) {
        assert.ok(flatten(text.props.style).fontSize >= 16);
      }
    }
  });
});
