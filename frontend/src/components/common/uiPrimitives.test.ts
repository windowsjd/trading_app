import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { semantic } from '../../theme/tokens.ts';
import { SpringTrack } from './criticalSpring.ts';

const require = createRequire(import.meta.url);
const { interactionHarness, React, act, flatten } = require('../../../test/interactionTestHarness.cjs');
const appearance = { useAppearance: () => ({ mode: 'light', colors: { screen: '#fcfcfd' } }) };

function loader(platform = 'android') {
  const h = interactionHarness(platform);
  const module = h.load('src/components/states/WhaleLoader.tsx', { '../../theme/appearance': appearance });
  return { h, WhaleLoader: module.default, module };
}

describe('WhaleLoader', () => {
  for (const platform of ['android', 'web']) {
    it(`${platform}: unknown progress circles the ring on one native loop and claims no value`, (t) => {
      const { h, WhaleLoader, module } = loader(platform);
      const renderer = h.render(React.createElement(WhaleLoader, { size: 56 }));
      t.after(() => act(() => renderer.unmount()));
      const root = renderer.root.findAll((n: any) => n.props.accessibilityRole === 'progressbar')[0];
      assert.equal(root.props.accessibilityValue, undefined, 'no invented percentage');
      assert.equal(root.props.accessibilityState.busy, true);
      assert.equal(h.loops.length, 1);
      assert.equal(h.loops[0].options.duration, module.WHALE_LOADER_LAP_MS);
      assert.equal(h.loops[0].options.useNativeDriver, platform !== 'web');
      const spinner = renderer.root.findAllByType('AnimatedView')[0];
      assert.deepEqual(flatten(spinner.props.style).transform[0].rotate.outputRange, ['0deg', '360deg']);
      // The whale glyph is drawn inside the ring.
      assert.ok(renderer.root.findAllByType('Path').some((n: any) => n.props.d === module.WHALE_PATH));
    });
  }

  it('known progress fills clockwise and never shows 100% before the caller finishes', (t) => {
    const { h, WhaleLoader, module } = loader();
    const renderer = h.render(React.createElement(WhaleLoader, { progress: 0.5 }));
    t.after(() => act(() => renderer.unmount()));
    const value = () => renderer.root.findAll((n: any) => n.props.accessibilityRole === 'progressbar')[0].props.accessibilityValue;
    assert.deepEqual(value(), { min: 0, max: 100, now: 50 });
    assert.equal(h.loops.length, 0, 'a determinate ring does not spin');
    act(() => renderer.update(React.createElement(WhaleLoader, { progress: 1 })));
    assert.equal(value().now, 99);
    for (const unknown of [Number.NaN, null, undefined]) assert.equal(module.displayedProgress(unknown), null);
    assert.equal(module.displayedProgress(-1), 0);
  });

  it('Reduced Motion: a still ring and whale, no rotating or partial arc', (t) => {
    const { h, WhaleLoader, module } = loader();
    h.reduced = true;
    const renderer = h.render(React.createElement(WhaleLoader, { size: 56 }));
    t.after(() => act(() => renderer.unmount()));
    assert.equal(h.loops.length, 0);
    assert.equal(renderer.root.findAllByType('AnimatedView').length, 0);
    assert.equal(renderer.root.findAllByType('Path').filter((n: any) => n.props.strokeDasharray).length, 0);
    assert.ok(renderer.root.findAllByType('Path').some((n: any) => n.props.d === module.WHALE_PATH));
  });

  it('on a filled action it is white so a busy button never turns dark', (t) => {
    const { h, WhaleLoader, module } = loader();
    const renderer = h.render(React.createElement(WhaleLoader, { size: 21, tone: 'onAction' }));
    t.after(() => act(() => renderer.unmount()));
    const whale = renderer.root.findAllByType('Path').find((n: any) => n.props.d === module.WHALE_PATH);
    assert.equal(whale.props.fill, '#FFFFFF');
  });
});

