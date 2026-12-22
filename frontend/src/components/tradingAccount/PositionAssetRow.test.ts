import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolve } from 'node:path';
import { load, elements } from '../../../test/ledgerTestHarness.cjs';
import { holding } from '../../../test/positionFixture.ts';
import { semantic, resolveSemanticStyle } from '../../theme/tokens.ts';
import { financial, getFinancialColors } from '../../theme/financialColors.ts';

const Row = load(resolve('src/components/tradingAccount/PositionAssetRow.tsx'), {
  '../states/AdminDiagnosticPanel': { default: 'AdminDiagnosticPanel', __esModule: true },
  'react-native': { Text: 'Text', View: 'View', useWindowDimensions: () => ({width: 390, fontScale: 1}), StyleSheet: { create: (styles) => styles } },
}).default;
const find = (tree, id) => elements(tree).find((node) => node.props.testID === id);

describe('shared PositionAssetRow', () => {
  it('shows identity, actual quantity and canonical local value and PnL in the summary row', () => {
    const position = holding('samsung', { quantity: '10.000000' });
    const tree = Row({ position, testID: 'holding', onPress() {} });
    assert.equal(find(tree, 'holding-name').props.children, '삼성전자');
    assert.deepEqual(elements(find(tree, 'holding-values'), 'Text').map((node) => node.props.children), [
      '1,120,000원', '+1,000원 (+4.82%)',
    ]);
    const text = elements(tree, 'Text').map((node) => node.props.children).join(' ');
    assert.doesNotMatch(text, /평균\s*매입가|현재가|현재 단가|987,654|80,000/);
    assert.equal(find(tree, 'holding-quantity') !== undefined, true);
    const valueStyle = find(tree, 'holding-value').props.style;
    const rateStyle = find(tree, 'holding-return').props.style[0];
    assert.ok(valueStyle.fontSize > rateStyle.fontSize);
    assert.equal(position.quantity, '10.000000');
  });

  it("is an open row: no box, a hairline under it; a caller's box (enclosed) or the list's last row drops the divider", () => {
    const HAIRLINE = 0.5;
    const OpenRow = load(resolve('src/components/tradingAccount/PositionAssetRow.tsx'), {
      '../states/AdminDiagnosticPanel': { default: 'AdminDiagnosticPanel', __esModule: true },
      'react-native': { Text: 'Text', View: 'View', useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
        StyleSheet: { create: (styles) => styles, hairlineWidth: HAIRLINE } },
    }).default;
    const position = holding('samsung');
    const rowStyle = (props = {}) => Object.assign({},
      ...[find(OpenRow({ position, testID: 'holding', ...props }), 'holding').props.style].flat(Infinity).filter(Boolean));
    // Pressable or not, the same row.
    for (const onPress of [undefined, () => {}]) {
      const open = rowStyle({ onPress });
      assert.deepEqual([open.paddingVertical, open.borderBottomWidth, open.borderBottomColor], [14, HAIRLINE, semantic.border]);
      assert.deepEqual(['borderWidth', 'borderRadius', 'backgroundColor', 'shadowOpacity', 'elevation'].filter((key) => open[key] !== undefined), []);
      const last = rowStyle({ onPress, last: true }), enclosed = rowStyle({ onPress, enclosed: true });
      assert.deepEqual([last.borderBottomWidth, last.paddingVertical], [0, 14], 'the last row keeps its height');
      assert.deepEqual([enclosed.borderBottomWidth, enclosed.paddingVertical], [0, 6], "inside a caller's box: its spacing, no divider");
    }
    // The name leads at 16/600; the amount is the row's figure: 16/700 in tabular digits.
    const tree = OpenRow({ position, testID: 'holding' });
    const name = find(tree, 'holding-name').props.style, value = find(tree, 'holding-value').props.style;
    assert.deepEqual([name.fontSize, name.lineHeight, name.fontWeight], [16, 22, '600']);
    assert.deepEqual([value.fontSize, value.lineHeight, value.fontWeight, value.fontVariant], [16, 22, '700', ['tabular-nums']]);
  });

  it("draws the market list's logo from the holding's own identity and shown name", () => {
    const cases = [
      [holding('btc', { assetType: 'crypto', market: 'BINANCE', symbol: 'BTCUSDT' }), 'crypto', 'BINANCE', 'BTCUSDT'],
      [holding('samsung'), 'domestic_stock', 'KRX', '005930'],
      [holding('aapl', { assetType: 'us_stock', market: 'NAS', symbol: 'AAPL', name: 'Apple Inc.' }), 'us_stock', 'NAS', 'AAPL'],
    ] as const;
    for (const [position, assetType, market, symbol] of cases) {
      const tree = Row({ position, testID: 'holding', onPress() {} });
      const logo = find(tree, 'holding-logo');
      assert.equal(logo !== undefined, true);
      assert.deepEqual([logo.props.assetType, logo.props.market, logo.props.symbol], [assetType, market, symbol]);
      // The name the row shows (a US listing's Korean name) marks a missing logo.
      assert.equal(logo.props.name, find(tree, 'holding-name').props.children);
    }
  });

  for (const state of ['stale_cache', 'unavailable']) {
    it(`${state} preserves crypto quantity while preserving valuation semantics`, () => {
      const position = holding('btc', { assetType: 'crypto', market: 'BINANCE', symbol: 'BTCUSDT', quantity: '0.00080500' });
      Object.assign(position.valuation, { state });
      const tree = Row({ position, testID: 'holding', onPress() {} });
      assert.equal(find(tree, 'holding-quantity') !== undefined, true);
      assert.equal(find(tree, 'holding-quantity').props.children, '보유수량 0.000805 BTC');
      assert.equal(position.quantity, '0.00080500');
      assert.equal(find(tree, 'holding-value').props.children, state === 'unavailable' ? '-' : '1,120,000원');
      assert.equal(find(tree, 'holding-return').props.children, state === 'unavailable' ? '-' : '+1,000원 (+4.82%)');
      assert.match(find(tree, 'holding-notice').props.children, state === 'unavailable' ? /현재 시세 조회 불가/ : /이전 시세/);
    });
  }

  for (const mode of ['light', 'dark'] as const) for (const preference of ['red_blue', 'green_red'] as const) {
    it(`${mode}/${preference} uses financial direction only for returns`, () => {
      const colors = { text: 'primary', secondary: 'secondary' };
      for (const [returnRate, role] of [['4.82', 'rise'], ['-2.14', 'fall'], ['0', 'neutral']] as const) {
        const position = holding();
        Object.assign(position.valuation, { returnRate, unrealizedPnl: returnRate });
        const tree = Row({ position, testID: 'holding', onPress() {} });
        const rate = find(tree, 'holding-return');
        assert.equal(rate.props.style[1].color, role === 'neutral' ? semantic.secondary : financial[role]);
        const resolved = resolveSemanticStyle(rate.props.style, colors as any, mode, preference);
        const color = Object.assign({}, ...resolved.flat(Infinity)).color;
        assert.equal(color, role === 'neutral' ? 'secondary' : getFinancialColors(mode, preference)[role]);
        assert.equal(find(tree, 'holding-value').props.style.color, undefined);
        assert.equal(find(tree, 'holding-quantity') !== undefined, true);
      }
    });
  }

  it('formats USD holdings with fixed 2-decimal amounts, comma-grouped quantity, and KRW secondary equivalent', () => {
    const position = holding('ada', {
      assetType: 'crypto',
      market: 'BINANCE',
      symbol: 'ADAUSDT',
      name: 'Cardano',
      currencyCode: 'USD',
      quantity: '3710.77547000',
      valuation: {
        state: 'available',
        currentPrice: '0.1272',
        priceCurrency: 'USD',
        positionValue: '472.01',
        positionValueKrw: '660814',
        unrealizedPnl: '-429.5',
        unrealizedPnlKrw: '-601300',
        returnRate: '-47.64',
        assetPriceSnapshotId: 'snap',
        priceEffectiveAt: '',
        priceCapturedAt: '',
        priceSource: null,
      },
    });
    const tree = Row({ position, testID: 'holding', onPress() {} });
    assert.equal(find(tree, 'holding-quantity').props.children, '보유수량 3,710.77547 ADA');
    assert.equal(find(tree, 'holding-value').props.children, '$472.01');
    assert.equal(find(tree, 'holding-return').props.children, '-$429.50 (-47.64%)');
    assert.equal(find(tree, 'holding-krw-value').props.children, '약 660,814원');
  });
});
