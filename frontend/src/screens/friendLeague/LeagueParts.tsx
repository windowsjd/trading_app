import React from 'react';
import { Text, useWindowDimensions, View } from '../../theme/native';
import { useSafeAreaInsets } from '../../theme/safeArea';
import { brandAccent, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import ActionPressable from '../../components/common/ActionPressable';
import CTAButton from '../../components/common/CTAButton';
import ProfileAvatar from '../../components/common/ProfileAvatar';
import ErrorNotice from '../../components/states/ErrorNotice';
import WhaleLoader from '../../components/states/WhaleLoader';
import type { LeagueStanding } from '../../features/friendLeague/dto';
import { rateDirection, standingNotes, standingSpoken } from '../../features/friendLeague/rules';
import { LEAGUE_COLORS } from './leagueColors';
import LeagueIcon from './LeagueIcon';

export const PAGE = 20;
/** Titles and rates keep their line up to here; long text wraps instead. */
export const TITLE_FONT_CAP = 1.4;
/** A chat input beside its buttons: its one-line hint still fits a 320-wide screen. */
export const INPUT_FONT_CAP = 1.5;

export function SectionTitle({ children, quiet = false, top = 26 }: { children: string; quiet?: boolean; top?: number }) {
  return (
    <Text accessibilityRole="header" style={{ marginTop: top, marginBottom: quiet ? 4 : 10, fontSize: quiet ? 14 : 15,
      lineHeight: quiet ? 20 : 22, fontWeight: '700', color: quiet ? semantic.secondary : semantic.text }}>{children}</Text>
  );
}

/** A two-line question or answer at the top of a screen (28/38, extra bold). */
export function Headline({ lines, testID }: { lines: readonly string[]; testID?: string }) {
  return (
    <View testID={testID} accessible accessibilityRole="header" accessibilityLabel={lines.join(' ')}>
      {lines.map((line, index) => (
        <Text key={index} maxFontSizeMultiplier={TITLE_FONT_CAP} style={{ fontSize: 28, lineHeight: 38, fontWeight: '800', letterSpacing: -0.5 }}>{line}</Text>
      ))}
    </View>
  );
}

/** The selected mark of a choice: a filled blue circle, else an empty ring. */
export function CheckMark({ on, size = 24 }: { on: boolean; size?: number }) {
  const { mode, colors } = useAppearance();
  const { ink } = brandAccent[mode];
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, flexShrink: 0, alignItems: 'center', justifyContent: 'center',
      borderColor: on ? ink : colors.muted, backgroundColor: on ? ink : 'transparent' }}>
      {on ? <LeagueIcon name="check" size={size * 0.66} strokeWidth={3} color={mode === 'dark' ? '#0b1730' : '#ffffff'} /> : null}
    </View>
  );
}

export function Pill({ label, tone }: { label: string; tone: 'dark' | 'brand' }) {
  const { mode } = useAppearance();
  const brand = tone === 'brand';
  return (
    <View style={{ borderRadius: 99, paddingHorizontal: 7, paddingVertical: 2, flexShrink: 0,
      backgroundColor: brand ? brandAccent[mode].wash : semantic.inverse }}>
      <Text maxFontSizeMultiplier={1.4} style={{ fontSize: 11, lineHeight: 14, fontWeight: '700', color: brand ? brandAccent[mode].ink : semantic.onInverse }}>{label}</Text>
    </View>
  );
}

/**
 * One member's place: rank, picture, name with its quiet notes, and the return.
 * When large text leaves the name no room, the return takes the next line.
 */
export function StandingRow({ row, rate, height, rankWidth, bleed, left = 0, right = 0, finished = false, testID, onLayout }: {
  row: LeagueStanding; rate: string | undefined; height: number; rankWidth: number; finished?: boolean;
  /** How far my row's wash reaches past the content on each side. */
  bleed: number; left?: number; right?: number; testID?: string; onLayout?: React.ComponentProps<typeof View>['onLayout'];
}) {
  const { mode, financialColors, colors } = useAppearance();
  const { fontScale } = useWindowDimensions();
  const direction = rateDirection(row.returnRate);
  const notes = standingNotes(row, finished);
  return (
    <View testID={testID} onLayout={onLayout} accessible accessibilityLabel={standingSpoken(row, rate, finished)}
      style={{ minHeight: height, marginHorizontal: -bleed, paddingLeft: bleed + left, paddingRight: bleed + right, paddingVertical: 6, flexDirection: 'row',
        flexWrap: 'wrap', alignItems: 'center', columnGap: 12, backgroundColor: row.isMe ? brandAccent[mode].wash : undefined }}>
      <Text maxFontSizeMultiplier={TITLE_FONT_CAP} style={{ minWidth: rankWidth, textAlign: 'center', fontSize: 17, lineHeight: 24, fontWeight: '800',
        fontVariant: ['tabular-nums'], color: row.rank === null ? semantic.muted : semantic.text }}>{row.rank ?? '-'}</Text>
      <ProfileAvatar profileImageUrl={row.profileImageUrl} size={36} />
      <View style={{ flex: 1, minWidth: Math.round(44 * Math.max(1, fontScale)), flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6 }}>
        <Text numberOfLines={1} style={{ fontSize: 15, lineHeight: 22, fontWeight: '700', flexShrink: 1 }}>{row.nickname}</Text>
        {row.isMe ? <Pill label="나" tone="dark" /> : null}
        {notes.map((note) => <Text key={note} style={{ fontSize: 12, lineHeight: 17, fontWeight: '500', color: semantic.secondary }}>{note}</Text>)}
      </View>
      {rate ? (
        <Text maxFontSizeMultiplier={TITLE_FONT_CAP} style={{ flexShrink: 0, marginLeft: 'auto', fontSize: 16, lineHeight: 22, fontWeight: '700', fontVariant: ['tabular-nums'],
          color: direction === 'rise' ? financialColors.rise : direction === 'fall' ? financialColors.fall : colors.text }}>{rate}</Text>
      ) : null}
    </View>
  );
}

