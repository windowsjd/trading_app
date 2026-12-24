import React, { createContext, useContext, useState } from 'react';
import Svg, { Path } from 'react-native-svg';
import { Text, View, useWindowDimensions, type LayoutChangeEvent, type StyleProp, type View as ViewType, type ViewStyle } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { financial } from '../../theme/financialColors';
import { useAppearance } from '../../theme/appearance';
import { useSafeAreaInsets } from '../../theme/safeArea';
import { useKeyboardCover } from '../../hooks/useKeyboardCover';
import ActionPressable from '../../components/common/ActionPressable';
import DisclosureTriangle from '../../components/common/DisclosureTriangle';
import type { QuestGuideMeasurable } from '../../features/quest/questGuideBridge';
import { FIT_SLACK, fitFontSize, fitsOneLine } from './stockOrderSummary';
import { useOrderTones } from './orderTones';

/**
 * The order screens' shared frame (2026-12-24): a fixed header (back, the
 * asset, its price and change), the 주문 / 보유(포지션) / 대기 underline tabs
 * and the sticky order footer. Stock, crypto Spot and futures each keep their
 * own form, reads and rules; only this chrome is shared. Open surfaces: thin
 * dividers and tinted chips (orderTones), no bordered cards.
 */
export type ChangeDirection = 'up' | 'down' | null;

/**
 * The least body (per font scale) the fixed chrome must leave: the focused
 * field itself (≈ 48 plus its gaps, scaled with the font; the focus scroll
 * brings it into view, its label may sit above). Merely cramped forms keep
 * their figures: they matter while the order is reviewed.
 */
const MIN_BODY = 64;

/**
 * Room for the field being typed (2026-12-24 follow-up). When the window less
 * the software keyboard cannot hold the full header, tabs and footer plus a
 * minimal body (small phones, large fonts), the header drops its price line
 * and the footer its figures; the name, the tabs and the order button stay,
 * and everything returns once there is room. Decided on the FULL layout's
 * measured heights (kept while compact), so collapsing never feeds back into
 * the decision. `onTopLayout` goes on the view holding the header and tabs,
 * `onFooterLayout` on the footer.
 */
