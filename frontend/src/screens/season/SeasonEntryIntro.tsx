import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from '../../theme/native';
import { useReducedMotion } from '../../theme/useReducedMotion';
import ActionPressable from '../../components/common/ActionPressable';
import { Art, BeamImage, DarkStage, DECORATIVE, EntryButton, Glow, NATIVE_DRIVER, STAGE, StageTitle, WhaleImage } from './entryStage';
import { INTRO_DROPS, INTRO_MS, INTRO_WHALE, introTrack } from './introMotion';

type Motion = React.ComponentProps<typeof Animated.View>['style'];

/** Every moving part, read off the one clock. */
function introParts(clock: Animated.Value) {
  const glide = Easing.bezier(0.2, 0.8, 0.3, 1);
  const track = (options: Parameters<typeof introTrack>[0]) => clock.interpolate(introTrack(options));
  const turn = (from: number, to: number) => {
    const { inputRange, outputRange } = introTrack({ duration: 800, frames: [[0, from], [1, to]], ease: glide });
    return clock.interpolate({ inputRange, outputRange: outputRange.map((value) => `${value}deg`) });
  };
  const leap = (frames: Parameters<typeof introTrack>[0]['frames']) => track({ delay: 250, duration: 1000, frames, ease: glide });
  const title = (frames: Parameters<typeof introTrack>[0]['frames']) =>
    track({ delay: 700, duration: 500, frames, ease: Easing.bezier(0.2, 0.9, 0.3, 1) });
  const fly = Easing.bezier(0.1, 0.8, 0.3, 1);
  const whale: Motion = {
    opacity: leap([[0, 0], [0.6, 1], [1, 1]]),
    transform: [{ translateY: leap([[0, 190], [0.6, -14], [1, 0]]) }, { scale: leap([[0, 0.72], [0.6, 1.03], [1, 1]]) }],
  };
  return {
    side: { opacity: track({ duration: 800, frames: [[0, 0], [1, 1]], ease: glide }), left: turn(18, -27), right: turn(-18, 27) },
    flash: track({ delay: 300, duration: 900, frames: [[0, 0], [0.3, 0.9], [1, 0]], ease: Easing.out(Easing.quad) }),
    whale,
    title: { opacity: title([[0, 0], [1, 1]]), transform: [{ scale: title([[0, 1.35], [1, 1]]) }] },
    drops: INTRO_DROPS.map(([left, top, size, opacity, dx, dy, delay]) => {
      const flight = (from: number, to: number) => track({ delay, duration: 900, frames: [[0, from], [1, to]], ease: fly });
      const motion: Motion = {
        opacity: flight(0, opacity),
        transform: [{ translateX: flight(dx, 0) }, { translateY: flight(dy, 0) }, { scale: flight(0.3, 1) }],
      };
      return { place: { left, top, width: size, height: size, borderRadius: size / 2 }, motion };
    }),
  };
}

/** 11, once, after the server confirmed the first entry: the season has begun. Its buttons work from the first frame. */
export default function SeasonEntryIntro({ name, onMarket, onHome }: { name: string; onMarket: () => void; onHome: () => void }) {
  const reduced = useReducedMotion();
  const clock = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const [parts] = useState(() => introParts(clock));
  useEffect(() => {
    if (reduced) { clock.setValue(1); return undefined; }
    const run = Animated.timing(clock, { toValue: 1, duration: INTRO_MS, easing: Easing.linear, useNativeDriver: NATIVE_DRIVER, isInteraction: false });
    run.start();
    return () => run.stop();
  }, [clock, reduced]);
  return (
    <DarkStage testID="season-entry-intro" footerInset={16}
      backdrop={(
        <>
          {(['left', 'right'] as const).map((side) => (
            <Animated.View key={side} testID={`season-entry-beam-${side}`} style={[styles.beam, { marginLeft: side === 'left' ? -375 : -25, opacity: parts.side.opacity, transform: [{ rotate: parts.side[side] }] }]}>
              <BeamImage />
            </Animated.View>
          ))}
          <View style={[styles.beam, { marginLeft: -200 }]}><BeamImage /></View>
          {reduced ? null : (
            <Animated.View testID="season-entry-flash" style={[styles.flash, { opacity: parts.flash }]}>
              <Glow left={0} top={0} width={600} height={560} color="#ffffff" opacity={1} />
            </Animated.View>
          )}
        </>
      )}
      footer={(
        <>
          <Text style={styles.pick}>첫 종목을 골라보세요.</Text>
          <EntryButton testID="season-entry-market" label="종목 보러 가기" onPress={onMarket} />
          <ActionPressable testID="season-entry-home" accessibilityRole="button" onPress={onHome} style={styles.home}>
            <Text style={styles.homeText}>홈으로 가기</Text>
          </ActionPressable>
        </>
      )}>
      <Animated.View style={[styles.head, parts.title]}>
        <StageTitle testID="season-entry-started" text={`${name} 시작!`} max={64} lineHeight={76 / 64} tracking={0.039} />
        <Text style={styles.joined}>순위 경쟁에 참여했어요.</Text>
      </Animated.View>
      <Art {...INTRO_WHALE}>
        <Glow left={-30} top={-22} width={440} height={380} color="#78b4ff" opacity={0.55} />
        {parts.drops.map(({ place, motion }, index) => <Animated.View key={index} {...DECORATIVE} style={[styles.drop, place, motion]} />)}
        <Animated.View style={parts.whale}><WhaleImage {...INTRO_WHALE} /></Animated.View>
      </Art>
    </DarkStage>
  );
}

const styles = StyleSheet.create({
  beam: { position: 'absolute', top: -60, left: '50%', width: 400, height: 800, transformOrigin: ['50%', 0, 0] },
  // Behind the whale's middle.
  flash: { position: 'absolute', top: '51%', left: '50%', width: 600, height: 560, marginTop: -280, marginLeft: -300 },
  // Over the whale's leap and the drops, which begin under it.
  head: { zIndex: 1, paddingTop: 76, paddingHorizontal: 24, gap: 8 },
  joined: { fontSize: 17, lineHeight: 26, fontWeight: '500', color: STAGE.cardSub, textAlign: 'center' },
  drop: { position: 'absolute', backgroundColor: '#dff1ff' },
  pick: { marginBottom: 8, fontSize: 20, lineHeight: 30, fontWeight: '700', color: STAGE.text, textAlign: 'center' },
  home: { minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  homeText: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: STAGE.text, textAlign: 'center' },
});
