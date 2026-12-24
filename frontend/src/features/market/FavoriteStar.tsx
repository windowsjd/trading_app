import React from 'react';
import Svg, { Path } from 'react-native-svg';
import ActionPressable from '../../components/common/ActionPressable';
import { useAppearance } from '../../theme/appearance';
import { StyleSheet } from '../../theme/native';

const STAR = 'M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.9l-5.4 3 1.1-6.1-4.5-4.2 6.1-.8L12 3.2Z';

/** Outline = not a favorite, filled = a favorite: the shape tells it, not only the color. */
function StarIcon({ on, size }: { on: boolean; size: number }) {
  const { colors } = useAppearance();
  const color = on ? colors.secondaryActionForeground : colors.muted;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={on ? color : 'none'} stroke={color} strokeWidth={1.8}
      strokeLinejoin="round" aria-hidden focusable={false}>
      <Path d={STAR} />
    </Svg>
  );
}

/** The star beside a row's name; pressing it never opens the row. */
export function FavoriteStarButton({ testID, name, on, onPress }: {
  testID: string; name: string;
  /** null: the member's favorites are not known yet. */
  on: boolean | null; onPress: () => void;
}) {
  return (
    <ActionPressable testID={testID} accessibilityRole="button" accessibilityLabel={`${name} 즐겨찾기`}
      accessibilityState={{ selected: !!on, busy: on === null }} aria-pressed={!!on} aria-busy={on === null}
      hitSlop={STAR_SLOP} onPress={onPress} style={[styles.star, on === null && styles.unknown]}>
      <StarIcon on={!!on} size={18} />
    </ActionPressable>
  );
}

/** Right of the sort arrows: every product, or only the favorites. */
export function FavoritesFilterButton({ on, onPress }: { on: boolean; onPress: () => void }) {
  return (
    <ActionPressable testID="market-favorites-filter" accessibilityRole="button" accessibilityLabel="즐겨찾기만 보기"
      accessibilityState={{ selected: on }} aria-pressed={on} onPress={onPress} style={styles.filter}>
      <StarIcon on={on} size={20} />
    </ActionPressable>
  );
}

// 32 drawn, 44 touched; the row keeps the height its text gives it.
const STAR_SLOP = { top: 6, bottom: 6, left: 2, right: 10 };
const styles = StyleSheet.create({
  star: { width: 32, height: 32, marginVertical: -6, borderRadius: 16, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  unknown: { opacity: 0.4 },
  filter: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
});
