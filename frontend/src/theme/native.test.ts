import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { primaryGradient, semantic, resolveSemanticColor, resolveSemanticStyle } from './tokens.ts';
import { financial, getFinancialColors } from './financialColors.ts';

const require = createRequire(import.meta.url);
const { load } = require('../../test/ledgerTestHarness.cjs');
const { inlineTradingHarness } = require('../../test/inlineTradingHarness.cjs');
const React = require('react');
const { PALETTES } = load(resolve('src/theme/appearance.tsx'), {
  react: React,
  'react-native': { Appearance: {}, Platform: { OS: 'web' }, StatusBar: 'StatusBar', useColorScheme: () => 'light', View: 'View' },
  '@react-native-async-storage/async-storage': {},
});
const flatten = (style: any): any => Array.isArray(style)
  ? Object.assign({}, ...style.map(flatten)) : (style || {});
const native = {
  View: 'View', Text: 'Text', TextInput: 'TextInput', ScrollView: 'ScrollView',
  FlatList: 'FlatList', Pressable: 'Pressable', SafeAreaView: 'SafeAreaView',
  KeyboardAvoidingView: 'KeyboardAvoidingView', ActivityIndicator: 'ActivityIndicator',
  StyleSheet: { flatten },
};

test('secondary action roles resolve exact appearance colors independently of financial and global selection roles', () => {
  for (const mode of ['light', 'dark'] as const) for (const preference of ['red_blue', 'green_red'] as const) {
    const expected = mode === 'light' ? ['#EAF4FC', '#285B85'] : ['#20364A', '#70AFFF'];
    assert.equal(resolveSemanticColor(semantic.secondaryActionSurface, PALETTES[mode], mode, preference), expected[0]);
    assert.equal(resolveSemanticColor(semantic.secondaryActionForeground, PALETTES[mode], mode, preference), expected[1]);
    const UI = themed(mode, preference);
    assert.equal(flatten(UI.Pressable.render({ style: { backgroundColor: semantic.secondaryActionSurface } }, null).props.style).backgroundColor, expected[0]);
    assert.equal(flatten(UI.Text.render({ style: { color: semantic.secondaryActionForeground } }, null).props.style).color, expected[1]);
    assert.equal(PALETTES[mode].selected, mode === 'light' ? '#202a35' : '#303137');
    for (const color of [...primaryGradient.colors, primaryGradient.foreground]) {
      assert.equal(resolveSemanticColor(color, PALETTES[mode], mode, preference), color);
    }
  }
  assert.deepEqual(primaryGradient.colors, ['#326FE5', '#4C32E5']);
  assert.equal(primaryGradient.foreground, '#FFFFFF');
  assert.deepEqual([primaryGradient.start, primaryGradient.end], [{ x: '0%', y: '50%' }, { x: '100%', y: '50%' }]);
  assert.deepEqual(primaryGradient.locations, ['0%', '100%']);
  assert.equal(primaryGradient.opacity, 1);
});
function themed(mode: 'light' | 'dark', financialPreference: 'red_blue' | 'green_red' = 'red_blue') {
  const appearance = { useAppearance: () => ({ mode, financialPreference, colors: PALETTES[mode] }) };
  return load(resolve('src/theme/native.tsx'), {
    react: React, 'react-native': native, './appearance': appearance,
    './tokens': require('./tokens.ts'),
  });
}

test('explicit semantic tokens resolve in both modes; arbitrary hex is never inferred', () => {
  for (const mode of ['light', 'dark'] as const) {
    const UI = themed(mode);
    const card = UI.View.render({ style: { backgroundColor: semantic.surface, borderColor: semantic.border } }, null);
    assert.equal(flatten(card.props.style).backgroundColor, PALETTES[mode].surface);
    assert.equal(flatten(card.props.style).borderColor, PALETTES[mode].border);
    const up = UI.Text.render({ style: { color: financial.rise }, children: '상승' }, null);
    const down = UI.Text.render({ style: { color: financial.buy }, children: '매수' }, null);
    assert.equal(flatten(up.props.style).color, getFinancialColors(mode).rise);
    assert.equal(flatten(down.props.style).color, getFinancialColors(mode).buy);
  }
  assert.equal(flatten(resolveSemanticStyle({ backgroundColor: '#fafafa' }, PALETTES.dark, 'dark')).backgroundColor, '#fafafa');
  assert.equal(resolveSemanticColor('#a13e3b', PALETTES.dark, 'dark'), '#a13e3b');
});