function segmented(platform = 'android') {
  const h = interactionHarness(platform);
  const module = h.load('src/components/common/SegmentedControl.tsx', {
    '../../theme/appearance': appearance,
    './ActionPressable': { default: h.ActionPressable, __esModule: true },
  });
  return { h, Segmented: module.default, module };
}

describe('SegmentedControl', () => {
  const options = [{ key: 'a', label: '국내주식', testID: 'seg-a' }, { key: 'b', label: '미국주식', testID: 'seg-b' }, { key: 'c', label: '암호화폐', testID: 'seg-c' }];
  const track = (renderer: any, width: number) => act(() => renderer.root.findAll((n: any) => n.props.testID === 'seg' && typeof n.type === 'string')[0]
    .props.onLayout({ nativeEvent: { layout: { width } } }));
  it('keeps the pill and the selected label in sync with the caller, sliding on one native spring', (t) => {
    let now = 1000;
    t.mock.method(performance, 'now', () => now);
    const { h, Segmented, module } = segmented();
    const changes: string[] = [];
    const render = (value: string) => React.createElement(Segmented, { testID: 'seg', value, options, onChange: (key: string) => changes.push(key) });
    const renderer = h.render(render('a'));
    t.after(() => act(() => renderer.unmount()));
    const node = (id: string) => renderer.root.findAll((n: any) => n.props.testID === id && n.type === 'Pressable')[0];
    assert.equal(renderer.root.findAll((n: any) => n.props.testID === 'seg' && typeof n.type === 'string')[0].props.accessibilityRole, 'tablist');
    // Before measurement the selected segment paints the pill itself.
    assert.ok(flatten(node('seg-a').props.style).backgroundColor);
    assert.equal(flatten(node('seg-b').props.style).backgroundColor, undefined);
    act(() => node('seg-a').props.onPress());
    assert.deepEqual(changes, [], 'the selected segment reports nothing');
    act(() => node('seg-b').props.onPress());
    assert.deepEqual(changes, ['b']);
    assert.equal(node('seg-a').props.accessibilityState.selected, true, 'the caller owns the value');
    track(renderer, 306);
    const pill = () => renderer.root.findAll((n: any) => n.props.testID === 'seg-indicator')[0];
    const translate = () => flatten(pill().props.style).transform[0].translateX;
    assert.equal(flatten(pill().props.style).width, 100);
    assert.equal(h.animations.length, 0, 'mount does not animate');
    const measured = translate();
    act(() => renderer.update(render('b')));
    now += 40;
    act(() => renderer.update(render('c')));
    const [first, second] = h.animations;
    assert.deepEqual([first.type, second.type], ['spring', 'spring']);
    assert.deepEqual([first.options.toValue, second.options.toValue], [1, 2]);
    const { stiffness, damping, mass, push } = module.selectionMotion;
    assert.equal(damping, 2 * Math.sqrt(stiffness * mass), 'critically damped: no bounce');
    assert.deepEqual([first.options.stiffness, first.options.damping, first.options.mass], [stiffness, damping, mass]);
    assert.equal(first.options.overshootClamping, true);
    assert.equal(first.options.useNativeDriver, true); assert.equal(first.options.isInteraction, false);
    assert.equal(first.options.velocity, push, 'a light push toward the next segment');
    assert.equal(first.value.animation === first, false, 'a rapid second change stops the first run');
    // The second run leaves from the first run's point with its momentum: no stall.
    const run = module.selectionState({ from: 0, to: 1, velocity: push, at: 0 }, 0.04);
    assert.equal(second.options.velocity, module.selectionLaunchVelocity(run.position, run.velocity, 2));
    assert.equal(second.options.velocity > push * (2 - run.position), true, 'faster than a fresh start');
    assert.equal(translate() === measured, true, 're-renders keep one native interpolation node');
    assert.deepEqual(translate().outputRange, [0, 300]);
    h.finish();
    assert.equal(second.value.value, 2);
    assert.equal(node('seg-c').props.accessibilityState.selected, true);
  });

  it('is pill shaped throughout — track, sliding pill, its fill and every segment — and flat: no shadow under the pill', (t) => {
    const { h, Segmented } = segmented();
    const renderer = h.render(React.createElement(Segmented, { testID: 'seg', value: 'a', options, onChange() {} }));
    t.after(() => act(() => renderer.unmount()));
    const host = (id: string) => renderer.root.findAll((n: any) => n.props.testID === id && typeof n.type === 'string')[0];
    track(renderer, 306);
    const pill = host('seg-indicator');
    const fill = pill.findAll((n: any) => n.type === 'View')[0];
    const shapes = [host('seg'), pill, fill, ...options.map((option) => host(option.testID))].map((n: any) => flatten(n.props.style));
    assert.deepEqual(shapes.map((style: any) => style.borderRadius), [9999, 9999, 9999, 9999, 9999, 9999]);
    for (const style of shapes) {
      assert.deepEqual(['shadowColor', 'shadowOpacity', 'shadowRadius', 'shadowOffset', 'elevation'].filter((key) => style[key] !== undefined), []);
    }
    // The fill's own outline (a hairline in the border color) is what separates the pill from its track.
    const fillStyle = flatten(fill.props.style);
    assert.deepEqual([fillStyle.borderColor, 'borderWidth' in fillStyle, fillStyle.position], [semantic.border, true, 'absolute']);
  });

  it('chooses through Pressable\'s onPress only: once per press, never the selected or a disabled segment', (t) => {
    const { h, Segmented } = segmented();
    const changes: string[] = [];
    const choices = [...options.slice(0, 2), { ...options[2], disabled: true }];
    const render = (value: string, list = options) => React.createElement(Segmented, { testID: 'seg', value, options: list, onChange: (key: string) => changes.push(key) });
    const renderer = h.render(render('b'));
    t.after(() => act(() => renderer.unmount()));
    const node = (id: string) => renderer.root.findAll((n: any) => n.props.testID === id && n.type === 'Pressable')[0];
    act(() => node('seg-c').props.onPress());
    assert.deepEqual(changes, ['c']);
    // The selected segment reports nothing.
    act(() => node('seg-b').props.onPress());
    assert.deepEqual(changes, ['c']);
    // No touch-event path beside Pressability, whose slide-away and scroll cancels decide. (The
    // 2026-11-11 dropped presses were react-native-screens' stale measure, fixed in App.tsx.)
    for (const id of ['seg-a', 'seg-b', 'seg-c']) {
      for (const handler of ['onTouchStart', 'onTouchMove', 'onTouchEnd', 'onTouchCancel']) {
        assert.equal(node(id).props[handler] === undefined, true, `${id} ${handler}`);
      }
    }
    // A disabled choice is a disabled Pressable.
    act(() => renderer.update(render('b', choices)));
    assert.equal(node('seg-c').props.disabled, true);
    assert.equal(node('seg-a').props.disabled === true, false);
  });

  it('reverses mid-slide from its momentum without passing the new target', (t) => {
    let now = 1000;
    t.mock.method(performance, 'now', () => now);
    const { h, Segmented, module } = segmented();
    const render = (value: string) => React.createElement(Segmented, { testID: 'seg', value, options, onChange() {} });
    const renderer = h.render(render('a'));
    t.after(() => act(() => renderer.unmount()));
    act(() => renderer.update(render('c')));
    now += 40;
    act(() => renderer.update(render('a')));
    const [, back] = h.animations;
    assert.equal(back.options.toValue, 0);
    const from = module.selectionState({ from: 0, to: 2, velocity: module.selectionMotion.push * 2, at: 0 }, 0.04);
    const reversal = { from: from.position, to: 0, velocity: back.options.velocity, at: 0 };
    let farthest = from.position, nearest = Infinity;
    for (let ms = 0; ms <= 400; ms += 4) {
      const { position } = module.selectionState(reversal, ms / 1000);
      farthest = Math.max(farthest, position); nearest = Math.min(nearest, position);
    }
    assert.equal(farthest - from.position < 0.05, true, `momentum carries it on only briefly (${farthest - from.position})`);
    assert.equal(nearest >= 0, true, 'never past the new target');
    assert.equal(module.selectionState(reversal, 0.25).position < 0.05 * from.position, true, 'arrives within 250ms');
  });

  it('starts at once, settles in about 170ms and never overshoots for any momentum', () => {
    const { module } = segmented();
    const at = (ms: number) => module.selectionState({ from: 0, to: 1, velocity: module.selectionMotion.push, at: 0 }, ms / 1000).position;
    assert.equal(at(1000 / 60) > 0.1 && at(1000 / 60) < 0.3, true, 'the first 60Hz frame moves, without the old one-frame jump');
    assert.equal(at(167) >= 0.94 && at(250) >= 0.99, true);
    for (let ms = 4; ms <= 500; ms += 4) assert.equal(at(ms) >= at(ms - 4) && at(ms) <= 1, true, `monotonic at ${ms}ms`);
    let worst = 0;
    for (let position = -2; position <= 2; position += 0.25) {
      for (let velocity = -80; velocity <= 80; velocity += 5) {
        for (const to of [0, 1, 2]) {
          if (position === to) continue;
          const run = { from: position, to, velocity: module.selectionLaunchVelocity(position, velocity, to), at: 0 };
          for (let ms = 0; ms <= 600; ms += 3) worst = Math.max(worst, (module.selectionState(run, ms / 1000).position - to) * Math.sign(to - position));
        }
      }
    }
    assert.equal(worst <= 1e-9, true, `overshoot ${worst}`);
  });

  it('a refused choice never moves the pill; unmounting mid-slide stops it and a remount lands on the value', (t) => {
    const { h, Segmented } = segmented();
    // A guarded caller (learning lock) ignores the request.
    const render = (value: string) => React.createElement(Segmented, { testID: 'seg', value, options, onChange() {} });
    let renderer = h.render(render('a'));
    const node = (id: string) => renderer.root.findAll((n: any) => n.props.testID === id && n.type === 'Pressable')[0];
    act(() => node('seg-b').props.onPress());
    assert.equal(h.animations.length, 0);
    assert.equal(node('seg-a').props.accessibilityState.selected, true);
    act(() => renderer.update(render('b')));
    const [slide] = h.animations;
    act(() => renderer.unmount());
    assert.equal(slide.value.animation === null, true, 'no run outlives its control');
    renderer = h.render(render('c'));
    t.after(() => act(() => renderer.unmount()));
    track(renderer, 306);
    assert.equal(h.animations.length, 1, 'a remount lands without a slide');
    const pill = renderer.root.findAll((n: any) => n.props.testID === 'seg-indicator')[0];
    assert.equal(flatten(pill.props.style).transform[0].translateX.value.value, 2);
  });

  it('Reduced Motion jumps; disabled options refuse input; compact keeps a 44dp target', (t) => {
    const { h, Segmented } = segmented();
    h.reduced = true;
    const opts = options.map(o => ({ ...o, disabled: o.key === 'c' }));
    const render = (value: string) => React.createElement(Segmented, { value, options: opts, onChange() {}, compact: true });
    const renderer = h.render(render('a'));
    t.after(() => act(() => renderer.unmount()));
    act(() => renderer.update(render('b')));
    assert.equal(h.animations.length, 0);
    const c = renderer.root.findAll((n: any) => n.props.testID === 'seg-c' && n.type === 'Pressable')[0];
    assert.equal(c.props.disabled, true);
    assert.equal(c.props.onPress, undefined);
    const style = flatten(c.props.style);
    assert.ok(style.minHeight + c.props.hitSlop.top + c.props.hitSlop.bottom >= 44);
  });
});

