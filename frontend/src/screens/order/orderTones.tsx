// A .tsx module: the order harnesses load it through their mocks (theme/appearance).
import { useCallback, useState } from 'react';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';
import { useAppearance } from '../../theme/appearance';

/**
 * The order screens' open surfaces (2026-12-24): the palette's surface (white
 * in light mode) with thin dividers, the brand accent for selection and tinted
 * chips (radius 8). These tones are the order screens' own — the shared
 * appearance palette other screens draw with stays as it is.
 */
export const ORDER_TONES = {
  light: { divider: '#EEF1F5', accent: '#326FE5', chip: '#F6F8FA', chipSelected: '#EEF4FF' },
  dark: { divider: '#2C2E34', accent: '#70AFFF', chip: '#26282D', chipSelected: 'rgba(112, 175, 255, 0.16)' },
} as const;
export type OrderTones = (typeof ORDER_TONES)[keyof typeof ORDER_TONES];

export function useOrderTones(): OrderTones {
  return ORDER_TONES[useAppearance().mode];
}

/** The tinted chip every order control uses (ratio picks, trigger direction, steppers). */
export function orderChipStyle(tones: OrderTones, selected: boolean): ViewStyle {
  return {
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: selected ? tones.chipSelected : tones.chip,
    borderColor: selected ? tones.accent : 'transparent',
  };
}

/** Gap between the four ratio chips (25/50/75/100%). */
export const RATIO_CHIP_GAP = 6;

/**
 * The ratio chips: one row of four, or two rows of two when "100%" would not
 * fit a quarter of the row (large fonts beside the order book). Measured, so
 * the grid never lands three-and-one; before the first layout it is one row.
 */
export function useRatioChipGrid(fontScale: number, fontSize: number) {
  const [width, setWidth] = useState(0);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const next = Math.floor(event.nativeEvent.layout.width);
    setWidth((previous) => (previous === next ? previous : next));
  }, []);
  // Bold "100%" is up to 2.93em wide, depending on the device's font: any
  // narrower quarter lets it stick out of its chip (360dp at 1.3x, 430dp at 1.5x).
  const grid = width > 0 && (width - 3 * RATIO_CHIP_GAP) / 4 < fontSize * Math.max(fontScale, 1) * 2.95;
  return { grid, onLayout };
}

/** A chip's slot in the two-by-two grid (two per row, gaps included). */
export const RATIO_CHIP_GRID_SLOT: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: '40%' };