test('shared native TextInput keeps value, placeholder, caret and selection visible in both modes', () => {
  for (const mode of ['light', 'dark'] as const) {
    const Input = themed(mode).TextInput;
    for (const editable of [true, false]) {
      const node = Input.render({ value: '123456789.123456789', placeholder: '수량 입력', editable,
        style: { color: semantic.text, backgroundColor: semantic.input, minHeight: 54, lineHeight: 24 } }, null);
      const style = flatten(node.props.style);
      assert.equal(node.props.value, '123456789.123456789'); assert.equal(node.props.editable, editable);
      assert.equal(style.color, PALETTES[mode].text);
      assert.equal(style.backgroundColor, PALETTES[mode].input);
      assert.equal(node.props.placeholderTextColor, PALETTES[mode].placeholder);
      assert.equal(node.props.selectionColor, PALETTES[mode].cursor);
      assert.equal(node.props.cursorColor, PALETTES[mode].cursor);
      assert.equal(node.props.underlineColorAndroid, 'transparent');
      assert.equal(node.props.textAlignVertical, 'center');
      assert.equal(style.minHeight, 54); assert.equal(style.lineHeight, 24);
      assert.equal(style.opacity, editable ? undefined : 0.7);
    }
  }
});

test('scroll views and lists hand a tap to the button under it while the soft keyboard is up', () => {
  const UI = themed('light');
  for (const name of ['ScrollView', 'FlatList'] as const) {
    // React Native's own default ('never') spends that first tap on dismissing the keyboard.
    assert.equal(UI[name].render({}, null).props.keyboardShouldPersistTaps, 'handled', name);
    // A screen that states its own policy keeps it.
    assert.equal(UI[name].render({ keyboardShouldPersistTaps: 'always' }, null).props.keyboardShouldPersistTaps, 'always', name);
  }
});

test('every scroll container in the app goes through that default; none opts back into eating taps', () => {
  const sources = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) return sources(file);
    return /\.tsx?$/u.test(entry.name) && !/\.test\.ts$/u.test(entry.name) ? [file] : [];
  });
  const bypass: string[] = [];
  const optOut: string[] = [];
  for (const file of sources(resolve('src'))) {
    if (file.endsWith(join('theme', 'native.tsx'))) continue;
    const source = readFileSync(file, 'utf8');
    for (const [, names] of source.matchAll(/import\s+(?!type\b)\{([^}]*)\}\s*from\s*'react-native'/gu)) {
      const runtime = names.split(',').map((name) => name.trim()).filter((name) => name && !name.startsWith('type '));
      if (runtime.some((name) => /^(ScrollView|FlatList|SectionList|VirtualizedList)\b/u.test(name))) bypass.push(file);
    }
    if (/keyboardShouldPersistTaps=(?:"never"|\{\s*(?:false|'never')\s*\})/u.test(source)) optOut.push(file);
  }
  assert.deepEqual(bypass, [], 'import scroll containers from theme/native');
  assert.deepEqual(optOut, []);
});

for (const width of [320, 360, 390]) {
  test(`${width}px Order keeps two columns and native quantity, amount and limit values`, async (t) => {
    const h = inlineTradingHarness(); h.dimensions = { width, height: 700, fontScale: 2 };
    await h.mount(); t.after(h.close);
    const row = h.node('asset-trading-columns');
    assert.equal(flatten(row.props.style).flexDirection, 'row');
    assert.ok(h.node('asset-order-column'));
    assert.ok(h.node('asset-price-column'));
    // The ratio slider left the order form (2026-12-24): −/+ steppers and 25–100% chips.
    assert.equal(h.node('order-quantity-slider') === undefined, true);
    assert.equal(h.node('order-quantity-input-stepper') !== undefined, true);
    assert.equal(h.node('order-ratio-100') !== undefined, true);
    const amount = h.node('order-quantity-input');
    assert.match(amount.props.accessibilityLabel, /매수 금액/);
    assert.match(amount.props.placeholder, /매수 금액/);
    await h.input('order-quantity-input', '123456789.123456789');
    assert.equal(h.node('order-quantity-input').props.value, '123456789.123456789');
    await h.selectOrderType('limit');
    const limit = h.node('order-limit-price-input');
    assert.ok(limit);
    const style = flatten(limit.props.style);
    assert.equal(style.width, '100%');
    assert.ok(style.minHeight >= 68);
    assert.ok(style.lineHeight >= 44);
    assert.ok(style.paddingHorizontal <= 4);
    await h.input('order-limit-price-input', '0.000000123456789');
    assert.equal(h.node('order-limit-price-input').props.value, '0.000000123456789');
  });

  test(`${width}px limit buy keeps the quote column beside the order inputs and its 익절/손절 설정 button`, async (t) => {
    const h = inlineTradingHarness(); h.dimensions = { width, height: 700, fontScale: 1.5 };
    h.entryTpSlList = { tradingAccountId: 'general', capabilities: { spot: { enabled: true, canCreate: true }, futures: { enabled: false, canCreate: false },
      canCancel: true, maxPendingPerAccount: 30, maxPerEntry: 10 }, entry: null, plans: [], pagination: { limit: 100, offset: 0, total: 0, returned: 0, nextOffset: null } };
    await h.mount(); t.after(h.close);
    const columns = () => {
      const row = h.node('asset-trading-columns');
      return { row: flatten(row.props.style).flexDirection,
        price: ((style) => `${style.flex}/${style.flexBasis ?? '-'}`)(flatten(h.node('asset-price-column').props.style)),
        order: flatten(h.node('asset-order-column').props.style).flex,
        book: h.node('asset-order-book') !== undefined };
    };
    // The book keeps its 38% share beside the 62% form (never collapsed to a stacked `auto` basis).
    const sideBySide = { row: 'row', price: '38/-', order: 62, book: true };
    assert.deepEqual(columns(), sideBySide, 'market buy');
    await h.selectOrderType('limit');
    // The 익절/손절 설정 button appears for a limit buy and is no reason to move the book.
    assert.equal(h.node('order-tp-sl-button') !== undefined, true);
    assert.deepEqual(columns(), sideBySide, 'limit buy');
    await h.press('asset-detail-sell-button');
    assert.equal(h.node('order-tp-sl-button') === undefined, true);
    assert.deepEqual(columns(), sideBySide, 'limit sell');
    await h.selectOrderType('market');
    assert.deepEqual(columns(), sideBySide, 'market sell');
  });
}