function sheet(platform = 'android') {
  const h = interactionHarness(platform);
  const back: Array<() => boolean> = [];
  const keyboard: Record<string, (event?: unknown) => void> = {};
  h.native.BackHandler = { addEventListener: (_event: string, handler: () => boolean) => { back.push(handler); return { remove: () => back.splice(back.indexOf(handler), 1) }; } };
  h.native.Keyboard = {
    addListener: (name: string, handler: (event?: unknown) => void) => { keyboard[name] = handler; return { remove() { if (keyboard[name] === handler) delete keyboard[name]; } }; },
    dismiss() {},
  };
  const Sheet = h.load('src/components/common/InlineBottomSheet.tsx', {
    '../../theme/safeArea': { useSafeAreaInsets: () => ({ bottom: 34, top: 0 }) },
    './ActionPressable': { default: h.ActionPressable, __esModule: true },
  });
  return { h, Sheet: Sheet.default, sheetMotion: Sheet.sheetMotion, back, keyboard };
}

// The sheet's moving anchor (the Animated.View that measures itself).
const anchorOf = (renderer: any) => renderer.root.findAllByType('AnimatedView').find((n: any) => typeof n.props.onLayout === 'function');
const layoutSheet = (renderer: any, height: number) =>
  act(() => anchorOf(renderer).props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } }));
