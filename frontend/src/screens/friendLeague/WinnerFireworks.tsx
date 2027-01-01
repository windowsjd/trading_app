import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import Svg, { Circle, Defs, Path, RadialGradient, Stop } from 'react-native-svg';
import { Animated, Easing, View } from '../../theme/native';
import { burstPaths, placeShot, SHOT, shotOf, STILL_SHOTS, waitBefore, type FireworkStage } from '../../features/friendLeague/fireworks';
import { motionTrack } from '../../theme/motionTrack';
import { DECORATIVE, NATIVE_DRIVER } from '../season/entryStage';

const { total, climb, open, out } = SHOT;
/** What a burst looks like with Reduced Motion: fully open, before it goes out. */
const STILL_AT = (climb + open) / total;
/** The light line that climbs from the sea. */
const ROCKET = { width: 2.6, share: 0.24, color: '#dbe8ff' } as const;

/**
 * 19's fireworks, behind the crown and the words. While `running`, the opening
 * ten go up at the design's times and then one about every three seconds; each
 * exists only while it can be seen. Stopping (another screen, the background)
 * takes them all away, and coming back goes on with the next one. `still`:
 * Reduced Motion's two open bursts, without any movement.
 */
export default function WinnerFireworks({ stage, running, still }: { stage: FireworkStage; running: boolean; still: boolean }) {
  const [shown, setShown] = useState<number[]>([]);
  const next = useRef(0);
  useEffect(() => {
    if (!running || still) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      timer = setTimeout(() => {
        const n = next.current;
        next.current += 1;
        setShown((shots) => [...shots, n]);
        wait();
      }, waitBefore(next.current));
    };
    wait();
    return () => { clearTimeout(timer); setShown([]); };
  }, [running, still]);
  const finish = useCallback((n: number) => setShown((shots) => shots.filter((shot) => shot !== n)), []);
  return (
    // Its lower edge is the sea: a line on its way up shows only above it.
    <View {...DECORATIVE} testID="winner-fireworks" style={{ position: 'absolute', left: 0, right: 0, top: 0, height: stage.sea, overflow: 'hidden' }}>
      {(still ? STILL_SHOTS : shown).map((n) => <Firework key={n} n={n} stage={stage} still={still} onEnd={finish} />)}
    </View>
  );
}

/**
 * One shot on one native clock. A burst is a few whole pictures that are
 * scaled, moved and faded, so forty-six rays cost the phone five views a frame.
 */
const Firework = React.memo(function Firework({ n, stage, still, onEnd }: { n: number; stage: FireworkStage; still: boolean; onEnd: (n: number) => void }) {
  const clock = useRef(new Animated.Value(still ? STILL_AT : 0)).current;
  const glow = `winner-flash-${useId().replace(/[^\w-]/gu, '')}`;
  const shot = shotOf(n);
  const [{ place, paths, parts }] = useState(() => {
    const at = placeShot(shot, stage);
    return { place: at, paths: burstPaths(at.r, n), parts: fireworkParts(clock, at) };
  });
  useEffect(() => {
    if (still) return undefined;
    const run = Animated.timing(clock, { toValue: 1, duration: total, easing: Easing.linear, useNativeDriver: NATIVE_DRIVER, isInteraction: false });
    run.start(({ finished }) => { if (finished) onEnd(n); });
    return () => run.stop();
  }, [clock, n, onEnd, still]);
  const { half } = paths, size = 2 * half, box = `${-half} ${-half} ${size} ${size}`, flash = Math.round(place.r / 2), line = ROCKET.share * place.climb;
  const centered = { position: 'absolute', left: -half, top: -half, width: size, height: size } as const;
  const rays = (kind: 'whole' | 'open') => (
    <Svg width={size} height={size} viewBox={box} fill="none" strokeLinecap="round" focusable={false}>
      <Path d={paths.outer[kind]} stroke={shot.outer} strokeWidth={8} strokeOpacity={0.24} />
      <Path d={paths.outer[kind]} stroke={shot.outer} strokeWidth={3} />
      <Path d={paths.inner[kind]} stroke={shot.inner} strokeWidth={2.4} />
    </Svg>
  );
  return (
    <View testID={`winner-firework-${n}`} style={{ position: 'absolute', left: place.x, top: place.y, width: 0, height: 0 }}>
      {still ? null : (
        <>
          <Animated.View style={[{ position: 'absolute', left: -ROCKET.width / 2, top: 0, width: ROCKET.width, height: line, borderRadius: ROCKET.width / 2, backgroundColor: ROCKET.color }, parts.rocket]} />
          <Animated.View style={[{ position: 'absolute', left: -flash, top: -flash, width: 2 * flash, height: 2 * flash }, parts.flash]}>
            <Svg width={2 * flash} height={2 * flash} viewBox="0 0 100 100" focusable={false}>
              <Defs>
                <RadialGradient id={glow} cx="0.5" cy="0.5" r="0.5" fx="0.5" fy="0.5">
                  <Stop offset="0" stopColor="#ffffff" stopOpacity={0.95} />
                  <Stop offset="0.35" stopColor="#bcd8ff" stopOpacity={0.5} />
                  <Stop offset="1" stopColor="#6ba5ff" stopOpacity={0} />
                </RadialGradient>
              </Defs>
              <Circle cx={50} cy={50} r={50} fill={`url(#${glow})`} />
            </Svg>
          </Animated.View>
        </>
      )}
      <Animated.View style={parts.sag}>
        {still ? null : <Animated.View style={[centered, parts.whole]}>{rays('whole')}</Animated.View>}
        <Animated.View style={[centered, parts.open]}>{rays('open')}</Animated.View>
        <Animated.View style={[centered, parts.tips]}>
          <Svg width={size} height={size} viewBox={box} focusable={false}><Path d={paths.tips} fill={shot.tips} /></Svg>
        </Animated.View>
      </Animated.View>
    </View>
  );
});

