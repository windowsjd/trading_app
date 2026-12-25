import assert from 'node:assert/strict';
import test from 'node:test';
import type { GeneralSeasonCurrentDto, GeneralSeasonStandingDto } from './api';
import {
  classifyResetFailure,
  generalHomeAction,
  generalSeasonChange,
  generalSeasonPollMs,
  isGeneralLeagueOpen,
  nextSeasonLine,
  resetBlockNote,
  resetRefusalText,
  seasonStartText,
  standingNote,
  visibleNextSeason,
} from './rules.ts';

const START = '2027-01-01T15:00:00.000Z'; // 2027-01-02 00:00 KST
const END = '2027-03-31T15:00:00.000Z'; // 2027-04-01 00:00 KST, exclusive
const at = (iso: string) => Date.parse(iso);

const me = (over: Partial<GeneralSeasonStandingDto> = {}): GeneralSeasonStandingDto => ({
  state: 'ranked', reason: null, entryId: 'e1', baselineKrw: '12000000.00000000', baselineAt: START, baselineReason: 'season_start',
  totalAssetKrw: '12500000.00000000', pnlKrw: '500000.00000000', returnRate: '4.16666667', rank: 12, participantCount: 345,
  tier: 'gold', valuedAt: START, ...over,
});
const active = (over: Partial<GeneralSeasonCurrentDto> = {}): GeneralSeasonCurrentDto => ({
  state: 'active',
  season: { id: 's1', name: '일반 시즌 1', status: 'active', startAt: START, endAt: END },
  next: null,
  me: me(),
  reset: { limit: 1, used: 0, remaining: 1, available: true, reason: null, targetKrwBalance: '10000000.00000000' },
  adFundingClosed: true,
  ...over,
});
const inactive: GeneralSeasonCurrentDto = { state: 'inactive', season: null, next: null, me: null, reset: null, adFundingClosed: false };
const next = (over: object = {}) => ({
  season: { id: 's2', name: '일반 시즌 2', status: 'upcoming' as const, startAt: END, endAt: '2027-06-30T15:00:00.000Z' },
  choiceOpensAt: '2027-03-17T15:00:00.000Z', choiceClosesAt: END, choiceOpen: true, choice: 'carry_over' as const, chosenAt: null, ...over,
});
const refusal = (status: number, code: string, details?: object) =>
  ({ isAxiosError: true, response: { status, data: { success: false, error: { code, message: code, details } } } });

test('리그 opens only while a season is running or being settled', () => {
  assert.equal(isGeneralLeagueOpen(undefined), false);
  assert.equal(isGeneralLeagueOpen(inactive), false);
  assert.equal(isGeneralLeagueOpen({ ...inactive, state: 'upcoming' }), false);
  assert.equal(isGeneralLeagueOpen(active()), true);
  assert.equal(isGeneralLeagueOpen(active({ state: 'settling' })), true);
});

test('the header action is 보상 before the first season, 초기화 in one, and nothing between seasons', () => {
  assert.equal(generalHomeAction({ current: inactive, failed: false }), 'reward');
  assert.equal(generalHomeAction({ current: { ...inactive, state: 'upcoming', next: next() }, failed: false }), 'reward');
  assert.equal(generalHomeAction({ current: active(), failed: false }), 'reset');
  // Used up: the sheet still says so; it never turns back into an ad.
  assert.equal(generalHomeAction({ current: active({ reset: { ...active().reset!, remaining: 0, used: 1, available: false, reason: 'RESET_ALREADY_USED' } }), failed: false }), 'reset');
  assert.equal(generalHomeAction({ current: { ...inactive, adFundingClosed: true }, failed: false }), null);
  // Not known yet: no ad entry flashes; a failed first read (an older server) keeps the old entry.
  assert.equal(generalHomeAction({ current: null, failed: false }), null);
  assert.equal(generalHomeAction({ current: null, failed: true }), 'reward');
});

test('the next season shows while its choice is open, or when no season runs before it', () => {
  assert.equal(visibleNextSeason(inactive), null);
  assert.equal(visibleNextSeason(active({ next: next({ choiceOpen: false }) })), null);
  assert.equal(visibleNextSeason(active({ next: next() }))?.season.id, 's2');
  assert.equal(visibleNextSeason({ ...inactive, state: 'upcoming', next: next({ choiceOpen: false }) })?.season.id, 's2');
});

test('the next season line names the Korea-time start and what happens by default', () => {
  assert.equal(seasonStartText(END), '4월 1일');
  assert.equal(seasonStartText('2027-03-31T06:30:00.000Z'), '3월 31일 15:30');
  assert.equal(nextSeasonLine(next()), '4월 1일 시작 · 선택하지 않으면 자산 이어가기');
  assert.equal(nextSeasonLine(next({ choice: 'reset', chosenAt: START })), '4월 1일 시작 · 자산 초기화');
  assert.equal(nextSeasonLine(next({ choiceOpen: false })), '4월 1일 시작');
});

