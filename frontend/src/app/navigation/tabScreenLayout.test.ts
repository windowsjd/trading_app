import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { tabEnterMotion } from './transitionPolicy.ts';

const require = createRequire(import.meta.url);
const { interactionHarness, React, act, flatten } = require('../../../test/interactionTestHarness.cjs');

const routes = [{ key: 'home' }, { key: 'market' }, { key: 'wallet' }];

function tabs(platform = 'android') {
  const h = interactionHarness(platform);
  const { tabNavigatorLayout, tabScreenLayout } = h.load('src/app/navigation/tabScreenLayout.tsx');
  // What bottom-tabs renders: the navigator layout around each loaded tab's screen layout.
  const tree = (index: number, loaded = routes.length) => tabNavigatorLayout({
    state: { index, routes },
    children: routes.slice(0, loaded).map((route) => React.createElement(React.Fragment, { key: route.key },
      tabScreenLayout({ route, children: React.createElement('Text', null, route.key) }))),
  });
  // The settle wrapper around one tab's content.
  const pose = (renderer: any, key: string) => flatten(renderer.root.findAll((n: any) => n.type === 'AnimatedView'
    && n.findAllByType('Text')[0]?.props.children === key)[0].props.style);
  return { h, tree, pose };
}

describe('tab switch settle', () => {
  it('the arriving tab is drawn at its start pose in the render that shows it, then settles on a native spring', (t) => {
    const { h, tree, pose } = tabs();
    const renderer = h.render(tree(0));
    t.after(() => act(() => renderer.unmount()));
    // The navigator's first tab appears as is.
    assert.equal(pose(renderer, 'home').opacity.value.value, 1);
    assert.equal(h.animations.length, 0);
    act(() => renderer.update(tree(1)));
    const market = pose(renderer, 'market');
    assert.deepEqual([market.opacity.value.value, market.opacity.outputRange, market.transform[0].translateY.outputRange],
      [0, [tabEnterMotion.opacity, 1], [tabEnterMotion.rise, 0]], 'lighter and 6dp low, never blank');
    assert.equal(h.animations.length, 1);
    const [settle] = h.animations;
    assert.equal(settle.value === market.opacity.value, true);
    assert.deepEqual([settle.type, settle.options.toValue, settle.options.stiffness, settle.options.damping, settle.options.velocity,
      settle.options.overshootClamping, settle.options.useNativeDriver, settle.options.isInteraction],
    ['spring', 1, tabEnterMotion.omega ** 2, 2 * tabEnterMotion.omega, tabEnterMotion.omega, true, true, false]);
    assert.equal(pose(renderer, 'home').opacity.value.value, 1, 'the leaving tab is not animated');
    // The same tab again (pressed again, or regaining focus under a closed screen): no settle.
    act(() => renderer.update(tree(1)));
    assert.equal(h.animations.length, 1);
    h.finish();
    assert.equal(pose(renderer, 'market').opacity.value.value, 1);
    // Back to Home: its own settle, from its start pose.
    act(() => renderer.update(tree(0)));
    assert.deepEqual([pose(renderer, 'home').opacity.value.value, h.animations.length, pose(renderer, 'market').opacity.value.value], [0, 2, 1]);
  });

  it('a quick second switch starts the next tab\'s own settle; a tab loaded by its first visit arrives the same way', (t) => {
    const { h, tree, pose } = tabs('web');
    const renderer = h.render(tree(0, 2));
    t.after(() => act(() => renderer.unmount()));
    act(() => renderer.update(tree(1, 2)));
    act(() => renderer.update(tree(2, 3)));
    assert.deepEqual([pose(renderer, 'market').opacity.value.value, pose(renderer, 'wallet').opacity.value.value], [0, 0]);
    assert.deepEqual(h.animations.map((a: any) => [a.options.toValue, a.options.useNativeDriver]), [[1, false], [1, false]], 'web drives it in JS');
    assert.equal(h.animations[1].value === pose(renderer, 'wallet').opacity.value, true);
  });

  it('Reduced Motion switches tabs without any motion', (t) => {
    const { h, tree, pose } = tabs();
    h.reduced = true;
    const renderer = h.render(tree(0));
    t.after(() => act(() => renderer.unmount()));
    act(() => renderer.update(tree(1)));
    assert.deepEqual(pose(renderer, 'market'), { flex: 1 });
    assert.equal(h.animations.length, 0);
  });
});
