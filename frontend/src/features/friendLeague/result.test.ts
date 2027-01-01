import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { LeagueHeadline, LeagueResultDto, LeagueStanding } from './dto.ts';
import { burstPaths, placeShot, SHOT, SHOTS, shotOf, waitBefore } from './fireworks.ts';
import { canShareMine, cheerDraft, hasWinnerScreen, resultCard, resultCardSpoken, resultLines } from './result.ts';
import { standingNotes, standingSpoken } from './rules.ts';

const row = (nickname: string, rank: number | null, returnRate: string | null, patch: Partial<LeagueStanding> = {}): LeagueStanding => ({
  entryId: nickname, nickname, profileImageUrl: null, isMe: false, accountMode: 'general', rank, returnRate, previousRank: 9, left: false, ...patch,
});
const ME = { isMe: true };
const board = (standings: LeagueStanding[], headline: LeagueHeadline | null = null) => ({
  league: { leagueId: 'l', name: '주식 처음방', status: 'active', isMember: true, isOwner: false } as LeagueResultDto['league'],
  round: { roundId: 'r', roundNo: 1, status: 'finalized', startDate: '2026-12-28', endDate: '2027-01-10', daysLeft: 0,
    rankedCount: standings.filter((one) => one.rank !== null).length, capturedAt: null, winnerText: null } as LeagueResultDto['round'],
  headline, standings,
});
const FIVE = [row('민수', 1, '5.60'), row('mic', 2, '4.80', ME), row('지훈', 3, '1.10'), row('서연', 4, '0.40'), row('도현', 5, '-0.90')];
const lines = (standings: LeagueStanding[], headline: LeagueHeadline | null) => resultLines(board(standings, headline)).join('|');
const behind = (rank: number, nickname: string, target: 'leader' | 'above' = 'leader'): LeagueHeadline => ({ kind: 'chasing', target, rank, nickname, gap: '0.8' });

describe('20’s title', () => {
  it('my place and what was missing, a win, or that I did not trade', () => {
    assert.equal(lines(FIVE, behind(2, '민수')), '나는 2위|민수와 0.8%p 차이였어요');
    assert.equal(lines(FIVE, behind(3, '지훈')), '나는 3위|지훈과 0.8%p 차이였어요');
    assert.equal(lines(FIVE, { kind: 'leading', tied: false, next: { rank: 2, nickname: '지훈', gap: '1.3' } }), '이번 리그|우승했어요');
    assert.equal(lines(FIVE, { kind: 'leading', tied: true, next: null }), '이번 리그|공동 우승했어요');
    assert.equal(lines(FIVE, { kind: 'not_traded' }), '이번 리그에는|거래하지 않았어요');
  });

  it('a shared place says so, and a large league compares with the place above', () => {
    const tied = [row('민수', 1, '5.60'), row('mic', 2, '4.80', ME), row('지훈', 2, '4.80')];
    assert.equal(lines(tied, behind(2, '민수')), '나는 공동 2위|민수와 0.8%p 차이였어요');
    assert.equal(lines(FIVE, behind(17, '유진', 'above')), '나는 17위|바로 위 유진과|0.8%p 차이였어요');
  });

  it('a member who joined after the round reads who won it; nobody traded says that', () => {
    assert.equal(lines(FIVE, null), '민수가|우승했어요');
    assert.equal(lines([row('민수', 1, '5.60'), row('지훈', 1, '5.60')], null), '민수, 지훈이|함께 우승했어요');
    assert.equal(lines([row('민수', 1, '5.60'), row('지훈', 1, '5.60'), row('서연', 1, '5.60')], null), '민수 외 2명이|함께 우승했어요');
    assert.equal(lines([row('민수', null, null)], { kind: 'not_traded' }), '이번 리그에는|거래한 사람이 없어요');
  });

  it('a row of a finished round has no yesterday, and nobody is “still” without a trade', () => {
    assert.equal(standingNotes(row('민수', 2, '1.00', { previousRank: 1 }), true).join('·'), '');
    assert.equal(standingNotes(row('민수', null, null, { accountMode: 'beginner' }), true).join('·'), '초보모드·거래 없음');
    assert.equal(standingNotes(row('민수', 3, '1.00', { left: true }), true).join('·'), '나감');
    assert.equal(standingSpoken(row('민수', 2, '1.00', { previousRank: 1 }), '+1.0%', true), '2위, 민수, +1.0%');
  });
});

describe('the winner screen', () => {
  it('only a round with somebody to beat has one', () => {
    assert.deepEqual([0, 1, 2, 50].map(hasWinnerScreen), [false, false, true, true]);
  });

  it('the words for the chat name every winner, and none are mine to congratulate myself', () => {
    assert.equal(cheerDraft(FIVE), '민수 우승 축하해!');
    assert.equal(cheerDraft([row('민수', 1, '5'), row('지훈', 1, '5')]), '민수, 지훈 우승 축하해!');
    assert.equal(cheerDraft([row('민수', 1, '5'), row('지훈', 1, '5'), row('서연', 1, '5')]), '민수 외 2명 우승 축하해!');
    assert.equal(cheerDraft([row('민수', 1, '5'), row('mic', 1, '5', ME)]), null);
    assert.equal(cheerDraft([row('민수', null, null)]), null);
  });
});

