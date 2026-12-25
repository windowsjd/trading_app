import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const React = require('react');
const Renderer = require('react-test-renderer');
const { load } = require('../../../test/ledgerTestHarness.cjs');
const bridge = require('./questGuideBridge.ts');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SCREEN = { x: 0, y: 0, width: 390, height: 844 };
const VIEWPORT = { x: 0, y: 100, width: 390, height: 660 };

function harness(reducedMotion = false, insets = { top: 47, bottom: 34, left: 0, right: 0 }) {
  const h: any = { loops: [], timings: [], reveals: [], actions: [], rects: { root: SCREEN, viewport: VIEWPORT, target: { x: 24, y: 300, width: 120, height: 80 },
    quote: { x: 24, y: 420, width: 300, height: 60 } } };
  class Value {
    value: number;
    constructor(value: number) { this.value = value; }
    setValue(value: number) { this.value = value; }
    interpolate(config: unknown) { return { interpolate: config }; }
  }
  const animation = (value?: Value, toValue?: number) => ({ start() { if (value && toValue !== undefined) value.setValue(toValue); }, stop() {} });
  const native = {
    View: 'View', Text: 'Text', ScrollView: 'ScrollView', ActivityIndicator: 'ActivityIndicator',
    StyleSheet: { create: (styles: unknown) => styles, absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }, absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 } },
    Platform: { OS: 'ios' },
    Easing: { out: () => () => 0, in: () => () => 0, quad: () => 0, cubic: () => 0 },
    AccessibilityInfo: { announceForAccessibility: (text: string) => { h.announced = text; (h.announcements ??= []).push(text); } },
    Keyboard: { addListener: (event: string, listener: (event: unknown) => void) => { (h.keyboard ??= {})[event] = listener; return { remove() {} }; } },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    Animated: {
      View: 'Animated.View', Value,
      timing: (value: Value, config: { toValue: number }) => { h.timings.push(config); return animation(value, config.toValue); },
      spring: (value: Value, config: { toValue: number }) => animation(value, config.toValue),
      sequence: () => animation(),
      parallel: () => animation(),
      loop: (_animation: unknown, config: unknown) => { h.loops.push(config); return animation(); },
    },
  };
  const Overlay = load(resolve('src/features/quest/QuestGuideOverlay.tsx'), {
    'react-native': native,
    'react-native-svg': { default: 'Svg', Path: 'Path', Circle: 'Circle', Defs: 'Defs', LinearGradient: 'LinearGradient', Rect: 'Rect', Stop: 'Stop', __esModule: true },
    'react-native-safe-area-context': { useSafeAreaInsets: () => insets },
    './questGuideBridge': bridge,
  }).default;
  const measurable = (key: string) => ({ measureInWindow: (callback: (...args: number[]) => void) => {
    const rect = h.rects[key];
    callback(rect.x, rect.y, rect.width, rect.height);
  } });
  h.cleanups = [
    bridge.questGuideTarget('fx-viewport')(measurable('viewport')),
    bridge.questGuideTarget('fx-amount')(measurable('target')),
    bridge.questGuideTarget('fx-quote-title')(measurable('quote')),
  ];
  bridge.registerQuestGuideReveal('fx', (node: unknown) => h.reveals.push(node));
  const createNodeMock = (element: any) => element.props.testID === 'quest-guide-overlay' ? measurable('root') : null;
  h.render = async (view: unknown) => {
    h.currentView = view;
    const element = React.createElement(Overlay, { view, quest: 'exchange', reducedMotion, notice: h.notice ?? false, onAction: (...args: unknown[]) => h.actions.push(args) });
    await Renderer.act(async () => {
      if (h.renderer) h.renderer.update(element);
      else h.renderer = Renderer.create(element, { createNodeMock });
    });
  };
  h.find = (id: string) => h.renderer.root.findAll((node: any) => node.props.testID === id && typeof node.type === 'string')[0];
  h.has = (id: string) => h.find(id) !== undefined;
  h.close = async () => {
    await Renderer.act(async () => h.renderer.unmount());
    for (const cleanup of h.cleanups) cleanup?.();
    bridge.registerQuestGuideReveal('fx', null);
  };
  return h;
}

const card = { title: '환전 금액', body: '바꿀 원화 금액을 입력해 주세요.', hint: null, tone: 'info', stepLabel: '3/6', next: 'enabled', busy: false, actions: ['exit'] };
const spotlight = (key = '1:fx:2:ok', overrides: Record<string, unknown> = {}) =>
  ({ kind: 'spotlight', key, anchor: '1:fx:2:fx-amount', screen: 'fx', step: 2, targets: ['fx-amount'], placement: 'auto', card, ...overrides });
const flat = (style: unknown): Record<string, unknown> => Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : (style as Record<string, unknown>) ?? {};
// The card's natural heights, as the native layout reports them.
const layout = (height: number) => ({ nativeEvent: { layout: { height } } });
const measureCard = (h: any, text: number, actions = 44, head = 50) => Renderer.act(async () => {
  h.find('quest-guide-head')?.props.onLayout(layout(head));
  h.find('quest-guide-instruction').props.onLayout(layout(text));
  h.find('quest-guide-actions').props.onLayout(layout(actions));
});
// One measurement: a moving or settling target is re-measured sooner (48ms),
// one that holds still every 160ms; advancing 160ms covers either.
const tick = (t: any) => Renderer.act(async () => {
  t.mock.timers.tick(160);
  await new Promise(resolve => setImmediate(resolve));
});
const fades = (h: any) => h.timings.filter((config: any) => config.toValue === 1).length;

