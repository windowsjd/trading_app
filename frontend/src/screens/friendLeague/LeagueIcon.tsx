import React from 'react';
import Svg, { Path } from 'react-native-svg';
import { View } from '../../theme/native';

// Hand-drawn 24×24 paths, as CommunityIcon (no icon font or library).
const PATHS = {
  back: 'M15 5l-7 7 7 7',
  down: 'M6 9l6 6 6-6',
  next: 'M9 6l6 6-6 6',
  close: 'M6 6l12 12 M18 6L6 18',
  check: 'M6 12.5l4 4 8-9',
  plus: 'M12 5v14 M5 12h14',
  chat: 'M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M8 9h8 M8 12.5h5',
  send: 'M12 19V5 M6 11l6-6 6 6',
  muted: 'M6 9a6 6 0 0 1 9.5-4.9 M18 10v3l2 3H8 M10 20h4 M4 4l16 16',
  top: 'M6 12l6-6 6 6 M6 19l6-6 6 6',
  bottom: 'M6 5l6 6 6-6 M6 12l6 6 6-6',
  share: 'M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M4 15.5V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3.5',
  code: 'M4 6h16v12H4z M8 10v4 M12 10v4 M16 10v4',
  // Three dots: drawn with a wide round stroke.
  more: 'M12 5h.01 M12 12h.01 M12 19h.01',
  members: 'M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20 M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z M20 20v-1.5a3.5 3.5 0 0 0-2.6-3.4 M15.5 4.2a3.5 3.5 0 0 1 0 6.6',
  photo: 'M4 5h16v14H4z M4 16l5-5 4 4 2.5-2.5L20 17 M15.5 9h.01',
  flag: 'M5 21V4 M5 5h13l-3 4 3 4H5',
  account: 'M4 7a2 2 0 0 1 2-2h12v4 M4 7v10a2 2 0 0 0 2 2h14V9H6a2 2 0 0 1-2-2Z M16 14h.01',
  leave: 'M10 4H5v16h5 M14 8l4 4-4 4 M18 12H9',
  block: 'M5.6 5.6l12.8 12.8 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  crown: 'M4 8l4 4 4-7 4 7 4-4-2 11H6L4 8Z',
  copy: 'M9 9h10v11H9z M5 15V4h10',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5',
} as const;
export type LeagueIconName = keyof typeof PATHS;

/** A decorative icon: screen readers get the label of the control around it. */
export default function LeagueIcon({ name, size = 20, color, strokeWidth = 2 }: {
  name: LeagueIconName; size?: number; color: string; strokeWidth?: number;
}) {
  return (
    <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden pointerEvents="none">
      <Svg width={size} height={size} viewBox="0 0 24 24" stroke={color} strokeWidth={strokeWidth}
        strokeLinecap="round" strokeLinejoin="round" fill="none" focusable={false}>
        <Path d={PATHS[name]} />
      </Svg>
    </View>
  );
}