/** A quiet text action with its chevron (지난 리그 결과 보기). */
export function TextLink({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) {
  const { colors } = useAppearance();
  return (
    <ActionPressable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={{ minHeight: 44, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2 }}>
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '700', color: semantic.secondary }}>{label}</Text>
      <LeagueIcon name="next" size={16} strokeWidth={2.2} color={colors.secondary} />
    </ActionPressable>
  );
}

/**
 * One person of a list: picture, name (with its pills), a quiet line under it
 * and an action. Without room beside the name at the reader's text size the
 * action takes a line of its own.
 */
export function PersonRow({ name, profileImageUrl, note, pills, size = 40, minHeight = 64, testID, children }: {
  name: string; profileImageUrl: string | null; note?: string; pills?: React.ReactNode; size?: number; minHeight?: number; testID?: string; children?: React.ReactNode;
}) {
  return (
    <View testID={testID} style={{ minHeight, paddingVertical: 6, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', alignContent: 'center', columnGap: 12, rowGap: 4 }}>
      <ProfileAvatar size={size} profileImageUrl={profileImageUrl} />
      <View style={{ flex: 1, minWidth: 120 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 5 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 16, lineHeight: 23, fontWeight: '700' }}>{name}</Text>
          {pills}
        </View>
        {note ? <Text style={{ fontSize: 13, lineHeight: 19, color: semantic.secondary }}>{note}</Text> : null}
      </View>
      {children ? <View style={{ marginLeft: 'auto' }}>{children}</View> : null}
    </View>
  );
}

/** A row's own small action (초대, 다시 받기, 차단 해제); `done` says it instead of offering it. */
export function SmallButton({ label, spoken = label, done = false, busy = false, disabled = false, onPress, testID }: {
  label: string; /** With whom or what, for a screen reader. */ spoken?: string; done?: boolean; busy?: boolean; disabled?: boolean; onPress: () => void; testID: string;
}) {
  const { mode } = useAppearance();
  const off = done || busy || disabled;
  return (
    <ActionPressable testID={testID} feedback="button" accessibilityRole="button" accessibilityLabel={spoken} accessibilityState={{ disabled: off, busy }} disabled={off} onPress={onPress}
      style={{ minWidth: 84, minHeight: 44, borderRadius: 22, flexShrink: 0, paddingHorizontal: 16, paddingVertical: 6, alignItems: 'center', justifyContent: 'center',
        borderWidth: 1, borderColor: done ? 'transparent' : LEAGUE_COLORS[mode].ahead, backgroundColor: done ? LEAGUE_COLORS[mode].band : semantic.surface, opacity: disabled && !done ? 0.45 : 1 }}>
      {busy ? <WhaleLoader size={20} accessibilityLabel={`${spoken} 처리 중`} />
        : <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '700', color: done ? semantic.secondary : semantic.text }}>{label}</Text>}
    </ActionPressable>
  );
}

/** One part of a sheet that could not be read, with its own 다시 시도; the rest of the sheet stays usable. */
export function RetryNotice({ error, busy, onRetry, testID }: { error: unknown; busy: boolean; onRetry: () => void; testID: string }) {
  return (
    <View style={{ minHeight: 44, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 }}>
      <View style={{ flex: 1, minWidth: 160 }}><ErrorNotice testID={testID} error={error} style={{ fontSize: 13, lineHeight: 19, color: semantic.warning }} /></View>
      <SmallButton testID={`${testID}-retry`} label="다시 시도" busy={busy} onPress={onRetry} />
    </View>
  );
}

/** The one action of a screen, above the system's bottom bar; what it depends on is said over it. */
export function Footer({ children }: { children: React.ReactNode }) {
  const { bottom } = useSafeAreaInsets();
  return <View style={{ paddingHorizontal: PAGE, paddingTop: 12, paddingBottom: Math.max(bottom, 12) + 8, gap: 10 }}>{children}</View>;
}

/** The league's primary button: 54 high with 12 corners, as in its design. */
export function LeagueButton({ quiet = false, style, ...props }: React.ComponentProps<typeof CTAButton> & { quiet?: boolean }) {
  return <CTAButton {...props} large variant={quiet ? 'secondary' : 'primary'} style={{ borderRadius: 12, ...style }} />;
}
