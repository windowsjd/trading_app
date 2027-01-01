import React, { useEffect, useRef, useState } from 'react';
import Svg, { Circle, Defs, Path, RadialGradient, Stop } from 'react-native-svg';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Animated, Easing, Image, Text, useWindowDimensions, View, type LayoutChangeEvent } from '../../theme/native';
import { useSafeAreaInsets } from '../../theme/safeArea';
import { useReducedMotion } from '../../theme/useReducedMotion';
import type { FriendLeagueStackParamList } from '../../app/navigation/types';
import winnerCrown from '../../assets/friend-league/winner-crown.png';
import waveArt from '../../assets/share-card/wave.png';
import ActionPressable from '../../components/common/ActionPressable';
import CTAButton from '../../components/common/CTAButton';
import ErrorState from '../../components/states/ErrorState';
import WhaleLoader from '../../components/states/WhaleLoader';
import type { LeagueResultDto } from '../../features/friendLeague/dto';
import { cheerDraft, hasWinnerScreen, winnersOf } from '../../features/friendLeague/result';
import { standingRates } from '../../features/friendLeague/rules';
import { useLeagueViewer } from '../../features/friendLeague/useFriendLeague';
import { useLeagueResult, useMarkResultSeen } from '../../features/friendLeague/useLeagueResult';
import { useAppActive } from '../../hooks/useAppActive';
import { Art, DarkStage, DECORATIVE, NATIVE_DRIVER, STAGE, useAppear } from '../season/entryStage';
import { fitTitle } from '../season/entryText';
import LeagueFrame from './LeagueFrame';
import LeagueIcon from './LeagueIcon';
import { LeagueButton, TITLE_FONT_CAP } from './LeagueParts';
import WinnerFireworks from './WinnerFireworks';

/** The design's screen; what is behind the words keeps its proportions to this width. */
const DESIGN_WIDTH = 390;
const CROWN = { width: 154, height: 121 } as const;
/** Between the two ornaments. */
const NAME = { width: 300, max: 84, min: 34, line: 100 / 84 } as const;
/** From the foot of the page's buttons up: the wave's lower edge, its height, and its crest in the middle. */
const WAVE = { gap: 10, height: 130, crest: 74 } as const;
const COLORS = { rate: '#9fe3ff', ornament: '#8fbcff', tip: '#dbe8ff', outline: '#5f7bb0', halo: '#0b2258' } as const;

type Props = NativeStackScreenProps<FriendLeagueStackParamList, 'LeagueWinner'>;

/**
 * 19 우승자 화면: once per round and member, when 친구 리그 is opened after a
 * round ended or its notice is pressed. Opened again, or with nobody to
 * celebrate (one ranked member or none), it is my result (20) instead.
 */
export default function LeagueWinnerScreen({ route, navigation }: Props) {
  const { leagueId, roundId } = route.params;
  const { userId, failed, error, retry } = useLeagueViewer();
  const result = useLeagueResult(userId, { leagueId, roundId });
  const { data } = result;
  // The first answer decides: showing it is what makes the round seen.
  const [celebrates, setCelebrates] = useState<boolean | null>(null);
  if (data && celebrates === null) setCelebrates(!data.resultSeen && hasWinnerScreen(data.round.rankedCount));
  // `popTo`: takes this screen's place, or goes back to the same result or room when it is already open below.
  useEffect(() => { if (celebrates === false) navigation.popTo('LeagueResult', { leagueId, roundId }); }, [celebrates, leagueId, navigation, roundId]);
  useMarkResultSeen(userId, celebrates ? data : undefined);

  if (data && celebrates) {
    const draft = cheerDraft(data.standings);
    return (
      <Winner data={data} onClose={() => navigation.goBack()} onResult={() => navigation.popTo('LeagueResult', { leagueId, roundId })}
        onChat={data.league.isMember ? () => navigation.popTo('LeagueChat', { leagueId, draft: draft ?? undefined }) : undefined} cheers={draft !== null} />
    );
  }
  if (!data && (failed || result.isError)) {
    return (
      <LeagueFrame testID="league-winner" title="리그 결과" close>
        <ErrorState title="리그 결과를 불러오지 못했어요." error={error ?? result.error} onRetry={() => { retry(); void result.refetch(); }} />
      </LeagueFrame>
    );
  }
  return (
    <DarkStage testID="league-winner-loading" backdrop={null} header={<CloseButton onPress={() => navigation.goBack()} />} contentStyle={{ alignItems: 'center', justifyContent: 'center' }}>
      <WhaleLoader tone="onAction" accessibilityLabel="리그 결과를 불러오는 중" />
    </DarkStage>
  );
}

