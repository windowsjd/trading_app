import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { it } from 'node:test';

const require = createRequire(import.meta.url);
const { interactionHarness, React, act, flatten } = require('../../../test/interactionTestHarness.cjs');

/** The harness's StyleSheet.hairlineWidth: the open rows' divider. */
const HAIRLINE = 0.5;

const strings = (node: any): string[] =>
  node.children.flatMap((child: any) => (typeof child === 'string' ? [child] : strings(child)));

function row(patch: Record<string, unknown>) {
  return {
    id: 'asset', assetType: 'us_stock', symbol: 'AAPL', name: 'Apple Inc.', market: 'NAS', priceCurrency: 'USD',
    settlementCurrency: 'USD', isActive: true, marketStatus: 'open', tradable: true, changeRate: '1.25',
    price: { state: 'available', currentPrice: '250.12', priceCurrency: 'USD', changeRate: '1.25' }, ...patch,
  };
}

function render(t: any, items: Array<Record<string, unknown>>) {
  const h = interactionHarness();
  h.dimensions = { width: 360, height: 800, fontScale: 1 };
  const { MarketAssetRow } = h.load('src/features/market/MarketAssetRow.tsx', {
    '../../components/common/ActionPressable': { default: h.ActionPressable, __esModule: true },
    '../../components/states/AdminDiagnosticPanel': { default: 'AdminDiagnosticPanel', __esModule: true },
  });
  const renderer = h.render(React.createElement(React.Fragment, null,
    items.map((item) => React.createElement(MarketAssetRow, { key: String(item.id), item, onPress() {} }))));
  t.after(() => act(() => renderer.unmount()));
  const node = (id: string) => renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === id)[0];
  return { renderer, node, text: (id: string) => strings(node(id)).join('') };
}

it('a US stock leads with its Korean name and keeps the English name and symbol under it', (t) => {
  const r = render(t, [row({ id: 'us-aapl' }), row({ id: 'us-klac', symbol: 'KLAC', name: 'KLA Corp.' }),
    row({ id: 'us-elsewhere', market: 'NYS' })]);
  assert.deepEqual([r.text('market-name-us-aapl'), r.text('market-subtitle-us-aapl')], ['애플', '(Apple Inc.) · AAPL']);
  // No Korean name at the source, or a listing that is not this one: the English name and `symbol · market` as before.
  assert.deepEqual([r.text('market-name-us-klac'), r.text('market-subtitle-us-klac')], ['KLA Corp.', 'KLAC · NAS']);
  assert.deepEqual([r.text('market-name-us-elsewhere'), r.text('market-subtitle-us-elsewhere')], ['Apple Inc.', 'AAPL · NYS']);
});

it('a domestic row shows its KRX listing name over its code; coins keep their names; verified coins show their icon, others a monogram', (t) => {
  const r = render(t, [
    row({ id: 'kr', assetType: 'domestic_stock', symbol: '005930', name: 'Samsung Electronics', market: 'KRX', priceCurrency: 'KRW' }),
    row({ id: 'btc', assetType: 'crypto', symbol: 'BTCUSDT', name: 'Bitcoin', market: 'BINANCE' }),
    row({ id: 'pepe', assetType: 'crypto', symbol: 'PEPEUSDT', name: 'Pepe', market: 'BINANCE' }),
    row({ id: 'perp', assetType: 'crypto', symbol: 'ETHUSDT', name: 'Ethereum', market: 'USDⓈ-M 무기한' }),
  ]);
  assert.deepEqual([r.text('market-name-kr'), r.text('market-subtitle-kr')], ['삼성전자', '(005930)']);
  assert.deepEqual([r.text('market-name-btc'), r.text('market-subtitle-btc')], ['Bitcoin', 'BTCUSDT']);
  assert.equal(r.node('market-logo-btc-image').props.source.uri.endsWith('/crypto-logos/btc.png'), true);
  assert.equal(r.node('market-logo-perp-image').props.source.uri.endsWith('/crypto-logos/eth.png'), true, 'futures rows share the coin');
  // Without a verified icon (and with no stock logo key here) the shown name's first letter marks the row.
  assert.deepEqual([r.text('market-logo-pepe-monogram'), r.text('market-logo-kr-monogram')], ['P', '삼']);
  assert.equal(r.node('market-logo-pepe-image') === undefined, true);
});