test('wide Order also keeps the trading and quote columns', async (t) => {
  const h = inlineTradingHarness(); h.dimensions = { width: 800, height: 900, fontScale: 1 };
  await h.mount(); t.after(h.close);
  assert.equal(flatten(h.node('asset-trading-columns').props.style).flexDirection, 'row');
});

test('financial roles stay distinct from neutral roles in the actual palettes', () => {
  const appearance = load(resolve('src/theme/appearance.tsx'), {
    react: React,
    'react-native': { Appearance: {}, Platform: { OS: 'web' }, StatusBar: 'StatusBar', useColorScheme: () => 'light', View: 'View' },
    '@react-native-async-storage/async-storage': {},
  });
  const { light, dark } = appearance.PALETTES;
  for (const mode of ['light', 'dark'] as const) {
    const colors = appearance.PALETTES[mode];
    assert.match(getFinancialColors(mode).buy, /^#/);
    assert.match(getFinancialColors(mode).sell, /^#/);
    assert.notEqual(getFinancialColors(mode).buy, getFinancialColors(mode).sell);
    assert.notEqual(getFinancialColors(mode).rise, getFinancialColors(mode).fall);
    for (const role of Object.keys(financial) as (keyof typeof financial)[]) {
      assert.equal(role in colors, false, `${role} must not live in PALETTES`);
      assert.equal(role in semantic, false, `${role} must not be a neutral token`);
      assert.equal(resolveSemanticColor(financial[role], colors, mode), getFinancialColors(mode)[role]);
    }
  }
  assert.notEqual(light.navigation, dark.navigation);
  assert.equal(dark.navigation, '#080a0d');
});


test('surface hierarchy uses white light cards and neutral charcoal dark cards with inset controls', () => {
  assert.equal(PALETTES.light.screen, '#fcfcfd');
  assert.equal(PALETTES.light.surface, '#ffffff');
  assert.equal(PALETTES.light.raised, '#f7f8fa');
  assert.equal(PALETTES.light.navigation, '#ffffff');
  assert.equal(PALETTES.light.border, '#e5e8eb');
  assert.equal(PALETTES.dark.screen, '#15171c');
  assert.equal(PALETTES.dark.surface, '#1c1d21');
  assert.equal(PALETTES.dark.raised, '#292a2f');
  assert.equal(PALETTES.dark.input, '#292a2f');
  assert.equal(PALETTES.dark.border, '#3b3d43');
  assert.equal(PALETTES.dark.selected, '#303137');
  for (const mode of ['light', 'dark'] as const) {
    const colors = PALETTES[mode];
    assert.equal(colors.input, colors.raised);
    assert.equal(new Set([colors.screen, colors.surface, colors.raised]).size, 3);
    assert.equal(new Set([colors.text, colors.secondary, colors.muted]).size, 3);
    const UI = themed(mode);
    for (const role of ['screen', 'surface', 'raised', 'input', 'selected'] as const) {
      assert.equal(flatten(UI.View.render({ style: { backgroundColor: semantic[role] } }, null).props.style).backgroundColor, colors[role]);
    }
  }
});


test('actual native wrappers resolve both financial presets while UI status colors remain unchanged', () => {
  for (const mode of ['light', 'dark'] as const) for (const preference of ['red_blue', 'green_red'] as const) {
    const UI = themed(mode, preference);
    const palette = getFinancialColors(mode, preference);
    for (const role of Object.keys(financial) as (keyof typeof financial)[]) {
      const node = UI.Text.render({ style: { color: financial[role] } }, null);
      assert.equal(flatten(node.props.style).color, palette[role]);
    }
    for (const role of ['error', 'warning', 'success', 'navigationActive', 'info'] as const) {
      const node = UI.Text.render({ style: { color: semantic[role] } }, null);
      assert.equal(flatten(node.props.style).color, PALETTES[mode][role]);
    }
  }
});
