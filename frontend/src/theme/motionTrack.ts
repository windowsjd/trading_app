type Ease = (progress: number) => number;
type Frame = readonly [at: number, value: number];
const STEPS = 10;

/**
 * One keyframe track of a picture whose parts all read the same clock, which
 * runs 0→1 in `total` ms. As in CSS, each stretch between two frames has the
 * easing of its own; before `delay` the first frame holds, after the end the
 * last one. The easing is sampled because the native driver's interpolation is
 * linear between points.
 */
export function motionTrack({ total, delay = 0, duration, frames, ease }: {
  total: number;
  delay?: number;
  duration: number;
  frames: readonly Frame[];
  ease: Ease;
}): { inputRange: number[]; outputRange: number[] } {
  const inputRange: number[] = [];
  const outputRange: number[] = [];
  const point = (ms: number, value: number) => {
    const at = Math.min(ms / total, 1);
    // Points stay strictly in order: a repeated one adds nothing.
    if (inputRange.length && at <= inputRange[inputRange.length - 1]) return;
    inputRange.push(at);
    outputRange.push(value);
  };
  point(0, frames[0][1]);
  point(delay, frames[0][1]);
  frames.slice(1).forEach(([to, value], index) => {
    const [from, before] = frames[index];
    for (let step = 1; step <= STEPS; step += 1) {
      const progress = step / STEPS;
      point(delay + duration * (from + (to - from) * progress), before + (value - before) * (step === STEPS ? 1 : ease(progress)));
    }
  });
  point(total, frames[frames.length - 1][1]);
  return { inputRange, outputRange };
}