it('the logo keeps one 40 dp circle that nothing leaves, beside names that wrap rather than overlap', (t) => {
  const r = render(t, [row({ id: 'btc', assetType: 'crypto', symbol: 'BTCUSDT', name: 'Bitcoin', market: 'BINANCE' }),
    row({ id: 'long', symbol: 'SPCX', name: 'Space Exploration Technologies Corp. Class A' })]);
  for (const id of ['btc', 'long']) {
    const circle = flatten(r.node(`market-logo-${id}`).props.style);
    assert.deepEqual([circle.width, circle.height, circle.borderRadius, circle.overflow, circle.flexShrink], [40, 40, 20, 'hidden', 0], id);
    // Decorative: the name is the row's label.
    assert.equal(r.node(`market-logo-${id}`).props.accessibilityElementsHidden, true);
  }
  const icon = flatten(r.node('market-logo-btc-image').props.style);
  assert.deepEqual([icon.width, icon.height, r.node('market-logo-btc-image').props.resizeMode], [40, 40, 'contain']);
  // Names take the room beside the circle and wrap (no line limit); the price column wraps below when needed.
  const nameRow = r.node('market-name-long').parent;
  assert.deepEqual([flatten(nameRow.props.style).minWidth, flatten(r.node('market-name-long').props.style).flexShrink], [0, 1]);
  const identity = nameRow.parent;
  const leading = identity.parent;
  assert.deepEqual([flatten(identity.props.style).flex, flatten(identity.props.style).minWidth], [1, 0]);
  assert.deepEqual([flatten(leading.props.style).flexDirection, flatten(leading.props.style).minWidth], ['row', 0]);
  // The logo comes first in that row (through its memoized component to the host circle).
  let first = leading.children[0];
  while (first && typeof first.type !== 'string') first = first.children[0];
  assert.equal(first === r.node('market-logo-long'), true);
  assert.equal(r.node('market-name-long').props.numberOfLines, undefined);
  assert.equal(r.text('market-subtitle-long'), '(Space Exploration Technologies Corp. Class A) · SPCX');
});

it('a closed US market\'s last confirmed close is labeled 종가 without its session date; other rows carry no label', (t) => {
  const close = { sourceType: 'provider_api', sourceName: 'tiingo_eod', snapshotId: null, fallbackUsed: true,
    fallbackReason: 'market_closed_last_close' };
  const r = render(t, [
    row({ id: 'closed', marketStatus: 'closed', tradable: false,
      price: { state: 'available', currentPrice: '250.12', priceCurrency: 'USD', changeRate: '1.25',
        priceSource: close, priceEffectiveAt: '2026-10-16T20:00:00.000Z' } }),
    row({ id: 'live' }),
    // The KRX display close has its own reason and stays unlabeled (no date either).
    row({ id: 'krx', assetType: 'domestic_stock', symbol: '005930', name: 'Samsung Electronics', market: 'KRX', priceCurrency: 'KRW',
      marketStatus: 'closed', price: { state: 'available', currentPrice: '70000', priceCurrency: 'KRW', changeRate: '0',
        priceSource: { ...close, sourceName: 'koscom_history', fallbackReason: 'market_closed_krx_last_close' } } }),
  ]);
  assert.equal(r.text('market-last-close-closed'), '종가');
  assert.equal([r.node('market-last-close-live'), r.node('market-last-close-krx')].every((node) => node === undefined), true);
});

it('a row is the same open row in every list, the asset pickers included (no current-asset mark)', (t) => {
  const { semantic } = require('../../theme/tokens.ts');
  const h = interactionHarness();
  h.native.StyleSheet = { ...h.native.StyleSheet, hairlineWidth: HAIRLINE };
  h.dimensions = { width: 320, height: 800, fontScale: 2 };
  const { MarketAssetRow } = h.load('src/features/market/MarketAssetRow.tsx', {
    '../../components/common/ActionPressable': { default: h.ActionPressable, __esModule: true },
    '../../components/states/AdminDiagnosticPanel': { default: 'AdminDiagnosticPanel', __esModule: true },
  });
  const item = row({ id: 'kr', assetType: 'domestic_stock', symbol: '005930', name: 'Samsung Electronics', market: 'KRX', priceCurrency: 'KRW' });
  // The detail's and the order screen's sheets pass no current asset (2026-10-28): nothing to mark.
  const renderer = h.render(React.createElement(MarketAssetRow, { item, selected: true, onPress() {} } as any));
  t.after(() => act(() => renderer.unmount()));
  const node = (id: string) => renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === id)[0];
  const press = renderer.root.findAll((n: any) => n.props?.testID === 'market-item-kr' && n.props?.onPress)[0];
  assert.equal(node('market-selected-kr') === undefined, true);
  assert.equal(node('market-name-kr').props.children, '삼성전자');
  assert.deepEqual([press.props.accessibilityState === undefined, press.props['aria-selected'] === undefined], [true, true]);
  // An open row on the list's canvas: one hairline under it, no card fill, frame or corner.
  const style = flatten(press.props.style);
  assert.deepEqual([style.borderBottomWidth, style.borderBottomColor], [HAIRLINE, semantic.border]);
  assert.deepEqual(['backgroundColor', 'borderWidth', 'borderColor', 'borderRadius', 'marginBottom', 'shadowOpacity', 'elevation']
    .filter((key) => style[key] !== undefined), []);
});

