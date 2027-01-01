import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import Svg, { Defs, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { Animated, Easing, Image, Platform, ScrollView, StatusBar, StyleSheet, Text, View, useWindowDimensions, type StyleProp, type TextStyle, type ViewStyle } from '../../theme/native';
import { SafeAreaView } from '../../theme/safeArea';
import { useAppearance } from '../../theme/appearance';
import { useReducedMotion } from '../../theme/useReducedMotion';
import ActionPressable from '../../components/common/ActionPressable';
import CTAButton from '../../components/common/CTAButton';
import ErrorNotice from '../../components/states/ErrorNotice';
import { entryRefusalText } from '../../features/generalSeason/rules';
import TierEmblem, { tierEmblemVisibleBox } from '../home/TierEmblem';
import { TIER_BACKGROUNDS } from '../home/tierBackgrounds';
import type { HomeTier } from '../home/tierPresentation';
import spotlightImage from '../../assets/season-entry/season-spotlight.png';
import whaleImage from '../../assets/season-entry/season-whale.png';
import { fitTitle } from './entryText';

/**
 * What the season entry screens share (2026-12-28). The dark ones — opening,
 * start, intro, done — are one stage that looks the same in either appearance,
 * so its colors are literal; the choice between them follows the app's tokens.
 */
export const STAGE = {
  background: '#050d24', text: '#ffffff', sub: '#c9dbff', cardSub: '#dbe8ff', card: '#0a3fae', warning: '#ffe08a',
} as const;
export const ENTRY_ACTION = '#326FE5';
/** Titles, cards and buttons keep a phone's measure on a wide window. */
export const COLUMN = 560;
/** Never drives a layout property, so every motion here can leave the JS thread. */
export const NATIVE_DRIVER = Platform.OS !== 'web';

/** Artwork says nothing a reader needs, and takes no touch. */
export const DECORATIVE = {
  accessible: false, accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants', 'aria-hidden': true, pointerEvents: 'none',
} as const;

/** The arrow or the ✕ in place of the native header, 44 wide and high. */
export function EntryHeader({ kind, tone, disabled = false, onPress }: {
  kind: 'close' | 'back';
  tone: 'stage' | 'screen';
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors } = useAppearance();
  const close = kind === 'close';
  return (
    <View style={[styles.header, close && styles.headerEnd]}>
      <ActionPressable testID={close ? 'season-entry-exit' : 'season-entry-back'} accessibilityRole="button" accessibilityLabel={close ? '닫기' : '뒤로'}
        accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.headerButton, disabled && styles.headerDisabled]}>
        <Svg width={24} height={24} viewBox="0 0 24 24" accessible={false}>
          <Path d={close ? 'M6 6l12 12M18 6L6 18' : 'M20 12H4M10 6l-6 6 6 6'} stroke={tone === 'stage' ? STAGE.text : colors.text}
            strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </Svg>
      </ActionPressable>
    </View>
  );
}

/** A dark screen: its light behind, what it says in the middle (scrolling only when it must) and its buttons always below. */
export function DarkStage({ testID, header, backdrop = <Spotlight />, contentStyle, footerInset = 28, footer, children }: {
  testID: string;
  header?: React.ReactNode;
  backdrop?: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  /** The least space under the buttons; a taller system bar replaces it. */
  footerInset?: number;
  footer?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <View testID={testID} style={styles.stage}>
      <StatusBar barStyle="light-content" />
      <View {...DECORATIVE} style={StyleSheet.absoluteFill}>{backdrop}</View>
      <SafeAreaView edges={{ top: 'additive', left: 'additive', right: 'additive', bottom: 'maximum' }} style={[styles.fill, { paddingBottom: footerInset }]}>
        {header}
        <ScrollView style={styles.fill} contentContainerStyle={[styles.content, contentStyle]} bounces={false} showsVerticalScrollIndicator={false}>
          {children}
        </ScrollView>
        <View style={styles.footer}>{footer}</View>
      </SafeAreaView>
    </View>
  );
}

/** A big title that shrinks to its lines instead of breaking them. */
export function StageTitle({ text, max, min, lineHeight, tracking, inset = 24, style, testID }: {
  text: string;
  max: number;
  min?: number;
  /** As a share of the font size. */
  lineHeight: number;
  tracking?: number;
  inset?: number;
  style?: StyleProp<TextStyle>;
  testID?: string;
}) {
  const { width, fontScale } = useWindowDimensions();
  const fitted = fitTitle(text, { width: Math.min(width, COLUMN) - 2 * inset, fontScale, max, min, tracking });
  return (
    <Text testID={testID} accessibilityRole="header" accessibilityLiveRegion="polite"
      style={[styles.title, fitted, { lineHeight: Math.ceil(fitted.fontSize * lineHeight) }, style]}>{text}</Text>
  );
}

