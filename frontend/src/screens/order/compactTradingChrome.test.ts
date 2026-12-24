import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { it } from 'node:test';
const require = createRequire(import.meta.url);
const React = require('react');
const { act, create } = require('react-test-renderer');
const { load } = require('../../../test/ledgerTestHarness.cjs');

const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } });

it('a compact height that is measured late never stands for the full layout (short screen, large text)', async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const { useCompactTradingChrome } = load(resolve('src/screens/order/TradingFrame.tsx'), {
    'react-native': { StyleSheet: { create: (styles: unknown) => styles }, useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2 }) },
    'react-native-svg': {}, '../../theme/safeArea': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    '../../hooks/useKeyboardCover': { useKeyboardCover: () => 0 },
    '../../theme/tokens': new Proxy({}, { get: () => new Proxy({}, { get: () => '#000' }) }),
    '../../components/common/ActionPressable': {}, '../../components/common/DisclosureTriangle': {}, './orderTones': {},
  });
  let chrome: { compact: boolean; onTopLayout: (event: unknown) => void; onFooterLayout: (event: unknown) => void };
  function Probe() { chrome = useCompactTradingChrome(); return null; }
  let renderer: { unmount: () => void };
  await act(async () => { renderer = create(React.createElement(Probe)); });
  const beforeCompact = chrome!;
  await act(async () => { chrome.onTopLayout(layout(328)); chrome.onFooterLayout(layout(218)); });
  assert.equal(chrome!.compact, true);
  // React Native Web reads the size a task later: the earlier render's handler gets the compact footer.
  await act(async () => { beforeCompact.onFooterLayout(layout(99)); beforeCompact.onTopLayout(layout(150)); });
  assert.equal(chrome!.compact, true);
  await act(async () => { renderer.unmount(); });
});