type Motion = React.ComponentProps<typeof Animated.View>['style'];
/** Every moving part of one shot, read off its clock (a CSS page of the design keeps the same times). */
function fireworkParts(clock: Animated.Value, place: ReturnType<typeof placeShot>): Record<'rocket' | 'flash' | 'sag' | 'whole' | 'open' | 'tips', Motion> {
  const { linear } = Easing;
  const fall = Easing.bezier(0.42, 0, 1, 1);
  type Track = Omit<Parameters<typeof motionTrack>[0], 'total'>;
  const track = (options: Track) => clock.interpolate(motionTrack({ total, ...options }));
  const rise = (from: number) => track({ duration: climb * 0.92, frames: [[0, from], [1, 0]], ease: Easing.bezier(0.2, 0.6, 0.5, 1) });
  // Opens at once and slows down: more than half the ring is there after a tenth of the time.
  const spread = track({ delay: climb, duration: open + out, frames: [[0, 0.02], [open / (open + out), 0.98], [1, 1.03]], ease: Easing.bezier(0.08, 0.75, 0.3, 1) });
  return {
    rocket: {
      opacity: track({ duration: climb, frames: [[0, 0], [0.03, 1], [0.88, 1], [1, 0]], ease: linear }),
      transform: [{ translateX: rise(place.drift) }, { translateY: rise(place.climb) }],
    },
    flash: {
      opacity: track({ delay: climb - 50, duration: 580, frames: [[0, 0], [0.14, 1], [1, 0]], ease: linear }),
      transform: [{ scale: track({ delay: climb - 50, duration: 580, frames: [[0, 0.1], [0.14, 1], [1, 1.5]], ease: linear }) }],
    },
    sag: { transform: [{ translateY: track({ delay: climb + 200, duration: total - climb - 320, frames: [[0, 0], [1, place.sag]], ease: fall }) }] },
    // The rays leave the centre within a fifth of a second: whole ones give way to their outer parts.
    whole: { opacity: track({ delay: climb - 1, duration: 280, frames: [[0, 0], [0.02, 1], [0.3, 1], [1, 0]], ease: linear }), transform: [{ scale: spread }] },
    open: { opacity: track({ delay: climb + 40, duration: open + out - 40, frames: [[0, 0], [0.09, 1], [(open - 40) / (open + out - 40), 1], [1, 0]], ease: fall }), transform: [{ scale: spread }] },
    tips: {
      opacity: track({ delay: climb + 640, duration: total - climb - 640, ease: linear,
        frames: [[0, 0], [0.15, 1], [0.27, 0.25], [0.38, 1], [0.5, 0.3], [0.62, 1], [0.73, 0.2], [0.85, 0.8], [1, 0]] }),
    },
  };
}