/** The filled button at the bottom of every step. */
export function EntryButton({ testID = 'season-entry-next', label, loading = false, onPress }: {
  testID?: string; label: string; loading?: boolean; onPress: () => void;
}) {
  return <CTAButton testID={testID} label={label} large state={loading ? 'loading' : 'enabled'} onPress={onPress} style={{ backgroundColor: ENTRY_ACTION }} />;
}

/** What an entry request came to, over the step's button: nothing but success ever looks like one. */
export type EntryAnswer = { kind: 'uncertain' | 'refused'; failure: unknown } | null;
export function EntryActions({ answer, warningStyle, onRecheck, children }: {
  answer: EntryAnswer;
  warningStyle: StyleProp<TextStyle>;
  /** The SAME choice again: the server returns the entry it may already have made. */
  onRecheck: () => void;
  children: React.ReactNode;
}) {
  if (answer?.kind === 'uncertain') {
    return (
      <>
        <ErrorNotice testID="season-entry-uncertain" error={answer.failure} style={warningStyle}
          message="결과를 확인하지 못했어요. 이미 처리됐다면 두 번 처리되지 않으니 다시 확인해주세요." />
        <EntryButton testID="season-entry-recheck" label="결과 확인" onPress={onRecheck} />
      </>
    );
  }
  return (
    <>
      {answer ? <ErrorNotice testID="season-entry-refused" error={answer.failure} message={entryRefusalText(answer.failure)} style={warningStyle} /> : null}
      {children}
    </>
  );
}

/** A second tap of the press that brought this up lands where its own button now is; it is not an answer to what is only now shown. */
const ARRIVAL_MS = 400;
export function useArrivalGuard(shown = true) {
  const since = useRef(0);
  useEffect(() => { if (shown) since.current = performance.now(); }, [shown]);
  return useCallback(() => performance.now() - since.current >= ARRIVAL_MS, []);
}

/** 0→1 once, `delay` after what it moves appears; already 1 with Reduced Motion. */
export function useAppear(duration: number, curve: readonly [number, number, number, number], delay = 0) {
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const [x1, y1, x2, y2] = curve;
  useEffect(() => {
    if (reduced) { progress.setValue(1); return undefined; }
    const run = Animated.timing(progress, { toValue: 1, delay, duration, easing: Easing.bezier(x1, y1, x2, y2), useNativeDriver: NATIVE_DRIVER, isInteraction: false });
    run.start();
    return () => run.stop();
  }, [delay, duration, progress, reduced, x1, y1, x2, y2]);
  return progress;
}

/** The light from above, swaying between −3° and 3° in 7 seconds. */
function Spotlight() {
  const reduced = useReducedMotion();
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) { turn.setValue(0); return undefined; }
    const to = (toValue: number, duration: number, easing: (value: number) => number) =>
      Animated.timing(turn, { toValue, duration, easing, useNativeDriver: NATIVE_DRIVER, isInteraction: false });
    // From upright to one side, across to the other and back upright: no jump where the loop closes.
    const sway = Animated.loop(Animated.sequence([
      to(1, 3500, Easing.out(Easing.sin)), to(-1, 7000, Easing.inOut(Easing.sin)), to(0, 3500, Easing.in(Easing.sin)),
    ]));
    sway.start();
    return () => sway.stop();
  }, [reduced, turn]);
  return (
    <Animated.View testID="season-entry-light" style={[styles.light, {
      transform: [{ rotate: turn.interpolate({ inputRange: [-1, 1], outputRange: ['-3deg', '3deg'] }) }],
    }]}>
      <Image source={spotlightImage} resizeMode="stretch" accessible={false} style={styles.lightImage} />
    </Animated.View>
  );
}

/** The same light as one of the intro's three beams, which the intro turns itself. */
export function BeamImage() {
  return <Image source={spotlightImage} resizeMode="stretch" accessible={false} style={styles.beam} />;
}

/**
 * The room left for a picture, drawn at its own size and scaled down to fit:
 * on a short phone or at large text the art gives way first, then the screen
 * scrolls. `capped` art takes no more than its own height, so what follows it
 * stays close.
 */
export function Art({ width, height, capped = false, children }: { width: number; height: number; capped?: boolean; children: React.ReactNode }) {
  const window = useWindowDimensions();
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);
  const scale = Math.min(1, (room?.width ?? window.width) / width, room ? room.height / height : 1);
  return (
    <View {...DECORATIVE} testID="season-entry-art" style={[styles.art, capped && { flexGrow: CAPPED_GROWTH, maxHeight: height }]}
      onLayout={({ nativeEvent: { layout } }) => setRoom((last) => (last?.width === layout.width && last.height === layout.height
        ? last : { width: layout.width, height: layout.height }))}>
      <View style={styles.artCenter}>
        <View style={{ width, height, flexShrink: 0, transform: [{ scale }] }}>{children}</View>
      </View>
    </View>
  );
}
// Beside spacers that grow by 1, capped art takes all the room up to its own height.
const CAPPED_GROWTH = 1000;

