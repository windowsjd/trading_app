/**
 * The motion of the first-season intro (screen 11), as one clock: every part
 * reads its own keyframes off a single 0→1 run, so nothing can drift apart and
 * Reduced Motion is simply the end of it. Pure numbers; the screen draws them.
 */

/** The last part to finish: a drop that leaves at 580ms and flies for 900ms. */
export const INTRO_MS = 1480;

type Ease = (progress: number) => number;
type Frame = readonly [at: number, value: number];
const STEPS = 10;

/**
 * One keyframe track on the clock. As in CSS, each stretch between two frames
 * has the easing of its own; before `delay` the first frame holds, after the
 * end the last one. The easing is sampled because the native driver's
 * interpolation is linear between points.
 */
export function introTrack({ delay = 0, duration, frames, ease }: {
  delay?: number;
  duration: number;
  frames: readonly Frame[];
  ease: Ease;
}): { inputRange: number[]; outputRange: number[] } {
  const inputRange: number[] = [];
  const outputRange: number[] = [];
  const point = (ms: number, value: number) => {
    const at = Math.min(ms / INTRO_MS, 1);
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
  point(INTRO_MS, frames[frames.length - 1][1]);
  return { inputRange, outputRange };
}

/** The whale's own size; every other measure below is relative to its top-left corner. */
export const INTRO_WHALE = { width: 380, height: 322 } as const;

/**
 * The water drops around the whale: `[left, top, size, opacity, dx, dy, delay]`.
 * Each flies out from `dx, dy` (inside the whale) to where it stays.
 */
export const INTRO_DROPS: readonly (readonly [number, number, number, number, number, number, number])[] = [
  [97, 150, 2, 0.47, 65, 98, 360], [66, 116, 4, 0.48, 87, 132, 510], [176, 35, 3, 0.69, 10, 213, 570], [157, 42, 2, 0.77, 23, 206, 480],
  [181, 138, 6, 0.42, 6, 110, 410], [358, -53, 4, 0.85, -118, 301, 380], [39, -14, 2, 0.65, 106, 262, 510], [327, 64, 2, 0.71, -96, 184, 480],
  [32, 91, 2, 0.92, 111, 157, 490], [268, 131, 3, 0.68, -55, 117, 560], [165, -31, 4, 0.41, 18, 279, 520], [259, 147, 3, 0.65, -48, 101, 400],
  [70, 52, 4, 0.74, 84, 196, 550], [312, 138, 4, 0.48, -85, 110, 410], [23, 10, 3, 0.37, 117, 238, 410], [121, 92, 3, 0.46, 48, 156, 450],
  [76, 82, 2, 0.47, 80, 166, 540], [122, -64, 3, 0.56, 48, 312, 390], [168, -15, 3, 0.69, 15, 263, 450], [46, -51, 6, 0.41, 101, 299, 370],
  [55, 50, 3, 0.44, 94, 198, 580], [186, -34, 4, 0.39, 3, 282, 350], [67, 20, 4, 0.42, 86, 228, 420], [130, 15, 6, 0.85, 42, 233, 400],
  [318, -60, 4, 0.45, -90, 308, 430], [166, -40, 2, 0.71, 17, 288, 470], [181, -32, 2, 0.42, 6, 280, 530], [241, 95, 4, 0.79, -35, 153, 530],
  [180, 22, 3, 0.62, 7, 226, 360], [36, -42, 2, 0.79, 108, 290, 530], [228, -62, 3, 0.85, -27, 310, 480], [354, 102, 4, 0.65, -115, 146, 530],
  [88, -15, 4, 0.58, 72, 263, 480], [86, -2, 3, 0.9, 73, 250, 540],
];
