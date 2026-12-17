/**
 * Critically damped springs for touch, sheet and tab motion (2026-12-17).
 *
 * Android replays a native `timing` from a table of 60fps frames without
 * interpolating between them (`FrameBasedAnimationDriver`): at 90/120Hz the
 * same value is drawn for two or three frames, and after a busy UI frame the
 * curve skips ahead. A native spring is integrated on the device's own frame
 * clock on Android and iOS and resumes after a dropped frame instead.
 *
 * Launched toward its target at ω × the remaining distance, a critically
 * damped spring traces exactly 1 − e^(−ωt): it moves on the first frame,
 * slows down smoothly and never passes the target. ω alone sets the pace:
 * 63% of the way at 1/ω seconds, 95% at 3/ω.
 */

/** One launched spring, in the value's own units (per second for velocity). */
export type SpringRun = { from: number; to: number; velocity: number; omega: number; at: number };

/** Where a launched spring is after `seconds` (the closed form React Native integrates). */
export function springState(run: SpringRun, seconds: number) {
  const t = Math.max(0, seconds);
  const decay = Math.exp(-run.omega * t);
  const distance = run.to - run.from;
  return {
    position: run.to - decay * (distance + (run.omega * distance - run.velocity) * t),
    velocity: decay * (run.velocity * (1 - run.omega * t) + run.omega * run.omega * distance * t),
  };
}

/**
 * Launch speed toward `to`: the current momentum plus the exponential launch,
 * capped at ω × distance. From rest that is the exact 1 − e^(−ωt) curve; a
 * reversal mid-flight turns smoothly instead of snapping to the new speed.
 */
export function launchVelocity(position: number, velocity: number, to: number, omega: number) {
  const distance = to - position;
  const limit = omega * Math.abs(distance);
  return Math.min(limit, Math.max(-limit, velocity + omega * distance));
}

/**
 * `Animated.spring` options for one launch (React Native, iOS, Android and web
 * share them). It ends once within `restThreshold` of its target and slower
 * than `restSpeed` per second.
 */
export function springConfig(omega: number, velocity: number, restThreshold: number, restSpeed = restThreshold) {
  return {
    stiffness: omega * omega,
    damping: 2 * omega,
    mass: 1,
    velocity,
    overshootClamping: true,
    restDisplacementThreshold: restThreshold,
    restSpeedThreshold: restSpeed,
  };
}

/**
 * Follows one animated value's launches on a monotonic clock (a wall-clock
 * step must not invent momentum), so the next launch starts from where the
 * value really is, with the velocity it has.
 */
export class SpringTrack {
  private run: SpringRun | null = null;
  private rest: number;

  constructor(initial: number) {
    this.rest = initial;
  }

  /** The value now, and how fast it moves. */
  state(now: number) {
    return this.run ? springState(this.run, (now - this.run.at) / 1000) : { position: this.rest, velocity: 0 };
  }

  /** Where the value is heading (or resting). */
  get target() {
    return this.run ? this.run.to : this.rest;
  }

  /** Starts a launch toward `to` and returns its initial velocity. */
  launch(to: number, omega: number, now: number) {
    const { position, velocity } = this.state(now);
    const start = launchVelocity(position, velocity, to, omega);
    this.run = { from: position, to, velocity: start, omega, at: now };
    return start;
  }

  /** The value was set directly (no motion). */
  jump(value: number) {
    this.run = null;
    this.rest = value;
  }
}