export function useCompactTradingChrome() {
  const { height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardCover(true, insets.bottom);
  const [full, setFull] = useState({ top: 0, footer: 0 });
  const compact = full.top > 0 && height - keyboard - full.top - full.footer < MIN_BODY * Math.max(1, fontScale);
  const measure = (part: 'top' | 'footer') => (event: LayoutChangeEvent) => {
    if (compact) return;
    const next = Math.ceil(event.nativeEvent.layout.height);
    setFull((previous) => (previous[part] === next ? previous : { ...previous, [part]: next }));
  };
  return { compact, onTopLayout: measure('top'), onFooterLayout: measure('footer') };
}

/** A compact footer (useCompactTradingChrome) keeps its button and drops the figures. */
const CompactFooterContext = createContext(false);

/**
 * The fixed header: back, the asset's name (its picker) and identity line,
 * then its price and change. `tools` sit at the right of the name row (chart,
 * 원 환산, 호가 접기). Nothing here scrolls with the form.
 */
export function TradingHeader({
  onBack,
  name,
  nameTestID,
  nameAccessibilityLabel,
  nameAccessibilityHint,
  onNamePress,
  nameDisabled = false,
  nameTargetRef,
  caption,
  price,
  priceTestID,
  priceLabel,
  change,
  tools,
  children,
  compact = false,
}: {
  onBack: () => void;
  name: string;
  nameTestID: string;
  nameAccessibilityLabel: string;
  nameAccessibilityHint?: string;
  onNamePress?: () => void;
  nameDisabled?: boolean;
  /** The beginner guide's target on the name (the futures contract picker). */
  nameTargetRef?: React.Ref<ViewType>;
  /** The identity line under the name: ticker, market or session badges. */
  caption?: React.ReactNode;
  price: string;
  priceTestID: string;
  /** What the price is when it is not the live 현재가 (e.g. 종가, 선물 Last). */
  priceLabel?: string | null;
  change: { text: string; direction: ChangeDirection; testID: string; accessibilityLabel?: string };
  tools?: React.ReactNode;
  /** Header notices (a trial-data notice, admin diagnostics). */
  children?: React.ReactNode;
  /** No room (useCompactTradingChrome): the price line steps aside; notices stay. */
  compact?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { colors } = useAppearance();
  const tones = useOrderTones();
  const { fontScale } = useWindowDimensions();
  const [priceWidth, setPriceWidth] = useState(0);
  // Long KRW prices at large fonts shrink to the row rather than run off it.
  const priceSize = fitFontSize(price, Math.floor(priceWidth * FIT_SLACK), fontScale, 16, 22);
  return (
    <View style={[styles.header, { paddingTop: insets.top + 4 }]} testID="trading-header">
      {/* At large fonts on a narrow screen the tools drop to their own line
          instead of squeezing the name to a few letters. */}
      <View style={styles.nameRow}>
        <ActionPressable testID="trading-back" accessibilityRole="button" accessibilityLabel="뒤로" onPress={onBack} style={styles.back}>
          <Svg width={24} height={24} viewBox="0 0 24 24" aria-hidden>
            <Path d="M15 5l-7 7 7 7" fill="none" stroke={colors.text} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </ActionPressable>
        <View ref={nameTargetRef} collapsable={false} style={[styles.identity, { minWidth: 100 * Math.max(fontScale, 1) }]}>
          <ActionPressable testID={nameTestID} accessibilityRole="button" accessibilityLabel={nameAccessibilityLabel}
            accessibilityHint={nameAccessibilityHint} disabled={nameDisabled || !onNamePress} onPress={onNamePress} style={styles.nameButton}>
            <Text style={styles.name} numberOfLines={2}>{name}</Text>
            {onNamePress ? <DisclosureTriangle direction="down" /> : null}
          </ActionPressable>
        </View>
        {tools ? <View style={styles.tools}>{tools}</View> : null}
      </View>
      <View style={[styles.priceBlock, compact && !children && styles.priceBlockCompact]}>
        {caption && !compact ? <View style={styles.caption}>{caption}</View> : null}
        {compact ? null : <View style={styles.priceRow} onLayout={(event) => {
          const next = Math.floor(event.nativeEvent.layout.width);
          setPriceWidth((previous) => (previous === next ? previous : next));
        }}>
          {priceLabel ? <Text testID={`${priceTestID}-label`} style={styles.priceLabel}>{priceLabel}</Text> : null}
          <Text testID={priceTestID} style={[styles.price, { fontSize: priceSize, lineHeight: Math.ceil(priceSize * 1.36) }]} selectable>{price}</Text>
          <Text testID={change.testID} accessibilityLabel={change.accessibilityLabel} style={styles.change}>
            전일대비{' '}
            <Text style={change.direction === 'up' ? styles.up : change.direction === 'down' ? styles.down : null}>
              {change.text}
            </Text>
          </Text>
        </View>}
        {children}
      </View>
      <View style={[styles.rule, { backgroundColor: tones.divider }]} />
    </View>
  );
}

/**
 * The screen before its asset is known (loading, a failed read, another
 * account): the back button over the state, since the stack header and the
 * tab bar are hidden on order screens.
 */
export function TradingStatusFrame({ onBack, title, children }: { onBack: () => void; title: string; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const { colors } = useAppearance();
  const tones = useOrderTones();
  return (
    <View style={styles.statusFrame} testID="trading-status-frame">
      <View style={[styles.header, { paddingTop: insets.top + 4 }]}>
        <View style={styles.nameRow}>
          <ActionPressable testID="trading-back" accessibilityRole="button" accessibilityLabel="뒤로" onPress={onBack} style={styles.back}>
            <Svg width={24} height={24} viewBox="0 0 24 24" aria-hidden>
              <Path d="M15 5l-7 7 7 7" fill="none" stroke={colors.text} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </ActionPressable>
          <Text accessibilityRole="header" style={styles.name} numberOfLines={1}>{title}</Text>
        </View>
        <View style={[styles.rule, { backgroundColor: tones.divider }]} />
      </View>
      <View style={styles.statusBody}>{children}</View>
    </View>
  );
}

/**
 * Reveals a guide target unless it lies in one of the screen's fixed regions
 * (header, tabs, footer), which never scroll.
 */
export function revealOutside(
  node: QuestGuideMeasurable,
  fixed: ReadonlyArray<React.RefObject<ViewType | null>>,
  reveal: (node: QuestGuideMeasurable) => void,
) {
  node.measureInWindow((_x, y, _width, height) => {
    const regions = fixed.map((ref) => ref.current).filter((region): region is ViewType => !!region);
    let left = regions.length;
    let inside = false;
    if (!left) return reveal(node);
    for (const region of regions) {
      region.measureInWindow((_rx, top, _rw, regionHeight) => {
        if (regionHeight > 0 && y >= top - 1 && y + height <= top + regionHeight + 1) inside = true;
        left -= 1;
        if (left === 0 && !inside) reveal(node);
      });
    }
  });
}

/** A 40dp icon or text tool in the header's name row (44dp target with its slop). */
export function HeaderTool({ testID, accessibilityLabel, accessibilityHint, selected, expanded, disabled = false, onPress, children }: {
  testID: string;
  accessibilityLabel: string;
  accessibilityHint?: string;
  selected?: boolean;
  expanded?: boolean;
  disabled?: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  const tones = useOrderTones();
  return (
    <ActionPressable testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityHint={accessibilityHint}
      accessibilityState={{ ...(selected !== undefined ? { selected } : {}), ...(expanded !== undefined ? { expanded } : {}), disabled }}
      aria-expanded={expanded} aria-pressed={selected} disabled={disabled} hitSlop={2} onPress={onPress}
      style={[styles.tool, selected ? { backgroundColor: tones.chipSelected } : null, disabled ? styles.toolDisabled : null]}>
      {children}
    </ActionPressable>
  );
}

export function ChartToolIcon() {
  const { colors } = useAppearance();
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" aria-hidden>
      <Path d="M5 3v18M2 8h6v7H2zM12 2v17M9 5h6v8H9zM19 6v16M16 11h6v7h-6z" fill="none" stroke={colors.secondary} strokeWidth={1.5} />
    </Svg>
  );
}

/** The order book's show/hide: a ladder of rows, struck through while hidden. */
export function OrderBookToolIcon({ open }: { open: boolean }) {
  const { colors } = useAppearance();
  const tones = useOrderTones();
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" aria-hidden>
      <Path d="M4 5h9M4 9.5h12M4 14.5h7M4 19h11" fill="none" stroke={open ? tones.accent : colors.secondary} strokeWidth={2} strokeLinecap="round" />
      {open ? null : <Path d="M18 4l-14 16" fill="none" stroke={colors.secondary} strokeWidth={1.5} strokeLinecap="round" />}
    </Svg>
  );
}

export type TradingTab<Key extends string> = { key: Key; label: string; testID: string; targetRef?: React.Ref<ViewType> };

/** 주문 | 보유 | 대기 (futures: 주문 | 포지션 | 대기): underline tabs, no counts. */
export function TradingTabs<Key extends string>({ tabs, value, onChange, testID }: {
  tabs: readonly TradingTab<Key>[];
  value: Key;
  onChange: (next: Key) => void;
  testID: string;
}) {
  const tones = useOrderTones();
  return (
    <View testID={testID} accessibilityRole="tablist" style={[styles.tabs, { borderBottomColor: tones.divider }]}>
      {tabs.map((tab) => {
        const selected = tab.key === value;
        return (
          <View key={tab.key} ref={tab.targetRef} collapsable={false} style={styles.tabSlot}>
            <ActionPressable testID={tab.testID} feedback="selection" accessibilityRole="tab" accessibilityLabel={tab.label}
              accessibilityState={{ selected }} aria-selected={selected} onPress={() => { if (!selected) onChange(tab.key); }}
              style={styles.tab}>
              <Text style={[styles.tabText, selected ? styles.tabTextSelected : null]} maxFontSizeMultiplier={1.6}>{tab.label}</Text>
              {selected ? <View testID={`${tab.testID}-indicator`} style={[styles.tabIndicator, { backgroundColor: tones.accent }]} /> : null}
            </ActionPressable>
          </View>
        );
      })}
    </View>
  );
}

/**
 * The order tab's sticky footer: the order's figures (what can be ordered and
 * what this order would take or return) and its one main button. It sits under
 * the scrolling form, above the bottom inset, at the full screen width.
 */
export function TradingFooter({ children, testID = 'trading-footer', footerRef, compact = false, onLayout }: {
  children: React.ReactNode;
  testID?: string;
  footerRef?: React.Ref<ViewType>;
  /** No room (useCompactTradingChrome): only the button stays. */
  compact?: boolean;
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const insets = useSafeAreaInsets();
  const tones = useOrderTones();
  return (
    <View ref={footerRef} collapsable={false} testID={testID} onLayout={onLayout}
      style={[styles.footer, { borderTopColor: tones.divider, paddingBottom: Math.max(insets.bottom, 8) + 8 }]}>
      <CompactFooterContext.Provider value={compact}>{children}</CompactFooterContext.Provider>
    </View>
  );
}

export type FooterFigure = {
  label: string; value: string; testID: string; tone?: 'error' | 'muted'; accessibilityLabel?: string;
  /** A beginner-guide target on this figure (e.g. the futures 가용 증거금). */
  targetRef?: React.Ref<ViewType>;
};

const FIGURE_GAP = 12;
const FIGURE_MIN_SIZE = 9;

/**
 * The footer's figures side by side (2 or 3 columns); a long figure shrinks
 * (down to 9) rather than break between its digits. When one would not fit its
 * column even then (huge amounts at large fonts), the figures stack as
 * label · value rows across the footer.
 */
export function FooterFigures({ figures, note }: {
  figures: readonly FooterFigure[];
  /** One quiet line under the figures (a conditional order's 감시 중 예약 없음). */
  note?: { text: string; testID: string };
}) {
  const { fontScale } = useWindowDimensions();
  const compact = useContext(CompactFooterContext);
  const [width, setWidth] = useState(0);
  const column = (width - FIGURE_GAP * (figures.length - 1)) / Math.max(figures.length, 1);
  const stacked = width > 0 && figures.some((figure) =>
    !fitsOneLine(figure.value, Math.floor(column * FIT_SLACK), fontScale, FIGURE_MIN_SIZE));
  if (compact) return null;
  const row = (
    <View style={[styles.figures, stacked && styles.figuresStacked]} testID="trading-footer-figures" onLayout={(event) => {
      const next = Math.floor(event.nativeEvent.layout.width);
      setWidth((previous) => (previous === next ? previous : next));
    }}>
      {figures.map((figure) => <FigureColumn key={figure.testID} figure={figure} stacked={stacked} />)}
    </View>
  );
  return note ? (
    <View style={styles.figuresWithNote}>
      {row}
      <Text testID={note.testID} style={styles.figureLabel}>{note.text}</Text>
    </View>
  ) : row;
}

function FigureColumn({ figure, stacked }: { figure: FooterFigure; stacked: boolean }) {
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const size = fitFontSize(figure.value, Math.floor(width * FIT_SLACK), fontScale, FIGURE_MIN_SIZE, 14);
  return (
    <View ref={figure.targetRef} collapsable={false} testID={figure.testID} accessible
      accessibilityLabel={figure.accessibilityLabel ?? `${figure.label} ${figure.value}`}
      style={stacked ? styles.figureRow : styles.figure} onLayout={(event) => {
        const next = Math.floor(event.nativeEvent.layout.width);
        setWidth((previous) => (previous === next ? previous : next));
      }}>
      <Text style={[styles.figureLabel, stacked && styles.figureRowLabel]}>{figure.label}</Text>
      <Text testID={`${figure.testID}-value`} style={[styles.figureValue, { fontSize: size, lineHeight: Math.ceil(size * 1.4) },
        stacked && styles.figureRowValue,
        figure.tone === 'error' ? styles.figureError : figure.tone === 'muted' ? styles.figureMuted : null]}>{figure.value}</Text>
    </View>
  );
}

/** An open section inside a tab: a quiet title and its rows, separated by space and a thin rule. */
export function OpenSection({ title, testID, children, style, accessory }: {
  title?: string;
  testID?: string;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  accessory?: React.ReactNode;
}) {
  return (
    <View testID={testID} style={[styles.section, style]}>
      {title || accessory ? (
        <View style={styles.sectionHeader}>
          {title ? <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text> : null}
          {accessory}
        </View>
      ) : null}
      {children}
    </View>
  );
}

// RN types want a mutable array; the style objects below are `as const`.
const TABULAR_NUMS: Array<'tabular-nums'> = ['tabular-nums'];

// Plain objects: the order harnesses load this with minimal native mocks.
const styles = {
  header: { backgroundColor: semantic.surface, paddingHorizontal: 8, gap: 2 },
  statusFrame: { flex: 1, backgroundColor: semantic.surface },
  statusBody: { flex: 1 },
  nameRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 2, minHeight: 48 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  identity: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  nameButton: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', maxWidth: '100%', gap: 6, minHeight: 44, paddingHorizontal: 4 },
  name: { flexShrink: 1, fontSize: 18, lineHeight: 24, fontWeight: '700', color: semantic.text },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0, marginLeft: 'auto' },
  tool: { minWidth: 40, height: 40, paddingHorizontal: 6, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  toolDisabled: { opacity: 0.4 },
  priceBlock: { paddingLeft: 50, paddingRight: 8, paddingBottom: 10, gap: 2, minWidth: 0 },
  priceBlockCompact: { paddingBottom: 4 },
  // A column, so the screen's own caption row wraps inside the header width.
  caption: { minWidth: 0 },
  priceRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8, rowGap: 0, minWidth: 0 },
  priceLabel: { fontSize: 12, lineHeight: 18, color: semantic.muted },
  price: { flexShrink: 1, fontSize: 22, lineHeight: 30, fontWeight: '700', color: semantic.text, fontVariant: TABULAR_NUMS },
  change: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: semantic.secondary, fontVariant: TABULAR_NUMS },
  up: { color: financial.rise },
  down: { color: financial.fall },
  rule: { height: 1, marginHorizontal: -8 },
  tabs: { flexDirection: 'row', backgroundColor: semantic.surface, borderBottomWidth: 1, paddingHorizontal: 8 },
  tabSlot: { flex: 1, minWidth: 0 },
  tab: { minHeight: 46, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  tabText: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: semantic.muted, textAlign: 'center' },
  tabTextSelected: { color: semantic.text, fontWeight: '700' },
  tabIndicator: { position: 'absolute', left: 12, right: 12, bottom: -1, height: 2, borderRadius: 1 },
  footer: { backgroundColor: semantic.surface, borderTopWidth: 1, paddingHorizontal: 16, paddingTop: 10, gap: 10 },
  figures: { flexDirection: 'row', columnGap: FIGURE_GAP, minWidth: 0 },
  figuresStacked: { flexDirection: 'column', rowGap: 4 },
  figuresWithNote: { gap: 4, minWidth: 0 },
  figure: { flex: 1, minWidth: 0, gap: 1 },
  // Stacked: the label on the left, the value at the right edge (its own line when it must).
  figureRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 8, minWidth: 0 },
  figureRowLabel: { flexShrink: 1 },
  figureRowValue: { marginLeft: 'auto', textAlign: 'right' },
  figureLabel: { fontSize: 12, lineHeight: 17, color: semantic.muted },
  figureValue: { fontWeight: '700', color: semantic.text, fontVariant: TABULAR_NUMS },
  figureError: { color: semantic.error },
  figureMuted: { color: semantic.secondary, fontWeight: '600' },
  section: { gap: 8, minWidth: 0 },
  sectionHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 8, rowGap: 4, minHeight: 32 },
  sectionTitle: { flexShrink: 1, fontSize: 15, lineHeight: 21, fontWeight: '700', color: semantic.text },
} as const;