describe('QuestGuideOverlay', () => {
  it('spotlights the measured target only once it holds still, without taking its touches', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    await h.render(spotlight());
    t.after(h.close);
    assert.equal(h.has('quest-guide-ring'), false, 'first measurement only arms the spotlight');
    await tick(t);
    assert.equal(h.has('quest-guide-ring'), true);
    const ring = flat(h.find('quest-guide-ring').props.style);
    // 6px around the target, in overlay coordinates.
    assert.deepEqual([ring.left, ring.top, ring.width, ring.height], [18, 294, 132, 92]);
    assert.equal(h.find('quest-guide-ring').props.pointerEvents, 'none');
    assert.equal(h.find('quest-guide-spotlight').props.pointerEvents, 'none');
    assert.equal(h.find('quest-guide-overlay').props.pointerEvents, 'box-none');
    assert.equal(h.find('quest-guide-card').props.pointerEvents === undefined, true, 'only the card is touchable');
    // A steady ring: no pulse loop, no scale, and one ~220ms fade-in for the step.
    assert.equal(h.loops.length, 0, 'no repeating pulse');
    assert.equal(ring.transform === undefined, true, 'never scales');
    assert.equal(ring.borderWidth, 3);

    // The card is placed after it is measured, beside (not on) the target.
    assert.equal(flat(h.find('quest-guide-card').props.style).opacity, 0);
    await measureCard(h, 90);
    assert.deepEqual(h.timings.map((config: any) => [config.toValue, config.duration]), [[1, 220], [1, 220]], 'dim, then ring and card: once');
    const placed = flat(h.find('quest-guide-card').props.style);
    assert.equal(placed.opacity === 0, false);
    assert.equal(placed.maxHeight, undefined, 'room enough: no scrolling');
    assert.equal(h.has('quest-guide-head'), true, 'full card with the quest label and title');
    const top = placed.top as number;
    assert.equal(top + 230 <= 294 || top >= 386, true, 'card does not cover the highlighted control');
    assert.equal(top >= VIEWPORT.y && top + 230 <= VIEWPORT.y + VIEWPORT.height, true, 'inside the visible screen area');
    await Renderer.act(async () => h.find('quest-guide-next').props.onPress());
    await Renderer.act(async () => h.find('quest-guide-exit').props.onPress());
    assert.deepEqual(h.actions, [['next', 2], ['exit', 2]]);
    assert.match(h.announced, /환전 금액/);
  });

  it('updates the card in place when the same step changes state (no blink)', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    await h.render(spotlight('1:fx:2:empty', { card: { ...card, next: 'disabled', hint: '금액을 입력하면 다음으로 넘어갈 수 있어요.' } }));
    t.after(h.close);
    await tick(t);
    await measureCard(h, 110);
    const before = h.find('quest-guide-card');
    assert.equal(flat(before.props.style).opacity === 0, false);
    await h.render(spotlight('1:fx:2:ok'));
    const after = h.find('quest-guide-card');
    assert.equal(after === before, true, 'same mounted card, new content');
    assert.equal(flat(after.props.style).opacity === 0, false, 'never hidden between states');
    assert.equal(h.find('quest-guide-next').props.accessibilityState.disabled, false);
  });

  it('says a short balance inside the card, beside its own 이체하기 and the waiting 다음', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    const short = { ...card, title: '금액과 수량', next: 'disabled', notice: '잔액이 부족합니다.', actions: ['transfer', 'exit'] };
    await h.render(spotlight('1:fx:2:practice:short', { card: short }));
    t.after(h.close);
    await tick(t);
    await measureCard(h, 90, 92);
    const cardNode = h.find('quest-guide-card');
    const notice = h.find('quest-guide-form-notice');
    assert.equal(notice.props.children, '잔액이 부족합니다.');
    assert.equal(cardNode.findAll((node: any) => node.props.testID === 'quest-guide-form-notice').length > 0, true, 'inside the card');
    assert.equal(h.find('quest-guide-actions').findAll((node: any) => node === notice).length, 1, 'with the actions, outside the scrolling text');
    assert.equal(h.find('quest-guide-text').findAll((node: any) => node.props.testID === 'quest-guide-form-notice').length, 0);
    assert.equal(h.find('quest-guide-transfer').props.accessibilityLabel, '이체하기');
    assert.equal(h.find('quest-guide-next').props.accessibilityState.disabled, true);
    assert.equal(JSON.stringify(cardNode.findByProps({ accessibilityRole: 'header' }).props.children), '"금액과 수량"', 'title stays');
    await Renderer.act(async () => h.find('quest-guide-transfer').props.onPress());
    assert.deepEqual(h.actions, [['transfer', 2]]);
    // Enough again: the same card, without the notice or its button.
    await h.render(spotlight('1:fx:2:ready', { card: { ...short, next: 'enabled', notice: null, actions: ['exit'] } }));
    assert.equal(h.find('quest-guide-card') === cardNode, true);
    assert.equal(h.has('quest-guide-form-notice'), false);
    assert.equal(h.has('quest-guide-transfer'), false);
  });

  it('asks for room first, then compacts and scrolls its own text instead of covering the control', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    // Large text beside a mid-screen target on a short phone: too tall for either side even across the safe area.
    h.rects.root = { x: 0, y: 0, width: 320, height: 574 };
    h.rects.viewport = { x: 0, y: 100, width: 320, height: 440 };
    h.rects.target = { x: 24, y: 250, width: 272, height: 60 };
    await h.render(spotlight('1:fx:2:ok', { anchor: '1:fx:2:tall' }));
    t.after(h.close);
    await tick(t);
    await measureCard(h, 180);
    assert.equal(h.reveals.length, 1, 'the screen is asked to make room first');
    assert.equal(flat(h.find('quest-guide-card').props.style).opacity, 0, 'never shown on top of the control');
    await Renderer.act(async () => { t.mock.timers.tick(600); });
    const style = flat(h.find('quest-guide-card').props.style);
    assert.equal(style.opacity === 0, false);
    assert.equal(style.maxHeight, 200, 'the roomier side, below the control');
    assert.equal((style.top as number) >= 244 + 72, true, 'below the 6px ring');
    assert.equal(h.find('quest-guide-text').props.scrollEnabled, true);
    // The instruction comes first; the quest label and title give way.
    assert.equal(h.has('quest-guide-body'), true);
    assert.equal(h.has('quest-guide-head'), false);
    assert.equal(h.has('quest-guide-step'), false, 'the step counter gives way too: one row of actions');
    assert.doesNotMatch(JSON.stringify(h.renderer.toJSON()), /QUEST 01/);
    assert.equal(h.has('quest-guide-exit'), true, 'actions stay outside the scrolling text');
  });

  it('drops only the quest label and title when that is enough room', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    h.rects.root = { x: 0, y: 0, width: 320, height: 654 };
    h.rects.viewport = { x: 0, y: 100, width: 320, height: 520 };
    h.rects.target = { x: 24, y: 250, width: 272, height: 60 };
    await h.render(spotlight('1:fx:2:ok', { anchor: '1:fx:2:medium' }));
    t.after(h.close);
    await tick(t);
    await measureCard(h, 180);
    await Renderer.act(async () => { t.mock.timers.tick(600); });
    const style = flat(h.find('quest-guide-card').props.style);
    assert.equal(style.opacity === 0, false);
    assert.equal(style.maxHeight, undefined, 'no scrolling needed once compact');
    assert.equal(h.find('quest-guide-text').props.scrollEnabled, false);
    assert.equal(h.has('quest-guide-head'), false);
    assert.equal(h.has('quest-guide-body'), true);
  });

  it('follows a moving target at once without hiding, re-fading or ignoring the move', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    await h.render(spotlight());
    t.after(h.close);
    await tick(t);
    await measureCard(h, 90);
    const dim = h.find('quest-guide-spotlight');
    const card = h.find('quest-guide-card');
    const shown = fades(h);
    // Sub-pixel measurement noise (live data, rounding) is not a move.
    h.rects.target = { x: 24.4, y: 300.6, width: 120.3, height: 80 };
    await tick(t);
    assert.equal(flat(h.find('quest-guide-ring').props.style).top, 294);
    // A real move (scroll): the ring follows on the next measurement.
    h.rects.target = { x: 24, y: 200, width: 120, height: 80 };
    await tick(t);
    assert.equal(h.has('quest-guide-ring'), true, 'never hidden while moving');
    assert.equal(flat(h.find('quest-guide-ring').props.style).top, 194);
    h.rects.target = { x: 24, y: 120, width: 120, height: 80 };
    await tick(t);
    assert.equal(flat(h.find('quest-guide-ring').props.style).top, 114);
    assert.equal(h.find('quest-guide-spotlight') === dim, true, 'the same dim layer, never removed');
    assert.equal(h.find('quest-guide-card') === card, true, 'the same card, never remounted');
    assert.equal(flat(h.find('quest-guide-card').props.style).opacity === 0, false);
    assert.equal(fades(h), shown, 'no new fade-in for the same step');
    assert.equal(h.loops.length, 0);
  });

  it('holds the card still while Android re-rounds its heights to the pixel grid after each move', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    // A control low on the screen: the card sits above it, so its top follows its height.
    h.rects.target = { x: 24, y: 600, width: 120, height: 60 };
    await h.render(spotlight());
    t.after(h.close);
    await tick(t);
    // Yoga (Android, 2.625x) rounds each view to the pixel grid from its
    // absolute position: height = round(bottom) - round(top). The same content
    // reports a pixel more or less wherever the card sits (card border 1 +
    // padding 14, 6 between title block and instruction, 10 before actions).
    const density = 2.625;
    const grid = (top: number, height: number) => (Math.round((top + height) * density) - Math.round(top * density)) / density;
    const natural = { head: 44, text: 41, actions: 44 };
    const layoutAt = () => Renderer.act(async () => {
      const top = flat(h.find('quest-guide-card').props.style).top as number;
      const head = h.find('quest-guide-head');
      const textTop = top + 15 + (head ? natural.head + 6 : 0);
      head?.props.onLayout(layout(grid(top + 15, natural.head)));
      h.find('quest-guide-instruction').props.onLayout(layout(grid(textTop, natural.text)));
      h.find('quest-guide-actions').props.onLayout(layout(grid(textTop + natural.text + 10, natural.actions)));
    });
    const tops: number[] = [];
    for (let pass = 0; pass < 12; pass++) {
      await layoutAt();
      tops.push(flat(h.find('quest-guide-card').props.style).top as number);
    }
    assert.equal(flat(h.find('quest-guide-card').props.style).opacity === 0, false);
    assert.deepEqual([...new Set(tops.slice(1))], [tops[1]], `the card settles after its first measured layout: ${tops.join(', ')}`);
    assert.equal(tops[1] + 175 <= 594, true, 'above the 6px ring, not on the control');
    // A real change (one more line of instruction) still moves it, once.
    natural.text += 23;
    const before = tops[1];
    tops.length = 0;
    for (let pass = 0; pass < 6; pass++) {
      await layoutAt();
      tops.push(flat(h.find('quest-guide-card').props.style).top as number);
    }
    assert.deepEqual([...new Set(tops)], [tops[0]], `one move for one change: ${tops.join(', ')}`);
    assert.equal(Math.round(before - tops[0]), 23);
  });

  it('follows the keyboard without hiding the step', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    await h.render(spotlight());
    t.after(h.close);
    await tick(t);
    await measureCard(h, 90);
    const card = h.find('quest-guide-card');
    const shown = fades(h);
    await Renderer.act(async () => h.keyboard.keyboardDidShow({ endCoordinates: { screenY: 480 } }));
    assert.equal(h.has('quest-guide-ring'), true, 'still shown while the keyboard opens');
    await tick(t);
    const style = flat(h.find('quest-guide-card').props.style);
    assert.equal(h.find('quest-guide-card') === card, true);
    assert.equal((style.top as number) + 230 <= 480, true, 'the card moves above the keyboard');
    await Renderer.act(async () => h.keyboard.keyboardDidHide());
    await tick(t);
    assert.equal(h.has('quest-guide-ring'), true);
    assert.equal(fades(h), shown);
  });

  it('keeps the dim between steps of one screen and fades in only the new step', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    await h.render(spotlight());
    t.after(h.close);
    await tick(t);
    await measureCard(h, 90);
    const dim = h.find('quest-guide-spotlight');
    const shown = fades(h);
    await h.render(spotlight('1:fx:3:quote', { anchor: '1:fx:3:fx-quote-title', step: 3, targets: ['fx-quote-title'] }));
    // The old step's ring and card are gone at once; the dim stays, closed.
    assert.equal(h.has('quest-guide-ring'), false, 'no stale ring on the old target');
    assert.equal(h.has('quest-guide-card'), false);
    assert.equal(h.find('quest-guide-spotlight') === dim, true, 'the dim does not blink off');
    assert.doesNotMatch(h.find('quest-guide-spotlight').findByType('Path').props.d, / M/, 'no hole until the new target is measured');
    await tick(t);
    await measureCard(h, 90);
    assert.equal(flat(h.find('quest-guide-ring').props.style).top, 414, 'the new target');
    assert.equal(h.find('quest-guide-spotlight') === dim, true);
    assert.equal(fades(h), shown + 1, 'only the new step fades in');
  });

  it('removes the highlight when the target goes away and shows the same step again without a new fade', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    await h.render(spotlight());
    t.after(h.close);
    await tick(t);
    await measureCard(h, 90);
    const shown = fades(h);
    // The target unmounts (another screen covers it, or it is removed).
    await Renderer.act(async () => { h.cleanups[1](); });
    await tick(t);
    assert.equal(h.has('quest-guide-ring'), false, 'no stale ring');
    assert.equal(h.has('quest-guide-spotlight'), false, 'no stale dim');
    assert.equal(h.has('quest-guide-card'), false);
    await Renderer.act(async () => { h.cleanups[1] = bridge.questGuideTarget('fx-amount')({ measureInWindow: (callback: (...args: number[]) => void) => {
      const rect = h.rects.target; callback(rect.x, rect.y, rect.width, rect.height);
    } }); });
    await tick(t);
    await tick(t);
    await measureCard(h, 90);
    assert.equal(flat(h.find('quest-guide-ring').props.style).top, 294);
    assert.equal(fades(h), shown, 'the same step does not fade in again');
    assert.equal(flat(h.find('quest-guide-card').props.style).opacity === 0, false);
  });

  it('never carries a dim to another screen', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    await h.render(spotlight());
    t.after(h.close);
    await tick(t);
    assert.equal(h.has('quest-guide-spotlight'), true);
    await h.render(spotlight('1:wallet:0:entry', { anchor: '1:wallet:0:wallet-exchange', screen: 'wallet', step: 0, targets: ['wallet-exchange'] }));
    assert.equal(h.has('quest-guide-spotlight'), false);
    assert.equal(h.has('quest-guide-ring'), false);
  });

  it('asks the screen to reveal an off-screen target once, then clips to the visible area', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    h.rects.target = { x: 24, y: 720, width: 340, height: 80 };
    await h.render(spotlight());
    t.after(h.close);
    await tick(t);
    assert.equal(h.reveals.length, 1);
    assert.equal(h.has('quest-guide-ring'), false);
    await tick(t);
    await tick(t);
    assert.equal(h.reveals.length, 1, 'reveal is requested once per step');
    const ring = flat(h.find('quest-guide-ring').props.style);
    assert.equal((ring.top as number) + (ring.height as number) <= VIEWPORT.y + VIEWPORT.height, true);
  });

  // The order screens' fixed chrome (2026-12-24): their tabs and sticky footer
  // sit outside the scrolling viewport and are always on screen.
  for (const [target, chrome] of [['order-submit', true], ['order-input', false]] as const)
    it(`${chrome ? 'spotlights a footer target where it is, without a reveal' : 'reveals a form target first'} (${target} below the viewport)`, async t => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const h = harness();
      h.rects.orderViewport = { x: 0, y: 160, width: 390, height: 560 };
      h.rects.below = { x: 12, y: 740, width: 366, height: 52 };
      const measured = (key: string) => ({ measureInWindow: (callback: (...args: number[]) => void) => {
        const rect = h.rects[key];
        callback(rect.x, rect.y, rect.width, rect.height);
      } });
      h.cleanups.push(bridge.questGuideTarget('order-viewport')(measured('orderViewport')),
        bridge.questGuideTarget(target)(measured('below')));
      const reveals: unknown[] = [];
      bridge.registerQuestGuideReveal('order', (node: unknown) => reveals.push(node));
      t.after(() => bridge.registerQuestGuideReveal('order', null));
      await h.render(spotlight('1:order:4:ok', { anchor: `1:order:4:${target}`, screen: 'order', step: 4, targets: [target] }));
      t.after(h.close);
      await tick(t);
      await tick(t);
      await tick(t);
      assert.equal(reveals.length, chrome ? 0 : 1);
      const ring = h.find('quest-guide-ring');
      // The footer button is ringed whole; a form field still below the
      // viewport after its reveal is never drawn over the footer.
      assert.equal(ring !== undefined, chrome);
      if (chrome) {
        const style = flat(ring.props.style);
        const bottom = (style.top as number) + (style.height as number);
        assert.equal((style.top as number) <= 740 && bottom >= 792, true, `ring ${style.top}..${bottom}`);
      }
    });

  it('scrolls back to a field that scrolled out above the viewport, under the fixed header', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    h.rects.orderViewport = { x: 0, y: 160, width: 390, height: 560 };
    // Wholly inside the header's own area (0..160), where the tabs also lie.
    h.rects.input = { x: 12, y: 90, width: 366, height: 52 };
    const measured = (key: string) => ({ measureInWindow: (callback: (...args: number[]) => void) => {
      const rect = h.rects[key];
      callback(rect.x, rect.y, rect.width, rect.height);
    } });
    h.cleanups.push(bridge.questGuideTarget('order-viewport')(measured('orderViewport')),
      bridge.questGuideTarget('order-input')(measured('input')));
    let reveals = 0;
    bridge.registerQuestGuideReveal('order', () => { reveals += 1; h.rects.input = { ...h.rects.input, y: 172 }; });
    t.after(() => bridge.registerQuestGuideReveal('order', null));
    await h.render(spotlight('1:order:4:ok', { anchor: '1:order:4:order-input', screen: 'order', step: 4, targets: ['order-input'] }));
    t.after(h.close);
    await tick(t);
    await tick(t);
    await tick(t);
    assert.equal(reveals, 1);
    assert.equal(h.has('quest-guide-ring'), true);
  });

  it('draws nothing for a missing target and nothing at all without a session', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    await h.render({ ...spotlight(), targets: ['fx-submit'] });
    t.after(h.close);
    await tick(t);
    await tick(t);
    assert.equal(h.has('quest-guide-ring'), false);
    assert.equal(h.has('quest-guide-card'), false);
    await h.render({ kind: 'none' });
    assert.equal(h.renderer.toJSON() === null, true);
  });

  it('respects Reduced Motion: steady ring at once, no fade, no pulse, no confetti', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness(true);
    await h.render(spotlight());
    t.after(h.close);
    await tick(t);
    await measureCard(h, 90);
    assert.equal(h.has('quest-guide-ring'), true);
    assert.equal(h.loops.length, 0);
    assert.deepEqual(h.timings, [], 'no fade-in at all');
    const opacity = (id: string) => (flat(h.find(id).props.style).opacity as { value: number }).value;
    assert.equal(opacity('quest-guide-ring'), 1);
    assert.equal(opacity('quest-guide-spotlight'), 1);
    await h.render({ kind: 'celebration', key: '1:celebration', quest: 'exchange', title: '환전하기 퀘스트 완료!', summary: '받은 금액 USD 73.82', leaving: false });
    assert.equal(h.find('quest-guide-celebration-title').props.children, '환전하기 퀘스트 완료!');
    const pieces = h.renderer.root.findAll((node: any) => node.type === 'Animated.View' && flat(node.props.style).borderRadius === 2);
    assert.equal(pieces.length, 0, 'no confetti under Reduced Motion');
    assert.equal(h.find('quest-guide-celebration').props.pointerEvents === undefined, true, 'blocks touches during the return');
  });

  it('shows a short confetti burst with the completion copy', async t => {
    const h = harness();
    await h.render({ kind: 'celebration', key: '1:celebration', quest: 'transfer', title: '이체하기 퀘스트 완료!', summary: '보낸 금액 USD 10', leaving: false });
    t.after(h.close);
    assert.equal(h.find('quest-guide-celebration-title').props.children, '이체하기 퀘스트 완료!');
    const pieces = h.renderer.root.findAll((node: any) => node.type === 'Animated.View' && flat(node.props.style).borderRadius === 2);
    assert.equal(pieces.length, 26);
    assert.equal(h.find('quest-guide-celebration').props.accessibilityLiveRegion, 'assertive');
    // Every particle has a strong upward flight before falling; horizontal
    // spreading accelerates after launch, leaving the central badge readable.
    for (const piece of pieces) {
      const transforms = flat(piece.props.style).transform as any[];
      const up = transforms[1].translateY.interpolate;
      assert.equal(up.outputRange[0], 0);
      assert.equal(Math.min(...up.outputRange) < -170, true);
      assert.equal(up.outputRange.at(-1) > 0, true);
      assert.equal(up.outputRange[1] < -50, true, 'fast initial lift');
      const x = transforms[0].translateX.interpolate.outputRange;
      assert.equal(Math.abs(x[2]) < Math.abs(x.at(-1)) * 0.03, true, 'narrow initial launch');
      assert.equal(Math.abs(x[4]) > Math.abs(x.at(-1)) * 0.3, true, 'opens at the apex');
    }
  });

  it('uses a steady success badge and no confetti for a completed quest replay', async t => {
    const h = harness();
    await h.render({ kind: 'celebration', key: '2:celebration', quest: 'exchange', title: '실습을 완료했어요.', summary: '받은 금액 USD 10', leaving: false, replay: true });
    t.after(h.close);
    assert.equal(h.find('quest-guide-celebration-title').props.children, '실습을 완료했어요.');
    assert.equal(h.renderer.root.findAll((n: any) => n.props.testID === 'quest-confetti-piece').length, 0);
  });

  // 2026-11-10: a bottom sheet lies over its screen and the tab bar; its rows
  // were cut at the screen's own edge (주문방식 지정가, TP/SL 등록하기).
  it('rings a sheet row as its sheet shows it, never cut at the screen behind the sheet', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    const rects: Record<string, { x: number; y: number; width: number; height: number }> = {
      // The order screen ends above the tab bar; the 주문방식 list reaches below it.
      screen: { x: 0, y: 100, width: 390, height: 600 },
      list: { x: 20, y: 560, width: 350, height: 240 },
      limit: { x: 28, y: 676, width: 334, height: 60 },
    };
    const measured = (key: string) => ({ measureInWindow: (callback: (...args: number[]) => void) => {
      const rect = rects[key];
      callback(rect.x, rect.y, rect.width, rect.height);
    } });
    const screenReveals: unknown[] = [];
    h.cleanups.push(bridge.questGuideTarget('order-viewport')(measured('screen')),
      bridge.questGuideTarget('order-method-viewport')(measured('list')),
      bridge.questGuideTarget('order-method-limit')(measured('limit')));
    bridge.registerQuestGuideReveal('order', (node: unknown) => screenReveals.push(node));
    t.after(() => bridge.registerQuestGuideReveal('order', null));
    const row = { kind: 'spotlight', key: '1:order:3:choose', anchor: '1:order:3:order-method-limit', screen: 'order', step: 3,
      targets: ['order-method-limit'], placement: 'auto', card: { ...card, next: null } };
    await h.render(row);
    t.after(h.close);
    await tick(t);
    const ring = () => { const style = flat(h.find('quest-guide-ring').props.style); return [style.left, style.top, style.width, style.height]; };
    // The whole row (6px around it), although it reaches past the screen's 700.
    assert.deepEqual(ring(), [22, 670, 346, 72]);
    // Scrolled partly out of the sheet's list: only what the list shows.
    rects.limit = { x: 28, y: 770, width: 334, height: 60 };
    await tick(t);
    await tick(t);
    assert.deepEqual(ring(), [22, 764, 346, 42], 'the 6px ring below the list edge (800), never past what the sheet shows');
    assert.deepEqual(screenReveals, [], 'the screen behind a sheet is never scrolled for it');
    // The card may use the whole screen (above the sheet), never the row.
    await measureCard(h, 90);
    await Renderer.act(async () => { t.mock.timers.tick(600); });
    const placed = flat(h.find('quest-guide-card').props.style);
    assert.equal((placed.top as number) + 230 <= 764 && (placed.top as number) >= 47, true, 'above the ring, inside the safe area');
  });

  it('points at a step’s controls one at a time, top to bottom, when together they leave the card no place — none is left out', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    // An amount (fx-amount) with an extra control far below (fx-quote-title):
    // together they fill the screen. The step lists the lower one first, so the
    // order follows the screen, not the list.
    h.rects.target = { x: 24, y: 110, width: 300, height: 60 };
    h.rects.quote = { x: 24, y: 640, width: 300, height: 100 };
    const both = spotlight('1:fx:2:both', { anchor: '1:fx:2:fx-quote-title,fx-amount', targets: ['fx-quote-title', 'fx-amount'] });
    await h.render(both);
    t.after(h.close);
    await tick(t);
    const ring = () => { const style = flat(h.find('quest-guide-ring').props.style); return [style.top, style.height]; };
    assert.deepEqual(ring(), [104, 642], 'both at first');
    assert.equal(h.has('quest-guide-show-next'), false, 'together: nothing to move between');
    await measureCard(h, 200);
    // Room is asked for once (the topmost target); still crowded, the step
    // then points at one control at a time instead of dropping any.
    await Renderer.act(async () => { t.mock.timers.tick(600); });
    await tick(t);
    await tick(t);
    assert.deepEqual(ring(), [104, 72], 'the top one first: the amount');
    // Each control shown in turn has its own card layer (measured afresh, room made once for it).
    await measureCard(h, 200);
    await Renderer.act(async () => { t.mock.timers.tick(600); });
    await tick(t);
    const placed = flat(h.find('quest-guide-card').props.style);
    assert.equal((placed.top as number) >= 104 + 72, true, 'the card now sits beside it');
    const pager = () => h.find('quest-guide-show-next');
    const label = () => { const read = (node: any): string => typeof node === 'string' ? node : (node?.children ?? []).map(read).join(''); return read(pager()); };
    assert.equal(label(), '다른 항목 보기 1/2');
    assert.equal(pager().props.accessibilityLabel, '2개 중 1번째, 환전 금액 입력칸. 다른 항목 보기');
    // 다른 항목 보기: the ring moves on to the next control, the card follows it.
    const reveals = h.reveals.length;
    await Renderer.act(async () => { pager().props.onPress(); });
    await tick(t);
    await tick(t);
    assert.deepEqual(ring(), [634, 112], 'then the control below');
    assert.equal(label(), '다른 항목 보기 2/2');
    await measureCard(h, 200);
    await Renderer.act(async () => { t.mock.timers.tick(600); });
    await tick(t);
    assert.equal(h.reveals.length >= reveals, true);
    const moved = flat(h.find('quest-guide-card').props.style);
    assert.equal((moved.top as number) + 200 <= 634, true, 'the card stays clear of it (above)');
    assert.equal(h.actions.length, 0, 'moving the ring is not a guide action (the step and its 다음 stay)');
    await Renderer.act(async () => { pager().props.onPress(); });
    await tick(t);
    await tick(t);
    assert.deepEqual(ring(), [104, 72], 'and round again');
    await measureCard(h, 200);
    await Renderer.act(async () => { t.mock.timers.tick(600); });
    await tick(t);
    // The same step keeps pointing one at a time when its state changes (an amount becoming valid).
    await h.render({ ...both, key: '1:fx:2:both-ok', card: { ...card, next: 'enabled' } });
    await tick(t);
    assert.equal(label(), '다른 항목 보기 1/2');
    // A one-target step has no 다른 항목 보기 and never gives its target away.
    await h.render(spotlight('1:fx:2:one', { anchor: '1:fx:2:fx-quote-title', targets: ['fx-quote-title'] }));
    await tick(t);
    await tick(t);
    assert.deepEqual(ring(), [634, 112]);
    assert.equal(h.has('quest-guide-show-next'), false);
  });

  it('expands card placement into dimmed header/footer safe area when the scrolling viewport is too tight, without overlapping the target', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    // 320×640 phone with Android 3-button insets: fixed header+tabs (0..235) and footer (395..640) leave a 160px viewport.
    const h = harness(false, { top: 24, bottom: 48, left: 0, right: 0 });
    h.rects.root = { x: 0, y: 0, width: 320, height: 640 };
    h.rects.futuresViewport = { x: 0, y: 235, width: 320, height: 160 };
    h.rects.direction = { x: 120, y: 245, width: 188, height: 45 };
    const measured = (key: string) => ({ measureInWindow: (callback: (...args: number[]) => void) => {
      const rect = h.rects[key];
      callback(rect.x, rect.y, rect.width, rect.height);
    } });
    h.cleanups.push(
      bridge.questGuideTarget('futures-viewport')(measured('futuresViewport')),
      bridge.questGuideTarget('futures-direction')(measured('direction')),
    );
    await h.render(spotlight('1:futures:2:dir', {
      anchor: '1:futures:2:futures-direction', screen: 'futures', step: 2, targets: ['futures-direction'],
    }));
    t.after(h.close);
    await tick(t);
    await measureCard(h, 60, 44, 50); // fullHeight = 50 + 6 + 60 + 44 + 40 = 200
    const style = flat(h.find('quest-guide-card').props.style);
    const cardTop = style.top as number;
    assert.equal(style.opacity === 0, false, 'full card appears right away in expanded safe area');
    assert.equal(h.has('quest-guide-head'), true, 'keeps full quest header instead of compacting unnecessarily');
    assert.equal(style.maxHeight === undefined, true);
    assert.equal(cardTop >= 296 + 12, true, `placed below the highlighted direction button (${cardTop})`);
    assert.equal(cardTop + 200 <= 640 - 48 - 12, true, 'never invades the bottom safe area inset');
  });

  it('places the card over the dimmed header above a tall position card and respects horizontal and vertical safe areas', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness(false, { top: 24, bottom: 24, left: 12, right: 12 });
    h.rects.root = { x: 0, y: 0, width: 360, height: 780 };
    // 포지션 tab has no footer: viewport stretches to the screen bottom while header+tabs occupy 0..250.
    h.rects.futuresViewport = { x: 0, y: 250, width: 360, height: 530 };
    h.rects.position = { x: 16, y: 262, width: 328, height: 470 };
    const measured = (key: string) => ({ measureInWindow: (callback: (...args: number[]) => void) => {
      const rect = h.rects[key];
      callback(rect.x, rect.y, rect.width, rect.height);
    } });
    h.cleanups.push(
      bridge.questGuideTarget('futures-viewport')(measured('futuresViewport')),
      bridge.questGuideTarget('futures-position')(measured('position')),
    );
    await h.render(spotlight('1:futures:5:pos', {
      anchor: '1:futures:5:futures-position', screen: 'futures', step: 5, targets: ['futures-position'],
    }));
    t.after(h.close);
    await tick(t);
    await measureCard(h, 90, 44, 50); // fullHeight = 230, compactHeight = 174
    await Renderer.act(async () => { t.mock.timers.tick(600); });
    const style = flat(h.find('quest-guide-card').props.style);
    const cardTop = style.top as number;
    const cardLeft = style.left as number;
    const cardWidth = style.width as number;
    assert.equal(style.opacity === 0, false);
    assert.equal(h.has('quest-guide-head'), false, 'compacts to fit neatly above the position card');
    assert.equal(cardTop >= 24 + 12, true, 'respects top safe area inset');
    assert.equal(cardTop + 174 <= 256 - 12, true, 'stays completely above the 6px position ring');
    assert.equal(cardLeft >= 12 + 12 && cardLeft + cardWidth <= 360 - 12 - 12, true, 'respects horizontal safe area insets');
  });

  it('never highlights a scrolled target hidden behind the fixed header or below the sticky footer even when card placement expands', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness(false, { top: 24, bottom: 48, left: 0, right: 0 });
    h.rects.root = { x: 0, y: 0, width: 320, height: 640 };
    h.rects.orderViewport = { x: 0, y: 220, width: 320, height: 200 }; // 220..420
    // Target is wholly above order-viewport, behind the fixed header (inside screenArea 24..592).
    h.rects.input = { x: 16, y: 120, width: 288, height: 50 };
    const measured = (key: string) => ({ measureInWindow: (callback: (...args: number[]) => void) => {
      const rect = h.rects[key];
      callback(rect.x, rect.y, rect.width, rect.height);
    } });
    h.cleanups.push(
      bridge.questGuideTarget('order-viewport')(measured('orderViewport')),
      bridge.questGuideTarget('order-input')(measured('input')),
    );
    await h.render(spotlight('1:order:4:hidden', {
      anchor: '1:order:4:order-input', screen: 'order', step: 4, targets: ['order-input'],
    }));
    t.after(h.close);
    await tick(t);
    await tick(t);
    await tick(t);
    assert.equal(h.has('quest-guide-ring'), false, 'scrolled-away target behind header is never ringed');
    assert.equal(h.has('quest-guide-card'), false, 'no card for an invisible target');
    // Partially clipped under the sticky footer: ring stays clipped to the viewport bottom.
    h.rects.input = { x: 16, y: 390, width: 288, height: 60 };
    await tick(t);
    await tick(t);
    assert.equal(h.has('quest-guide-ring'), true);
    const ring = flat(h.find('quest-guide-ring').props.style);
    assert.equal((ring.top as number) + (ring.height as number) <= 420, true, 'ring never spills over the sticky footer');
  });

  it('moves the card into the dimmed header above the keyboard when the keyboard crowds the viewport, and restores on hide', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness(false, { top: 24, bottom: 34, left: 0, right: 0 });
    h.rects.root = { x: 0, y: 0, width: 390, height: 844 };
    h.rects.orderViewport = { x: 0, y: 220, width: 390, height: 420 };
    h.rects.input = { x: 16, y: 260, width: 358, height: 60 };
    const measured = (key: string) => ({ measureInWindow: (callback: (...args: number[]) => void) => {
      const rect = h.rects[key];
      callback(rect.x, rect.y, rect.width, rect.height);
    } });
    h.cleanups.push(
      bridge.questGuideTarget('order-viewport')(measured('orderViewport')),
      bridge.questGuideTarget('order-input')(measured('input')),
    );
    await h.render(spotlight('1:order:4:kbd', {
      anchor: '1:order:4:order-input', screen: 'order', step: 4, targets: ['order-input'],
    }));
    t.after(h.close);
    await tick(t);
    await measureCard(h, 60, 44, 50); // fullHeight = 200, compactHeight = 144
    const beforeTop = flat(h.find('quest-guide-card').props.style).top as number;
    assert.equal(beforeTop >= 326 + 12, true, 'starts below the input inside the viewport');
    // Keyboard rises to y=430 and shrinks the viewport to 220..380: neither side inside viewport fits.
    h.rects.orderViewport = { x: 0, y: 220, width: 390, height: 160 };
    await Renderer.act(async () => h.keyboard.keyboardDidShow({ endCoordinates: { screenY: 430 } }));
    await tick(t);
    const duringStyle = flat(h.find('quest-guide-card').props.style);
    const duringTop = duringStyle.top as number;
    const duringHeight = (duringStyle.maxHeight as number | undefined) ?? (h.has('quest-guide-head') ? 200 : 144);
    assert.equal(duringTop >= 24 + 12, true, 'respects top safe area while keyboard is open');
    assert.equal(duringTop + duringHeight <= 254 - 12, true, 'moves above the input into the dimmed header');
    assert.equal(duringTop + duringHeight <= 430, true, 'never enters the keyboard region');
    // Keyboard closes: restores cleanly below the input without blinking or re-fading.
    const shownFades = fades(h);
    h.rects.orderViewport = { x: 0, y: 220, width: 390, height: 420 };
    await Renderer.act(async () => h.keyboard.keyboardDidHide());
    await tick(t);
    const afterTop = flat(h.find('quest-guide-card').props.style).top as number;
    assert.equal(afterTop >= 326 + 12, true, 'returns below the input once room is back');
    assert.equal(fades(h), shownFades, 'no extra fade-in on keyboard hide');
  });
});