test('no rank is explained, and never shown as a figure', () => {
  assert.equal(standingNote(me()), null);
  assert.equal(standingNote(null), null);
  assert.equal(standingNote(me({ state: 'unranked', reason: 'BASELINE_NOT_POSITIVE', rank: null })), '시작 자산이 0원 이하라 순위에서 빠졌어요.');
  assert.equal(standingNote(me({ state: 'preparing', reason: 'SEASON_SETTLING', rank: null })), '시즌 결과를 집계하고 있어요.');
  assert.equal(standingNote(me({ state: 'preparing', reason: 'SOMETHING_NEW', rank: null })), '순위를 집계하고 있어요.');
});

test('the free reset says why it cannot be used', () => {
  assert.equal(resetBlockNote({ available: true, reason: null }), null);
  assert.match(resetBlockNote({ available: false, reason: 'RESET_ALREADY_USED' }) ?? '', /이미 사용/u);
  assert.match(resetBlockNote({ available: false, reason: 'TRANSITION_PENDING' }) ?? '', /시즌 시작을 처리/u);
  assert.match(resetBlockNote({ available: false, reason: 'NEW_REASON' }) ?? '', /지금은 초기화할 수 없어요/u);
});

test('only an answer that never came is asked again; a coded answer is final', () => {
  assert.equal(classifyResetFailure({ isAxiosError: true, code: 'ERR_NETWORK', request: {} }), 'uncertain');
  assert.equal(classifyResetFailure(refusal(503, 'SERVICE_UNAVAILABLE')), 'uncertain');
  assert.equal(classifyResetFailure(refusal(409, 'GENERAL_SEASON_RESET_ALREADY_USED')), 'refused');
  assert.match(resetRefusalText(refusal(409, 'GENERAL_SEASON_RESET_UNAVAILABLE', { reason: 'SEASON_NOT_ACTIVE' })) ?? '', /진행 중인 시즌이 없어/u);
  assert.equal(resetRefusalText(refusal(409, 'GENERAL_SEASON_RESET_ALREADY_USED')), '이번 시즌의 무료 초기화를 이미 사용했습니다.');
  assert.equal(resetRefusalText({}), undefined);
});

test('reads are slow without a season and fast around a boundary or while something is prepared', () => {
  const mid = at('2027-02-10T00:00:00Z');
  assert.equal(generalSeasonPollMs(undefined, mid), 600_000);
  assert.equal(generalSeasonPollMs(inactive, mid), 600_000);
  assert.equal(generalSeasonPollMs({ ...inactive, state: 'upcoming', next: next() }, mid), 300_000);
  assert.equal(generalSeasonPollMs(active(), mid), 60_000);
  assert.equal(generalSeasonPollMs(active({ me: me({ state: 'preparing', rank: null }) }), mid), 15_000);
  assert.equal(generalSeasonPollMs(active({ state: 'settling' }), mid), 15_000);
  // The device clock may lead or lag the server: fast on both sides of the end.
  assert.equal(generalSeasonPollMs(active(), at(END) - 90_000), 15_000);
  assert.equal(generalSeasonPollMs(active(), at(END) + 90_000), 15_000);
  // Upcoming: never sleeps past the start.
  assert.equal(generalSeasonPollMs({ ...inactive, state: 'upcoming', next: next() }, at(END) - 240_000), 180_000);
});

test('a first answer changes nothing; a new baseline after a reset refreshes the whole account', () => {
  const carried = active({ season: { ...active().season!, id: 's2' }, me: me({ entryId: 'e2', baselineAt: END }) });
  const reset = active({ season: { ...active().season!, id: 's2' }, me: me({ entryId: 'e2', baselineAt: END, baselineReason: 'transition_reset' }) });
  assert.deepEqual(generalSeasonChange(null, reset), { assets: false, season: false });
  assert.deepEqual(generalSeasonChange(active(), active()), { assets: false, season: false });
  assert.deepEqual(generalSeasonChange(active(), carried), { assets: false, season: true });
  assert.deepEqual(generalSeasonChange(active(), reset), { assets: true, season: true });
  // The season started first and the account was emptied minutes later.
  const pending = active({ me: me({ state: 'preparing', entryId: null, baselineAt: null, baselineReason: null }) });
  assert.deepEqual(generalSeasonChange(pending, active({ me: me({ baselineReason: 'transition_reset' }) })), { assets: true, season: true });
  // Reset on another device in the same season.
  assert.equal(generalSeasonChange(active(), active({ me: me({ baselineAt: '2027-02-01T00:00:00.000Z', baselineReason: 'season_reset' }) })).assets, true);
  assert.deepEqual(generalSeasonChange(active(), active({ state: 'settling', me: me({ state: 'preparing', baselineAt: null }) })), { assets: false, season: true });
});
