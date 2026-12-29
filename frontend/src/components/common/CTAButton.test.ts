import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { it } from 'node:test';

const require = createRequire(import.meta.url);
const { interactionHarness, React, act, flatten } = require('../../../test/interactionTestHarness.cjs');

function render(t: any, props: Record<string, unknown>) {
  const h = interactionHarness();
  const CTA = h.load('src/components/common/CTAButton.tsx', { './ActionPressable': { default: h.ActionPressable, __esModule: true } }).default;
  const renderer = h.render(React.createElement(CTA, { label: '구매하기', testID: 'cta', onPress() {}, ...props }));
  t.after(() => act(() => renderer.unmount()));
  const node = (id: string) => renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === id)[0];
  return { renderer, node, ActionPressable: h.ActionPressable };
}

it('is a pill: fully rounded with 15 above and below the label and 16 at its ends; one flat brand fill, no outline or shadow', (t) => {
  const r = render(t, {});
  const hosts = r.renderer.root.findAll((n: any) => typeof n.type === 'string');
  /** The one value a style key takes anywhere in the button (ActionPressable splits a button's style over its target and surface). */
  const only = (key: string) => [...new Set(hosts.map((n: any) => flatten(n.props.style)[key]).filter((value: unknown) => value !== undefined))];
  assert.equal(flatten(r.node('cta').props.style).borderRadius, 9999, 'the touch target is the pill');
  assert.deepEqual([only('paddingVertical'), only('paddingHorizontal')], [[15], [16]]);
  assert.deepEqual(['borderWidth', 'shadowOpacity', 'shadowRadius', 'elevation'].flatMap(only), []);
  // The primary background: a single flat fill in the brand blue, clipped to the same pill, no gradient stops.
  const background = r.renderer.root.findAll((n: any) => n.type?.name === 'PrimaryButtonBackground');
  assert.equal(background.length, 1);
  const fill = flatten(background[0].findAll((n: any) => typeof n.type === 'string')[0].props.style);
  assert.deepEqual([fill.backgroundColor, fill.borderRadius], ['#326FE5', 9999]);
  assert.equal(r.renderer.root.findAll((n: any) => ['Svg', 'LinearGradient', 'Stop'].includes(n.type)).length, 0);
});

it('renders directly with placement styles and no learning caption wrapper', (t) => {
  const r = render(t, { style: { flex: 1, minHeight: 50, backgroundColor: '#326FE5' } });
  assert.equal(r.node('cta-learning-caption') === undefined, true);
  // The button itself is the root, with its placement on it.
  assert.equal(r.renderer.root.children[0].type === r.ActionPressable, true);
  assert.equal(flatten(r.node('cta').props.style).flex, 1);
});

it('preserves disabled, blocked, loading and leadingIcon states', (t) => {
  const disabled = render(t, { state: 'disabled' });
  assert.equal(disabled.node('cta').props.accessibilityState.disabled, true);
  assert.equal(disabled.node('cta').props.accessibilityState.busy, false);

  const blocked = render(t, { state: 'blocked' });
  assert.equal(blocked.node('cta').props.accessibilityState.disabled, true);

  const loading = render(t, { state: 'loading' });
  assert.equal(loading.node('cta').props.accessibilityState.disabled, true);
  assert.equal(loading.node('cta').props.accessibilityState.busy, true);

  const withIcon = render(t, { leadingIcon: React.createElement('Icon', { testID: 'lead-icon' }) });
  assert.equal(withIcon.node('lead-icon') !== undefined, true);
  assert.equal(withIcon.node('cta').props.accessibilityLabel, '구매하기');
});