it('rows sit open on the canvas: 14 dp rows split by hairlines (none under the last), tabular figures in the financial colors', (t) => {
  const { semantic } = require('../../theme/tokens.ts');
  const { financial } = require('../../theme/financialColors.ts');
  const h = interactionHarness();
  h.native.StyleSheet = { ...h.native.StyleSheet, hairlineWidth: HAIRLINE };
  h.dimensions = { width: 360, height: 800, fontScale: 1 };
  const { MarketAssetRow } = h.load('src/features/market/MarketAssetRow.tsx', {
    '../../components/common/ActionPressable': { default: h.ActionPressable, __esModule: true },
    '../../components/states/AdminDiagnosticPanel': { default: 'AdminDiagnosticPanel', __esModule: true },
  });
  const items = [
    row({ id: 'up', changeRate: '1.25', price: { state: 'available', currentPrice: '250.12', priceCurrency: 'USD', changeRate: '1.25' } }),
    row({ id: 'down', changeRate: '-2.5', price: { state: 'available', currentPrice: '99.5', priceCurrency: 'USD', changeRate: '-2.5' } }),
    row({ id: 'end', changeRate: '0', price: { state: 'available', currentPrice: '10', priceCurrency: 'USD', changeRate: '0' } }),
  ];
  // The lists pass `last` to their final row only.
  const renderer = h.render(React.createElement(React.Fragment, null, items.map((item, index) =>
    React.createElement(MarketAssetRow, { key: String(item.id), item, last: index === items.length - 1, onPress() {} }))));
  t.after(() => act(() => renderer.unmount()));
  const node = (id: string) => renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === id)[0];
  const press = (id: string) => renderer.root.findAll((n: any) => n.props?.testID === `market-item-${id}` && n.props?.onPress)[0];
  for (const id of ['up', 'down', 'end']) {
    const style = flatten(press(id).props.style);
    assert.deepEqual([style.paddingVertical, style.paddingHorizontal, style.flexDirection], [14, undefined, 'row'], id);
    assert.equal(style.borderBottomWidth, id === 'end' ? 0 : HAIRLINE, id);
    assert.equal(style.backgroundColor === undefined && style.borderRadius === undefined && style.marginBottom === undefined, true, id);
    // The row stays a named button with its logo and name/ticker hierarchy.
    assert.equal(press(id).props.accessibilityRole, 'button', id);
    assert.equal(node(`market-logo-${id}`) !== undefined, true, id);
    assert.deepEqual([flatten(node(`market-name-${id}`).props.style).fontSize, flatten(node(`market-subtitle-${id}`).props.style).fontSize], [16, 14], id);
    // Price and change keep one column width as they tick.
    const change = flatten(node(`market-change-${id}`).props.style);
    const price = flatten(node(`market-change-${id}`).parent.children.find((child: any) => child !== node(`market-change-${id}`)).props.style);
    assert.deepEqual([price.fontVariant, change.fontVariant], [['tabular-nums'], ['tabular-nums']], id);
  }
  assert.deepEqual(['up', 'down', 'end'].map((id) => flatten(node(`market-change-${id}`).props.style).color),
    [financial.rise, financial.fall, semantic.secondary]);
});

it('shows 보유중 mini badge when held and renders no per-row market session dot', (t) => {
  const h = interactionHarness();
  const { MarketAssetRow } = h.load('src/features/market/MarketAssetRow.tsx', {
    '../../components/common/ActionPressable': { default: h.ActionPressable, __esModule: true },
    '../../components/states/AdminDiagnosticPanel': { default: 'AdminDiagnosticPanel', __esModule: true },
  });
  const renderer = h.render(React.createElement(React.Fragment, null,
    React.createElement(MarketAssetRow, { item: row({ id: 'open-held', marketStatus: 'open' }), held: true, onPress() {} }),
    React.createElement(MarketAssetRow, { item: row({ id: 'closed-unheld', marketStatus: 'closed' }), held: false, onPress() {} }),
    React.createElement(MarketAssetRow, { item: row({ id: 'crypto-open', assetType: 'crypto', marketStatus: 'always_open' }), held: true, onPress() {} }),
    React.createElement(MarketAssetRow, { item: row({ id: 'unknown-status', marketStatus: 'unknown' }), onPress() {} }),
  ));
  t.after(() => act(() => renderer.unmount()));
  const node = (id: string) => renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === id)[0];
  assert.equal(node('market-held-open-held') !== undefined, true);
  assert.equal(node('market-held-crypto-open') !== undefined, true);
  assert.equal(node('market-held-closed-unheld') === undefined, true);
  for (const id of ['open-held', 'closed-unheld', 'crypto-open', 'unknown-status']) {
    assert.equal(node(`market-session-dot-${id}`) === undefined, true, `${id}: no per-row session dot`);
  }
});