describe('QuestGuideOverlay: a held move', () => {
  const HELD = '안내 종료 후 이용할 수 있어요.';
  const heard = (h: any) => (h.announcements ?? []).filter((text: string) => text === HELD).length;
  const celebration = { kind: 'celebration', key: '1:celebration', quest: 'exchange', title: '실습을 완료했어요.', summary: null, leaving: false, replay: true };

  it('shows a short notice with 안내 종료 even when no step card is on screen', async t => {
    const h = harness(); t.after(h.close);
    h.notice = true;
    await h.render({ kind: 'none' });
    const notice = h.find('quest-guide-notice');
    assert.equal(notice !== undefined, true);
    assert.deepEqual(notice.findAll((node: any) => node.type === 'Text').map((node: any) => node.props.children), [HELD, '안내 종료']);
    assert.equal(notice.props.accessibilityLiveRegion, 'polite');
    assert.equal(notice.parent.props.style[1].bottom, 34 + 49 + 12, 'above the tab bar and the safe area');
    const exit = h.find('quest-guide-notice-exit');
    assert.deepEqual([exit.props.accessibilityRole, exit.props.accessibilityLabel], ['button', '안내 종료']);
    exit.props.onPress();
    assert.deepEqual(h.actions, [['exit', null]]);
    assert.equal(h.has('quest-guide-card'), false, 'never a modal or a card of its own');
  });

  it('is announced once per appearance, sits beside a step, and never covers the celebration', async t => {
    const h = harness(); t.after(h.close);
    h.notice = true;
    await h.render(spotlight());
    await h.render(spotlight());
    assert.equal(h.has('quest-guide-notice'), true);
    assert.equal(heard(h), 1, 'repeated held moves keep one notice and one announcement');
    h.notice = false;
    await h.render(spotlight());
    assert.equal(h.has('quest-guide-notice'), false);
    h.notice = true;
    await h.render(spotlight());
    assert.equal(heard(h), 2, 'a new appearance is announced again');
    await h.render(celebration);
    assert.equal(h.has('quest-guide-notice'), false);
    assert.equal(h.has('quest-guide-celebration'), true);
  });
});