describe('21’s card', () => {
  it('the first five, or the first four and me', () => {
    const names = (standings: LeagueStanding[]) => resultCard(board(standings), 'all').rows.map((one) => `${one.rank}${one.nickname}${one.isMe ? '*' : ''}`).join(' ');
    const many = (mine: number) => Array.from({ length: 12 }, (_, index) => row(`n${index + 1}`, index + 1, `${20 - index}.00`, index + 1 === mine ? ME : {}));
    assert.equal(names(many(3)), '1n1 2n2 3n3* 4n4 5n5');
    assert.equal(names(many(5)), '1n1 2n2 3n3 4n4 5n5*');
    assert.equal(names(many(6)), '1n1 2n2 3n3 4n4 6n6*');
    assert.equal(names(many(0)), '1n1 2n2 3n3 4n4 5n5', 'I took no part');
    assert.equal(names([row('a', 1, '1.00'), row('b', null, null), row('mic', null, null, ME)]), '1a', 'only those with a place');
  });

  it('carries the league, its dates and the same figures as the list', () => {
    const card = resultCard(board(FIVE), 'all');
    assert.deepEqual([card.leagueName, card.period, card.mine], ['주식 처음방', '12.28 - 1.10', null]);
    assert.deepEqual(card.rows.map((one) => one.rate), ['+5.6%', '+4.8%', '+1.1%', '+0.4%', '-0.9%']);
    assert.equal(resultCardSpoken(card), '주식 처음방 최종 순위 공유 카드. 1위 민수 +5.6%, 2위 mic +4.8%, 3위 지훈 +1.1%, 4위 서연 +0.4%, 5위 도현 -0.9%');
  });

  it('mine alone names nobody else, in the picture or in its words', () => {
    const card = resultCard(board(FIVE), 'mine');
    assert.deepEqual([card.rows.length, card.mine?.place, card.mine?.row.nickname, card.mine?.row.rate], [0, '5명 중 2위', 'mic', '+4.8%']);
    assert.equal(/민수|지훈|서연|도현/u.test(JSON.stringify(card) + resultCardSpoken(card)), false);
    assert.equal(resultCardSpoken(card), '주식 처음방 내 순위 공유 카드. mic, 5명 중 2위, +4.8%');
  });

  it('without a place of my own there is no card of mine', () => {
    const untraded = [row('민수', 1, '5.60'), row('mic', null, null, ME)];
    assert.deepEqual([canShareMine(FIVE), canShareMine(untraded), canShareMine([row('민수', 1, '5.60')])], [true, false, false]);
    assert.deepEqual([resultCard(board(untraded), 'mine').mine, resultCard(board(untraded), 'mine').rows.length], [null, 1]);
  });
});

describe('fireworks', () => {
  it('ten go up at the design’s times, then one about every three seconds', () => {
    const starts = SHOTS.map((_, n) => Array.from({ length: n + 1 }, (_unused, k) => waitBefore(k)).reduce((sum, wait) => sum + wait, 0));
    assert.deepEqual(starts, [200, 600, 1250, 1700, 2150, 2800, 3300, 3850, 4350, 4850]);
    assert.deepEqual([waitBefore(10), waitBefore(11), waitBefore(500)], [3000, 3000, 3000]);
    assert.equal(shotOf(10) === SHOTS[0] && shotOf(23) === SHOTS[3], true);
  });

  it('on the design’s screen a burst is where the design has it', () => {
    const at = placeShot(SHOTS[0], { width: 390, top: 61, bottom: 516, sea: 640 });
    assert.deepEqual([at.x, at.y, at.r, at.sag, at.climb], [78, 198, 116, SHOT.sag, 442]);
  });

  it('on any other screen every burst stays between the league’s name and the winner’s sentence', () => {
    for (const stage of [{ width: 320, top: 60, bottom: 330, sea: 360 }, { width: 430, top: 120, bottom: 640, sea: 780 }, { width: 800, top: 80, bottom: 700, sea: 900 }]) {
      for (const shot of SHOTS) {
        const { x, y, r, climb } = placeShot(shot, stage);
        assert.equal(y >= stage.top && y <= stage.bottom && x >= 0 && x <= stage.width, true);
        // As in the design, only the edge of a burst may pass behind a text.
        assert.equal(y + r <= stage.bottom + 0.05 * (stage.bottom - stage.top), true);
        assert.equal(r > 0 && climb > 0, true);
      }
    }
  });

  it('28 rays outside and 18 inside, the same each time, within their box', () => {
    const burst = burstPaths(100, 3);
    const count = (path: string, letter: string) => path.split(letter).length - 1;
    assert.deepEqual([count(burst.outer.whole, 'M'), count(burst.outer.open, 'M'), count(burst.inner.whole, 'M'), count(burst.tips, 'M')], [28, 28, 18, 28]);
    assert.equal(burstPaths(100, 3).outer.open === burst.outer.open, true);
    assert.equal(burstPaths(100, 4).outer.open === burst.outer.open, false);
    const numbers = [burst.outer.whole, burst.outer.open, burst.inner.whole].join(' ').match(/-?\d+(?:\.\d+)?/gu)?.map(Number) ?? [];
    assert.equal(numbers.length > 100 && numbers.every((value) => Math.abs(value) <= burst.half), true);
  });
});