/** A soft round light, fading to nothing at its edge. */
export function Glow({ left, top, width, height, color, opacity }: {
  left: number; top: number; width: number; height: number; color: string; opacity: number;
}) {
  const id = `season-glow-${useId().replace(/[^\w-]/gu, '')}`;
  return (
    <View style={{ position: 'absolute', left, top, width, height }}>
      <Svg width={width} height={height} viewBox="0 0 100 100" preserveAspectRatio="none" accessible={false}>
        <Defs>
          <RadialGradient id={id} cx="0.5" cy="0.5" r="0.5" fx="0.5" fy="0.5">
            <Stop offset="0" stopColor={color} stopOpacity={opacity} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

export function WhaleImage({ width, height }: { width: number; height: number }) {
  return <Image testID="season-entry-whale" source={whaleImage} resizeMode="contain" accessible={false} style={{ width, height }} />;
}

/** The season's whale, rising 24 into its light. */
export function WhaleArt({ capped }: { capped?: boolean }) {
  const appear = useAppear(900, [0.2, 0.8, 0.3, 1]);
  return (
    <Art width={272} height={230} capped={capped}>
      <Glow left={-24} top={166} width={320} height={84} color="#60a0ff" opacity={0.42} />
      <Animated.View style={{ opacity: appear, transform: [{ translateY: appear.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }] }}>
        <WhaleImage width={272} height={230} />
      </Animated.View>
    </Art>
  );
}

/** A tier emblem whole inside `width` × `height`. */
export function FittedEmblem({ tier, width, height }: { tier: HomeTier; width: number; height: number }) {
  const box = tierEmblemVisibleBox(tier, 160);
  const size = 160 * Math.min(width / (box.right - box.left), height / (box.bottom - box.top));
  return (
    <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
      <TierEmblem tier={tier} size={size} testID={`season-entry-emblem-${tier}`} imageTestID="season-entry-emblem-image" />
    </View>
  );
}

/** Last season's emblem, settling down from above. */
export function EmblemArt({ tier }: { tier: HomeTier }) {
  const appear = useAppear(850, [0.3, 0.9, 0.4, 1]);
  return (
    <Art width={290} height={238} capped>
      <Animated.View style={{ opacity: appear, transform: [
        { translateY: appear.interpolate({ inputRange: [0, 1], outputRange: [-70, 0] }) },
        { scale: appear.interpolate({ inputRange: [0, 1], outputRange: [1.2, 1] }) },
      ] }}>
        <FittedEmblem tier={tier} width={290} height={238} />
      </Animated.View>
    </Art>
  );
}

/** The blue crystal surface of a card: laid under its content, a little larger than it. */
export function DiamondSurface() {
  return <Image source={TIER_BACKGROUNDS.diamond.dark.source} resizeMode="stretch" accessible={false} style={styles.diamond} />;
}

export function DiamondCard({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={styles.cardShadow}>
      <View style={styles.card}>
        <DiamondSurface />
        <View style={style}>{children}</View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: STAGE.background, overflow: 'hidden' },
  fill: { flex: 1 },
  header: { height: 56, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center' },
  headerEnd: { justifyContent: 'flex-end' },
  headerButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  headerDisabled: { opacity: 0.4 },
  content: { flexGrow: 1, width: '100%', maxWidth: COLUMN, alignSelf: 'center' },
  footer: { width: '100%', maxWidth: COLUMN, alignSelf: 'center', paddingHorizontal: 16, gap: 8 },
  title: { textAlign: 'center', fontWeight: '900', color: STAGE.text },
  // Turns about the middle of the screen, so the top edge hardly moves.
  light: { position: 'absolute', top: -6, left: '50%', width: 520, height: 640, marginLeft: -260, transformOrigin: ['50%', 464, 0] },
  lightImage: { width: 520, height: 640 },
  beam: { width: 400, height: 800 },
  art: { flexGrow: 1, minHeight: 96, alignSelf: 'stretch' },
  artCenter: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  diamond: { position: 'absolute', left: '-6%', top: '-8%', width: '112%', height: '116%' },
  cardShadow: { borderRadius: 24, boxShadow: '0px 16px 40px rgba(0, 0, 0, 0.4)' },
  card: { borderRadius: 24, overflow: 'hidden', backgroundColor: STAGE.card },
});