const mountedSheet = (renderer: any) => renderer.root.findAll((n: any) => n.props.testID === 'sheet' && typeof n.type === 'string').length > 0;

describe('InlineBottomSheet', () => {
  it('rises over its own height once measured, closes by backdrop/close/back, and keeps the content mounted while closing', (t) => {
    const { h, Sheet, sheetMotion, back } = sheet();
    let closes = 0;
    const render = (visible: boolean, dismissible = true) => React.createElement(Sheet, { visible, dismissible, title: '이체하기', testID: 'sheet', onClose: () => closes++ },
      React.createElement('Text', null, 'content'));
    const renderer = h.render(render(false));
    t.after(() => act(() => renderer.unmount()));
    assert.equal(mountedSheet(renderer), false, 'closed sheets mount nothing');
    act(() => renderer.update(render(true)));
    // Before its size is known it waits out of view, dim clear, and nothing moves.
    const offset = () => flatten(anchorOf(renderer).props.style).transform[0].translateY;
    assert.deepEqual(offset().outputRange, [h.dimensions.height, 0]);
    assert.equal(h.animations.length, 0);
    layoutSheet(renderer, 300);
    assert.deepEqual(offset().outputRange, [300, 0], 'the travel is the sheet itself: visible from its first frame');
    const open = h.animations.at(-1);
    assert.deepEqual([open.type, open.options.toValue, open.options.stiffness, open.options.damping, open.options.overshootClamping],
      ['spring', 1, sheetMotion.open ** 2, 2 * sheetMotion.open, true]);
    assert.equal(open.options.velocity, sheetMotion.open, 'launched at full speed: 1 − e^(−ωt)');
    const dim = renderer.root.findAllByType('AnimatedView').find((n: any) => n !== anchorOf(renderer));
    assert.equal(flatten(dim.props.style).opacity === offset().value, true, 'one progress moves the dim and the sheet');
    act(() => renderer.root.findAll((n: any) => n.props.testID === 'sheet-backdrop')[0].props.onPress());
    act(() => renderer.root.findAll((n: any) => n.props.testID === 'sheet-close' && n.type === 'Pressable')[0].props.onPress());
    assert.equal(back[0](), true); assert.equal(closes, 3);
    act(() => renderer.update(render(false)));
    const close = h.animations.at(-1);
    assert.deepEqual([close.options.toValue, close.options.stiffness], [0, sheetMotion.close ** 2]);
    assert.equal(mountedSheet(renderer), true, 'the closing motion keeps the content');
    assert.equal(renderer.root.findAll((n: any) => n.props.testID === 'sheet' && typeof n.type === 'string')[0].props.pointerEvents, 'none',
      'a closing sheet takes no input');
    // A shorter layout while closing keeps the longer travel: the last frame is out of view.
    layoutSheet(renderer, 120);
    assert.deepEqual(offset().outputRange, [300, 0]);
    h.finish();
    assert.equal(mountedSheet(renderer), false);
    // Reopened: measured again (the content may differ), then it rises.
    const before = h.animations.length;
    act(() => renderer.update(render(true)));
    assert.equal(h.animations.length, before);
    layoutSheet(renderer, 180);
    assert.deepEqual([offset().outputRange[0], h.animations.at(-1).options.toValue], [180, 1]);
  });

  it('a reopen while closing turns around from where the sheet is; a close before the measurement never moves', (t) => {
    const { h, Sheet, sheetMotion } = sheet();
    let clock = 1000;
    t.mock.method(performance, 'now', () => clock);
    const render = (visible: boolean) => React.createElement(Sheet, { visible, testID: 'sheet', onClose() {} }, null);
    const renderer = h.render(render(true));
    t.after(() => act(() => renderer.unmount()));
    layoutSheet(renderer, 300);
    clock += 400;
    act(() => renderer.update(render(false)));
    clock += 40;
    act(() => renderer.update(render(true)));
    const [, close, reopen] = h.animations;
    assert.deepEqual([close.options.toValue, reopen.options.toValue], [0, 1]);
    // 40ms into the close the sheet still moves down: the rise starts from that motion.
    const expected = new SpringTrack(0);
    expected.launch(1, sheetMotion.open, 1000);
    expected.launch(0, sheetMotion.close, 1400);
    const { position, velocity } = expected.state(1440);
    assert.equal(velocity < 0 && position > 0.3, true);
    assert.equal(Math.abs(reopen.options.velocity - expected.launch(1, sheetMotion.open, 1440)) < 1e-9, true);
    assert.equal(reopen.options.velocity < sheetMotion.open * (1 - position), true, 'slower than a rise from rest there: no jolt');
    assert.equal(mountedSheet(renderer), true);

    act(() => renderer.update(render(false)));
    h.finish();
    assert.equal(mountedSheet(renderer), false);
    const quick = h.animations.length;
    act(() => renderer.update(render(true)));
    act(() => renderer.update(render(false)));
    assert.deepEqual([h.animations.length, mountedSheet(renderer)], [quick, false], 'closed before it was measured: gone at once');
  });

  it('a closing sheet falls from where the keyboard held it; Reduced Motion shows and hides in place', (t) => {
    const { h, Sheet, keyboard } = sheet();
    const render = (visible: boolean) => React.createElement(Sheet, { visible, testID: 'sheet', onClose() {} }, null);
    const renderer = h.render(render(true));
    t.after(() => act(() => renderer.unmount()));
    layoutSheet(renderer, 300);
    act(() => keyboard.keyboardDidShow({ endCoordinates: { height: 280 } }));
    const style = () => flatten(anchorOf(renderer).props.style);
    // Android: the bottom inset is added back (edge to edge).
    assert.equal(style().marginBottom, 314);
    layoutSheet(renderer, 260);
    assert.equal(flatten(anchorOf(renderer).props.style).transform[0].translateY.outputRange[0], 260 + 314, 'travel clears the keyboard too');
    act(() => renderer.update(render(false)));
    act(() => keyboard.keyboardDidHide?.());
    assert.equal(style().marginBottom, 314, 'no drop by the keyboard height as the close starts');
    h.finish();
    assert.equal(mountedSheet(renderer), false);

    h.reduced = true;
    const animations = h.animations.length;
    act(() => renderer.update(render(true)));
    assert.equal(mountedSheet(renderer), true);
    const progress = flatten(anchorOf(renderer).props.style).transform[0].translateY.value;
    assert.equal(progress.value, 1, 'in place at once, before any measurement');
    act(() => renderer.update(render(false)));
    assert.deepEqual([h.animations.length, mountedSheet(renderer)], [animations, false]);
  });

  it('a command in flight makes every close path inert (never a cancel)', (t) => {
    const { h, Sheet, back } = sheet();
    let closes = 0;
    const renderer = h.render(React.createElement(Sheet, { visible: true, dismissible: false, title: '이체하기', testID: 'sheet', onClose: () => closes++ }, null));
    t.after(() => act(() => renderer.unmount()));
    act(() => renderer.root.findAll((n: any) => n.props.testID === 'sheet-backdrop')[0].props.onPress());
    const close = renderer.root.findAll((n: any) => n.props.testID === 'sheet-close' && n.type === 'Pressable')[0];
    assert.equal(close.props.disabled, true);
    assert.equal(back[0](), true, 'Android back is consumed, not passed to navigation');
    assert.equal(closes, 0);
  });
});