function CloseButton({ onPress }: { onPress: () => void }) {
  return (
    <ActionPressable testID="league-winner-close" accessibilityRole="button" accessibilityLabel="닫기" onPress={onPress}
      style={{ position: 'absolute', zIndex: 1, right: 10, top: 6, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
      <LeagueIcon name="close" size={24} strokeWidth={2.2} color={STAGE.text} />
    </ActionPressable>
  );
}

/** What the backdrop needs to know of the page over it, in window coordinates. */
type Places = { title?: number; block?: number; sentence?: number; room?: number; footer?: number };

function Winner({ data, cheers, onClose, onResult, onChat }: {
  data: LeagueResultDto;
  /** Somebody else won: the chat opens with words for them. */
  cheers: boolean;
  onClose: () => void; onResult: () => void;
  /** Absent: no longer a member. */
  onChat?: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const focused = useIsFocused(), appActive = useAppActive();
  const running = focused && appActive && !reduced;
  const [places, setPlaces] = useState<Places>({});
  const place = (name: keyof Places, read: (layout: LayoutChangeEvent['nativeEvent']['layout']) => number) => ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    const value = read(layout);
    setPlaces((known) => (known[name] === value ? known : { ...known, [name]: value }));
  };
  const arrival = useAppear(600, [0.2, 1.3, 0.4, 1], 600);

  const winners = winnersOf(data.standings), names = winners.map((row) => row.nickname);
  const rate = standingRates(data.standings).get(winners[0]?.entryId) ?? '';
  const nameWidth = Math.min(NAME.width, width - 16);
  const across = width / DESIGN_WIDTH;
  const footerTop = height - Math.max(FOOTER_INSET, insets.bottom) - (places.footer ?? 0);
  // On a short phone the words come down to the water: the wave goes under the buttons instead.
  const sunk = Math.max(0, WAVE.crest * across + 8 - (places.room ?? 0));
  const stage = places.title !== undefined && places.block !== undefined && places.sentence !== undefined && places.footer !== undefined
    ? { width, top: insets.top + places.title, bottom: insets.top + places.title + places.block + places.sentence, sea: footerTop - 66 * across } : null;
  return (
    <DarkStage testID="league-winner" footerInset={FOOTER_INSET}
      backdrop={(
        <>
          <Halo size={510 * across} left={-60 * across} top={insets.top + 60} />
          {places.footer !== undefined && places.room !== undefined ? (
            <Image testID="winner-wave" source={waveArt} accessible={false} resizeMode="stretch" style={{ position: 'absolute', left: -40 * across, width: 470 * across,
              top: footerTop + sunk - WAVE.gap - WAVE.height * across, height: WAVE.height * across, opacity: 0.9 }} />
          ) : null}
          {stage ? <WinnerFireworks stage={stage} running={running} still={reduced} /> : null}
        </>
      )}
      header={(
        <View onLayout={place('title', (layout) => layout.height)} style={{ paddingTop: height >= ROOMY ? 36 : 14, paddingHorizontal: 56, minHeight: 56 }}>
          <Text testID="winner-title" accessibilityRole="header" maxFontSizeMultiplier={TITLE_FONT_CAP}
            style={{ fontSize: 17, lineHeight: 25, fontWeight: '700', textAlign: 'center', color: STAGE.text }}>{data.league.name} 우승</Text>
          <CloseButton onPress={onClose} />
        </View>
      )}
      footer={(
        <View onLayout={place('footer', (layout) => layout.height)} style={{ paddingHorizontal: 8, gap: 10 }}>
          <LeagueButton testID="winner-result" label="내 결과와 전체 순위 보기" onPress={onResult} />
          {onChat ? (
            <CTAButton testID="winner-chat" label={cheers ? '채팅방에서 축하하기' : '채팅방 가기'} large variant="neutral" onPress={onChat}
              style={{ borderRadius: 12, borderWidth: 1, borderColor: COLORS.outline, backgroundColor: STAGE.background }} />
          ) : null}
        </View>
      )}>
      <View style={{ flexGrow: 0.4, minHeight: 4 }} />
      <Art width={CROWN.width} height={CROWN.height} capped><Crown floating={running} /></Art>
      <Animated.View onLayout={place('block', (layout) => layout.y)} style={{ marginTop: 14, alignItems: 'center', opacity: arrival.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: 'clamp' }),
        transform: [{ translateY: arrival.interpolate({ inputRange: [0, 1], outputRange: [30, 0] }) }, { scale: arrival.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }] }}>
        <Ornament />
        <View accessible accessibilityLabel={`${winnersSpoken(names)}, 수익률 ${rate}`} style={{ alignItems: 'center' }}>
          <WinnerNames names={names} width={nameWidth} />
          <Ornament flipped />
          <Text testID="winner-rate" maxFontSizeMultiplier={TITLE_FONT_CAP} style={{ marginTop: 14, fontSize: 34, lineHeight: 42, fontWeight: '800', fontVariant: ['tabular-nums'], color: COLORS.rate }}>{rate}</Text>
        </View>
        <Text testID="winner-sentence" onLayout={place('sentence', (layout) => layout.y)} maxFontSizeMultiplier={1.6}
          style={{ marginTop: 6, paddingHorizontal: 24, fontSize: 16, lineHeight: 25, fontWeight: '500', textAlign: 'center', color: STAGE.text }}>{data.round.winnerText}</Text>
      </Animated.View>
      <View onLayout={place('room', (layout) => layout.height)} style={{ flexGrow: 0.6, minHeight: 16 }} />
    </DarkStage>
  );
}
const FOOTER_INSET = 20;
/** Shorter screens keep the league's name beside the ✕. */
const ROOMY = 760;

