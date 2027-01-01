import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { LeagueStanding } from './dto.ts';
import { withParticle } from './korean.ts';
import {
  accountNote, daysLeftText, firstRoundEnd, headlineLines, homeCardTitle, initialAccount, isLeagueName, leagueMemberLine, leagueSubtitle,
  movementText, rateText, shortName, standingNotes, standingRates, weekdayText,
} from './rules.ts';

const row = (patch: Partial<LeagueStanding>): LeagueStanding => ({
  entryId: 'e', nickname: '민수', profileImageUrl: null, isMe: false, accountMode: 'general', rank: 1, returnRate: '4.40', previousRank: null, left: false, ...patch,
});
const rates = (...values: Array<string | null>) =>
  [...standingRates(values.map((returnRate, index) => ({ entryId: String(index), returnRate }))).values()].join(' ');

describe('league wording', () => {
  it('names take the particle they are read with', () => {
    assert.equal(['민수', '지훈', 'mic', 'Tom', '8', '2'].map((name) => withParticle(name, '와')).join(' '), '민수와 지훈과 mic와 Tom과 8과 2와');
    assert.equal(withParticle('지훈', '가'), '지훈이');
  });

  it('the four titles, in the order the server decides', () => {
    const lines = (headline: Parameters<typeof headlineLines>[0]) => headlineLines(headline).join('|');
    assert.equal(lines({ kind: 'not_traded' }), '첫 거래를 하면|순위에 올라요');
    assert.equal(lines({ kind: 'leading', tied: false, next: { rank: 2, nickname: '민수', gap: '1.3' } }), '지금 1위예요|2위 민수와 1.3%p 차이');
    assert.equal(lines({ kind: 'leading', tied: true, next: { rank: 3, nickname: '지훈', gap: '0.05' } }), '지금 공동 1위예요|3위 지훈과 0.05%p 차이');
    assert.equal(lines({ kind: 'leading', tied: false, next: null }), '지금 1위예요');
    assert.equal(lines({ kind: 'chasing', target: 'above', rank: 17, nickname: '유진', gap: '0.3' }), '바로 위 유진까지|0.3%p 남았어요');
    assert.equal(lines({ kind: 'chasing', target: 'leader', rank: 2, nickname: '민수', gap: '1.3' }), '1위 민수까지|1.3%p 남았어요');
  });

  it('the home card says the same in one line', () => {
    assert.equal(homeCardTitle({ kind: 'chasing', target: 'leader', rank: 2, nickname: '민수', gap: '1.3' }, 'active'), '2위, 민수와 1.3%p 차이');
    assert.equal(homeCardTitle({ kind: 'leading', tied: false, next: null }, 'active'), '지금 1위예요');
    assert.equal(homeCardTitle(null, 'paused'), '리그가 쉬고 있어요');
  });

  it('the line under the title: the weekday in a small league, my place in a large one', () => {
    const round = {
      roundId: 'r', roundNo: 1, status: 'running', startDate: '2026-12-28', endDate: '2027-01-10', daysLeft: 5, rankedCount: 2, capturedAt: null, winnerText: null,
    } as const;
    assert.equal(leagueSubtitle({ round, large: false, standings: [row({})] }), '2주 리그 · 1월 10일 일요일 마감, 5일 남음');
    const many = Array.from({ length: 48 }, (_, index) => row({ entryId: String(index), isMe: index === 16, rank: index + 1 }));
    assert.equal(leagueSubtitle({ round, large: true, standings: many }), '48명 중 17위 · 1월 10일 마감, 5일 남음');
    assert.equal(leagueSubtitle({ round: { ...round, daysLeft: 0 }, large: true, standings: many.map((item) => ({ ...item, rank: null })) }),
      '48명 참가 중 · 오늘 밤 12시 마감');
    assert.equal(weekdayText('2027-01-10'), '일요일');
    assert.equal(leagueMemberLine({ memberCount: 5, daysLeft: 5, status: 'active' }), '5명 · 5일 남음');
    assert.equal(leagueMemberLine({ memberCount: 5, daysLeft: null, status: 'paused' }), '5명 · 쉬는 중');
    assert.equal(daysLeftText(0), '오늘 마감');
  });

  it('a round made on January 5 ends on January 18, by the Korean date', () => {
    assert.equal(firstRoundEnd(Date.parse('2027-01-05T10:00:00+09:00')), '2027-01-18');
    assert.equal(firstRoundEnd(Date.parse('2027-01-05T00:30:00+09:00')), '2027-01-18');
    assert.equal(firstRoundEnd(Date.parse('2027-01-05T23:59:59+09:00')), '2027-01-18');
  });
});

