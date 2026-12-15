import React, { useState } from 'react';
import { Animated, StyleSheet, View, useWindowDimensions, type TextStyle } from '../../theme/native';
import type { AppearanceMode } from '../../theme/appearance';
import { semantic } from '../../theme/tokens';
import type { getHomeTier } from './tierPresentation';
import TierCardBackground from './TierCardBackground';
import TierCardStage, { useTierStage, type TierSpotlight } from './TierCardStage';
import TierEmblem from './TierEmblem';
import { TIER_BACKGROUNDS } from './tierBackgrounds';

export type TierPresentation = NonNullable<ReturnType<typeof getHomeTier>>;

/** Light foregrounds can cross bright facets: a small halo keeps the artwork visible. */
export function tierForeground(tier: TierPresentation, mode: AppearanceMode): TextStyle {
  return {
    color: tier.palette.color,
    ...(mode === 'dark' || tier.id === 'whale' ? {
      textShadowColor: '#001124', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 3,
    } : {}),
  };
}

/**
 * The season tier card (formerly Home's): the original facet background at its
 * own aspect ratio and corner proportion, information on the left and the
 * emblem on the right. Large fonts put the emblem above the information so
 * nothing is clipped; the card grows with its content.
 *
 * `spotlight` (내 순위) adds light around the emblem and moves the emblem
 * itself; the information and the caption render exactly as without it.
 *
 * `plain` keeps the two columns on a flat surface with a hairline outline: no
 * facet artwork and no light layers, so the emblem and the figures are the
 * only things drawn. A `spotlight` then moves the emblem alone (its entrance
 * drop, the top tiers' float).
 */
export default function TierCard({ tier, mode, emblemSize, caption, testID, spotlight, plain = false, children }: {
  tier: TierPresentation;
  mode: AppearanceMode;
  emblemSize: number;
  caption?: React.ReactNode;
  testID?: string;
  spotlight?: TierSpotlight;
  plain?: boolean;
  children: React.ReactNode;
}) {
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const background = TIER_BACKGROUNDS[tier.id][mode];
  const corner = tier.id === 'whale' ? 0.05 : 0.04;
  const headingTop = tier.id === 'whale' ? 0.06 : 0;
  const padding = plain ? PLAIN_PADDING
    : { horizontal: Math.max(12, width * 0.035), top: Math.max(14, width * headingTop + 10), bottom: Math.max(14, width * corner) };
  const stacked = fontScale > 1.3;
  // Outside the background's tier/appearance key: Light/Dark keeps the motion running.
  // The light is placed from sizes and the paddings rendered here, never from a view's onLayout x/y.
  const stage = useTierStage(spotlight ? { tier: tier.id, mode, emblemSize, stacked, spotlight, padding, lights: !plain } : null);
  const emblem = stage ? (
    <View style={styles.emblem} onLayout={stage.onColumnLayout}>
      {/* Transforms move the emblem only: its slot, and the caption under it, keep their layout.
          The moving box is the emblem in the card, so it keeps the emblem's id and stays hidden. */}
      <Animated.View key={tier.id} testID={`home-emblem-${tier.id}`} style={stage.emblemStyle}
        accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden pointerEvents="none">
        <TierEmblem tier={tier.id} size={emblemSize} testID="tier-card-emblem" />
      </Animated.View>
      {caption}
    </View>
  ) : (
    <View style={styles.emblem}>
      <TierEmblem tier={tier.id} size={emblemSize} />
      {caption}
    </View>
  );
  return (
    <View testID={testID} onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)} style={[styles.card, stacked && styles.stacked, plain ? styles.plain : {
      backgroundColor: tier.palette.backgroundColor,
      borderRadius: width * corner,
      minHeight: width ? width / (background.width / background.height) : undefined,
    }, {
      paddingHorizontal: padding.horizontal,
      paddingTop: padding.top,
      paddingBottom: padding.bottom,
    }]}>
      {plain ? null : <TierCardBackground key={`${tier.id}-${mode}`} tier={tier.id} mode={mode} />}
      {stage && !plain ? <TierCardStage stage={stage} /> : null}
      {stacked ? emblem : null}
      <View style={[styles.info, !stacked && styles.infoBeside]}>{children}</View>
      {stacked ? null : emblem}
    </View>
  );
}

const PLAIN_PADDING = { horizontal: 16, top: 16, bottom: 16 };

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 4, overflow: 'hidden', minWidth: 0 },
  plain: { backgroundColor: semantic.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: semantic.border, borderRadius: 14 },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 8 },
  info: { minWidth: 0, gap: 6 },
  infoBeside: { flex: 1 },
  emblem: { alignItems: 'center', flexShrink: 0, maxWidth: '100%' },
});