const winnersSpoken = (names: readonly string[]) => (names.length > 2 ? `${names[0]} 외 ${names.length - 1}명` : names.join(', '));

/** The winner as large as one line allows; two one under the other; more as "민수 외 2명". */
function WinnerNames({ names, width }: { names: readonly string[]; width: number }) {
  const lines = names.length > 2 ? names.slice(0, 1) : names;
  // A plain space at the start of a text of its own may be dropped.
  const more = names.length > 2 ? `\u00a0외 ${names.length - 1}명` : '';
  const max = names.length === 2 ? 56 : NAME.max;
  const fontSize = Math.min(...lines.map((name) => fitTitle(name + more, { width: width * 0.97, fontScale: 1, max, min: NAME.min, tracking: 0 }).fontSize));
  const style = { fontSize, lineHeight: Math.ceil(fontSize * NAME.line), fontWeight: '800', color: STAGE.text, textAlign: 'center', includeFontPadding: false,
    textShadowColor: COLORS.halo, textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 18 } as const;
  return (
    <View testID="winner-names" style={{ marginTop: 4, marginBottom: 2, width, alignItems: 'center' }}>
      {lines.map((name, index) => (
        <View key={index} style={{ maxWidth: '100%', flexDirection: 'row' }}>
          {/* A name too long even at its smallest is cut, never how many share the win. */}
          <Text allowFontScaling={false} numberOfLines={1} style={[style, { flexShrink: 1 }]}>{name}</Text>
          {more ? <Text allowFontScaling={false} numberOfLines={1} style={[style, { flexShrink: 0 }]}>{more}</Text> : null}
        </View>
      ))}
    </View>
  );
}

/** Falls from 150 above, bounces a little, then floats 8 up and down, 3.6 seconds each way. */
function Crown({ floating }: { floating: boolean }) {
  const drop = useAppear(800, [0.3, 1.5, 0.5, 1], 150);
  const float = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!floating) return undefined;
    const to = (toValue: number) => Animated.timing(float, { toValue, duration: 3600, easing: Easing.inOut(Easing.ease), useNativeDriver: NATIVE_DRIVER, isInteraction: false });
    const sway = Animated.loop(Animated.sequence([to(1), to(0)]));
    const timer = setTimeout(() => sway.start(), 1000);
    return () => { clearTimeout(timer); sway.stop(); };
  }, [float, floating]);
  return (
    <Animated.View testID="winner-crown" style={{ opacity: drop.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: 'clamp' }), transform: [
      { translateY: drop.interpolate({ inputRange: [0, 1], outputRange: [-150, 0] }) },
      { translateY: float.interpolate({ inputRange: [0, 1], outputRange: [0, -8] }) },
    ] }}>
      <Image source={winnerCrown} accessible={false} resizeMode="contain" style={CROWN} />
    </Animated.View>
  );
}

/** The line with its diamonds over the name, and the same one turned over under it. */
function Ornament({ flipped = false }: { flipped?: boolean }) {
  return (
    <View {...DECORATIVE} style={flipped ? { transform: [{ scaleY: -1 }] } : undefined}>
      <Svg width={300} height={18} viewBox="0 0 300 18" fill="none" focusable={false}>
        <Path d="M10 9H112M188 9H290M112 9q14 0 20 -7M188 9q-14 0 -20 -7" stroke={COLORS.ornament} strokeWidth={2} strokeLinecap="round" />
        <Path d="M150 1L158 9L150 17L142 9Z" fill={STAGE.text} />
        <Path d="M10 5L14 9L10 13L6 9ZM290 5L294 9L290 13L286 9Z" fill={COLORS.tip} />
      </Svg>
    </View>
  );
}

/** The deep blue light behind the crown. */
function Halo({ size, left, top }: { size: number; left: number; top: number }) {
  return (
    <View style={{ position: 'absolute', left, top, width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 100 100" focusable={false}>
        <Defs>
          <RadialGradient id="winner-halo" cx="0.5" cy="0.5" r="0.5" fx="0.5" fy="0.5">
            <Stop offset="0" stopColor="#1c4fb0" stopOpacity={1} />
            <Stop offset="0.55" stopColor="#0d2a66" stopOpacity={1} />
            <Stop offset="1" stopColor="#0d2a66" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={50} cy={50} r={50} fill="url(#winner-halo)" />
      </Svg>
    </View>
  );
}
