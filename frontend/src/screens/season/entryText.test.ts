import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { TIER_RATIOS } from '../../features/generalSeason/tierRatios.ts';
import { fitTitle, withSubject } from './entryText.ts';
import { INTRO_DROPS, INTRO_MS, introTrack } from './introMotion.ts';

test('a season’s subject particle follows how its last letter is read', () => {
  const read = (name: string) => withSubject(name).slice(-1);
  assert.deepEqual(['시즌 1', '시즌 2', '시즌 3', '시즌 4', '시즌 5', '시즌 6', '시즌 7', '시즌 8', '시즌 9', '시즌 10'].map(read),
    ['이', '가', '이', '가', '가', '이', '이', '이', '가', '이']);
  assert.deepEqual(['봄 시즌', '여름 대회', '시즌 1 (정규)', 'Season A', 'Season N'].map(read), ['이', '가', '가', '가', '이']);
});

test('a big title keeps its size while it fits and shrinks to its line when it does not', () => {
  const at = (text: string, patch = {}) => fitTitle(text, { width: 342, fontScale: 1, max: 72, tracking: 0.042, ...patch }).fontSize;
  assert.equal(at('시즌 1'), 72);
  assert.equal(at('시즌 1 시작!', { max: 64 }), 64);
  const long = at('가'.repeat(40));
  assert.equal(long < 12 && long * 40 * 0.95 * 0.96 <= 342, true, String(long));
  // On a 320-wide phone at the largest text the line still fits what it is drawn at.
  const large = at('2027 시즌 12', { width: 272, fontScale: 2 });
  assert.equal(large * 2 * 5.5 <= 272 && large > 10, true, String(large));
  // The longest line decides, and a floor is kept where a title may break instead.
  assert.equal(at('시즌 1에\n참여했어요', { max: 34 }), 34);
  assert.equal(at(`${'가'.repeat(40)}에\n참여했어요`, { max: 34, min: 20 }), 20);
});

test('the tier shares are the server’s', () => {
  const server = readFileSync(path.join(process.cwd(), '../backend/src/ranking/ranking-tier.policy.ts'), 'utf8');
  const rules = [...server.matchAll(/tier: '(\w+)', cumulativeRatio: ([\d.]+)/gu)].map(([, tier, ratio]) => [tier, Math.round(Number(ratio) * 100)]);
  assert.equal(rules.length, 6);
  // Whoever is left is Bronze: the server's last rule is everyone.
  assert.deepEqual(TIER_RATIOS.map(({ tier, topPercent }) => [tier, topPercent ?? 100]).reverse(), rules);
});

test('the intro’s tracks run on one clock and end where the still picture is', () => {
  const linear = (progress: number) => progress;
  const track = introTrack({ delay: 250, duration: 1000, frames: [[0, 190], [0.6, -14], [1, 0]], ease: linear });
  assert.equal(track.inputRange.length, track.outputRange.length);
  assert.equal(track.inputRange.every((at, index) => index === 0 || at > track.inputRange[index - 1]), true, 'strictly in order');
  assert.deepEqual([track.inputRange[0], track.inputRange.at(-1), track.outputRange[0], track.outputRange[1], track.outputRange.at(-1)], [0, 1, 190, 190, 0]);
  assert.equal(track.outputRange.some((value) => Math.abs(value + 14) < 1e-9), true, 'passes its middle frame');
  assert.equal(INTRO_DROPS.length, 34);
  assert.equal(Math.max(...INTRO_DROPS.map(([, , , , , , delay]) => delay)) + 900, INTRO_MS);
});