describe('league figures', () => {
  it('one decimal, rounded half away from zero, never -0.0', () => {
    assert.equal(['4.40', '4.45', '-0.80', '-4.45', '0.04', '-0.04', '0.00', '123.46'].map((value) => rateText(value)).join(' '),
      '+4.4% +4.5% -0.8% -4.5% 0.0% 0.0% 0.0% +123.5%');
  });

  it('two decimals where one would hide the difference between neighbours', () => {
    assert.equal(rates('4.40', '3.10', '0.60'), '+4.4% +3.1% +0.6%');
    assert.equal(rates('4.42', '4.38', '3.10'), '+4.42% +4.38% +3.1%', 'the same 4.4');
    assert.equal(rates('4.46', '4.44', '1.00'), '+4.46% +4.44% +1.0%', 'closer than 0.1%p');
    assert.equal(rates('4.40', '4.40', '1.00'), '+4.4% +4.4% +1.0%', 'a tie is a tie');
    assert.equal(rates('4.40', '4.40', '4.35'), '+4.40% +4.40% +4.35%', 'a tie next to a near figure');
    assert.equal(rates('0.03', '-0.02', null), '+0.03% -0.02%');
  });

  it("movement against yesterday's rank", () => {
    assert.equal(movementText({ rank: 1, previousRank: 2 }), '한 계단 상승');
    assert.equal(movementText({ rank: 5, previousRank: 2 }), '세 계단 하락');
    assert.equal(movementText({ rank: 1, previousRank: 8 }), '7계단 상승');
    assert.equal(movementText({ rank: 1, previousRank: 1 }), null);
    assert.equal(movementText({ rank: 1, previousRank: null }), null);
  });

  it('a long nickname is shortened beside its line only', () => {
    assert.equal(['민수', '여섯글자이름', '일곱글자의이름', 'trader99', 'verylongtradername'].map(shortName).join(' '), '민수 여섯글자이름 일곱글자의… trader99 verylong…');
  });

  it('what is written beside a name', () => {
    assert.equal(standingNotes(row({ accountMode: 'beginner', rank: 2, previousRank: 1 })).join('·'), '초보모드·한 계단 하락');
    assert.equal(standingNotes(row({ rank: null, returnRate: null })).join('·'), '아직 거래 없음');
    assert.equal(standingNotes(row({ left: true, previousRank: 3 })).join('·'), '나감');
  });
});

describe('making a league', () => {
  it('a name is 1 to 20 characters, spaces around it aside', () => {
    assert.equal(['', '   ', '가', '가'.repeat(20), ` ${'가'.repeat(20)} `, '가'.repeat(21)].map(isLeagueName).join(' '), 'false false true true true false');
  });

  it('accounts say why they can or cannot be chosen; the one in use is chosen first', () => {
    const data = {
      seasonRunning: true,
      accounts: [{ mode: 'general', tradingAccountId: 'g', seasonEntryRequired: true }, { mode: 'beginner', tradingAccountId: null, seasonEntryRequired: false }],
    } as const;
    assert.equal(accountNote(data.accounts[0], true), '시즌에 참여해야 거래할 수 있어요');
    assert.equal(accountNote(data.accounts[1], true), '초보모드를 시작하면 고를 수 있어요');
    const both = { ...data, accounts: [data.accounts[0], { ...data.accounts[1], tradingAccountId: 'b' }] };
    assert.equal(initialAccount(both, 'b'), 'b');
    assert.equal(initialAccount(both, 'a season account'), 'g');
    assert.equal(initialAccount(both, 'g', 'b'), 'b', 'back in the same round: only the account it was');
    assert.equal(initialAccount({ seasonRunning: false, accounts: [] }, null), null);
  });
});
