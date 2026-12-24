import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, View, useWindowDimensions } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../../components/common/ActionPressable';
import { DismissBackdrop } from '../../components/common/BottomSheetBackdrop';
import DisclosureTriangle from '../../components/common/DisclosureTriangle';
import { SheetPortal, useOwnerScreenFocused } from '../../components/common/ScreenSheetHost';
import { marketSortParams, type MarketSort } from './marketSort';

const CRITERIA = [
  { key: 'turnover', sort: 'turnover', label: '거래대금' },
  { key: 'changeRate', sort: 'change', label: '등락률' },
] as const;

/**
 * What the list is ranked by (one dropdown, two choices) and its direction
 * (the arrows beside it). A new choice keeps the direction. The menu is drawn
 * over the screen under its button, as Home's 평가 손익 bubble is, so the list
 * below neither moves nor covers it.
 */
export default function MarketSortControl({ value, onChange }: {
  value: MarketSort;
  onChange: (value: MarketSort) => void;
}) {
  const { sortBy, sortOrder } = marketSortParams(value);
  const [open, setOpen] = useState(false);
  const button = useRef<View | null>(null);
  const current = CRITERIA.find((criterion) => criterion.key === sortBy) ?? CRITERIA[0];
  const close = useCallback(() => setOpen(false), []);
  const select = (criterion: typeof CRITERIA[number], direction: 'asc' | 'desc') => {
    setOpen(false);
    onChange(`${criterion.sort}_${direction}`);
  };
  return (
    <View testID="market-sort-control" style={styles.control}>
      <View ref={button} collapsable={false} style={styles.anchor}>
        <ActionPressable testID="market-sort-dropdown" accessibilityRole="button" accessibilityLabel={`정렬 기준, ${current.label}`}
          accessibilityHint="거래대금과 등락률 중에서 고릅니다." accessibilityState={{ expanded: open }} aria-expanded={open}
          onPress={() => setOpen(true)} style={styles.dropdown}>
          <Text testID="market-sort-current" style={styles.currentText}>{current.label}</Text>
          <DisclosureTriangle direction="down" color={semantic.secondary} />
        </ActionPressable>
      </View>
      <View style={styles.arrows}>
        {(['asc', 'desc'] as const).map((direction) => {
          const selected = sortOrder === direction;
          return (
            <ActionPressable key={direction} testID={`market-sort-${direction}`}
              feedback="none"
              accessibilityRole="radio" accessibilityLabel={direction === 'asc' ? '오름차순' : '내림차순'}
              accessibilityState={{ checked: selected }} aria-checked={selected}
              onPress={() => select(current, direction)}
              style={[styles.arrow, direction === 'asc' ? styles.asc : styles.desc]}>
              <DisclosureTriangle testID={`market-sort-${direction}-triangle`}
                direction={direction === 'asc' ? 'up' : 'down'}
                color={selected ? semantic.secondaryActionForeground : semantic.muted} />
            </ActionPressable>
          );
        })}
      </View>
      {open ? (
        <SortMenu button={button} onClose={close}>
          {CRITERIA.map((criterion) => {
            const selected = criterion.key === sortBy;
            return (
              <ActionPressable key={criterion.key} testID={`market-sort-${criterion.key}`}
                accessibilityRole="radio" accessibilityLabel={`${criterion.label} 정렬`}
                accessibilityState={{ checked: selected }} aria-checked={selected}
                onPress={() => select(criterion, sortOrder)} style={styles.option}>
                <Text style={selected ? styles.selectedText : styles.optionText}>{criterion.label}</Text>
              </ActionPressable>
            );
          })}
        </SortMenu>
      ) : null}
    </View>
  );
}

type Point = { x: number; y: number };

/** Under `button`; a tap anywhere else, Android Back or leaving the screen closes it. */
function SortMenu({ button, onClose, children }: {
  button: React.RefObject<View | null>; onClose: () => void; children: React.ReactNode;
}) {
  const { width, fontScale } = useWindowDimensions();
  // Four Korean letters at the reader's text size, and the padding around them.
  const menuWidth = Math.round(76 + 56 * Math.max(1, fontScale || 1));
  const focused = useOwnerScreenFocused();
  const layer = useRef<View | null>(null);
  // Both measured in the window, so only their distance counts: a window
  // offset (Android edge to edge) is the same in the two.
  const [below, setBelow] = useState<Point | null>(null);
  const [origin, setOrigin] = useState<Point | null>(null);
  useEffect(() => {
    if (!focused) onClose();
  }, [focused, onClose]);
  useEffect(() => {
    button.current?.measureInWindow?.((x, y, _width, height) => setBelow({ x, y: y + height }));
    const subscription = BackHandler?.addEventListener?.('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription?.remove();
  }, [button, onClose]);
  const left = below && origin ? Math.max(8, Math.min(below.x - origin.x, width - menuWidth - 8)) : 0;
  return (
    <SheetPortal>
      <View ref={layer} collapsable={false} pointerEvents="box-none" style={styles.layer}
        onLayout={() => layer.current?.measureInWindow?.((x, y) => setOrigin({ x, y }))}>
        <DismissBackdrop testID="market-sort-backdrop" accessibilityLabel="정렬 기준 닫기" onPress={onClose} />
        <View testID="market-sort-menu" accessibilityRole="radiogroup"
          // Not drawn before its place is known.
          style={[styles.menu, { width: menuWidth }, below && origin ? { left, top: below.y - origin.y } : styles.unplaced]}>
          {children}
        </View>
      </View>
    </SheetPortal>
  );
}

const styles = StyleSheet.create({
  control: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  anchor: { flexShrink: 0 },
  // As wide as its text and triangle: no fill, no fixed width.
  dropdown: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, borderRadius: 8 },
  currentText: { fontSize: 13, lineHeight: 20, fontWeight: '600', color: semantic.text },
  // Contiguous upper/lower targets never overlap. Align the triangles toward
  // their shared boundary, leaving a 2px visual gap in a transparent 44 × 48 area.
  arrows: { flexShrink: 0 },
  arrow: { width: 44, height: 24, alignItems: 'center' },
  asc: { justifyContent: 'flex-end', paddingBottom: 1 },
  desc: { justifyContent: 'flex-start', paddingTop: 1 },
  layer: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  menu: {
    position: 'absolute', padding: 4, borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth, borderColor: semantic.border, backgroundColor: semantic.surface,
    shadowColor: '#000000', shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
  },
  unplaced: { opacity: 0 },
  option: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 8 },
  optionText: { fontSize: 14, lineHeight: 20, fontWeight: '500', color: semantic.text },
  selectedText: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: semantic.secondaryActionForeground },
});
