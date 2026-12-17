import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { launchVelocity, springConfig, springState, SpringTrack } from './criticalSpring.ts';
import { pressMotion } from './pressFeedback.ts';

const near = (actual: number, expected: number, epsilon = 1e-9) => Math.abs(actual - expected) < epsilon;

describe('critically damped springs', () => {
  it('launched at ω × distance from rest, a spring traces exactly 1 − e^(−ωt) and never passes its target', () => {
    for (const [from, to, omega] of [[0, 1, 22], [1, 0, 26], [0.01, 7.3, 22], [480, 0, 20]]) {
      const run = { from, to, velocity: omega * (to - from), omega, at: 0 };
      for (let ms = 0; ms <= 400; ms += 4) {
        const { position } = springState(run, ms / 1000);
        const done = (position - from) / (to - from);
        assert.equal(near(done, 1 - Math.exp(-omega * ms / 1000), 1e-12), true, `${from}→${to} at ${ms}ms`);
        assert.equal(done <= 1, true);
      }
      // It moves on the first frame at full speed, and comes to rest at the target.
      assert.equal(springState(run, 0).velocity, omega * (to - from));
      assert.equal(near(springState(run, 2).position, to, 1e-6 * Math.max(1, Math.abs(to - from))), true);
    }
  });

  it('the documented press and release timings hold', () => {
    const done = (omega: number, ms: number) => 1 - Math.exp(-omega * ms / 1000);
    assert.equal(done(pressMotion.press, 100) > 0.88 && done(pressMotion.press, 100) < 0.9, true, 'press: 89% at 100ms');
    assert.equal(done(pressMotion.press, 137) >= 0.95, true, 'press: 95% at 137ms');
    assert.equal(done(pressMotion.release, 100) > 0.92 && done(pressMotion.release, 100) < 0.93, true, 'release: 93% gone at 100ms');
    assert.equal(done(pressMotion.release, 130) > 0.96, true, 'release: 97% gone at 130ms');
  });

  it('Animated.spring options are critically damped and clamp overshoot', () => {
    const config = springConfig(22, 5, 0.001);
    assert.equal(config.damping * config.damping, 4 * config.stiffness * config.mass);
    assert.deepEqual([config.velocity, config.overshootClamping, config.restDisplacementThreshold, config.restSpeedThreshold], [5, true, 0.001, 0.001]);
  });

  it('a launch keeps the current momentum, capped at ω × distance in either direction', () => {
    assert.equal(launchVelocity(0, 0, 1, 22), 22);
    assert.equal(launchVelocity(0.4, 0, 0, 26), -26 * 0.4);
    // Moving fast toward the target already: no faster than the exponential launch.
    assert.equal(launchVelocity(0, 100, 1, 22), 22);
    // Sinking when released: it eases out of the sink instead of reversing in one frame.
    assert.equal(near(launchVelocity(0.3, 15, 0, 26), Math.min(26 * 0.3, 15 - 26 * 0.3)), true);
    assert.equal(launchVelocity(0.3, 100, 0, 26), 26 * 0.3);
    assert.equal(launchVelocity(1, 0, 1, 22), 0, 'at the target: nothing to do');
  });

  it('a track follows launches on its clock: position and velocity stay continuous across a reversal', () => {
    const track = new SpringTrack(0);
    assert.deepEqual([track.target, track.state(0).position, track.state(0).velocity], [0, 0, 0]);
    assert.equal(track.launch(1, 22, 1000), 22);
    assert.equal(track.target, 1);
    const before = track.state(1030);
    const velocity = track.launch(0, 26, 1030);
    const after = track.state(1030);
    assert.equal(near(after.position, before.position), true, 'no jump');
    assert.equal(near(after.velocity, velocity), true);
    assert.equal(near(velocity, launchVelocity(before.position, before.velocity, 0, 26)), true);
    // A clock read earlier than the launch (never negative time) reports where it started.
    assert.equal(near(track.state(1000).position, before.position), true);
    track.jump(0.5);
    assert.deepEqual([track.target, track.state(5000).position, track.state(5000).velocity], [0.5, 0.5, 0]);
  });
});
