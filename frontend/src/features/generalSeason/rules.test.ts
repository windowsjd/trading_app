import assert from 'node:assert/strict';
import test from 'node:test';
import type { GeneralSeasonCurrentDto, GeneralSeasonStandingDto } from './api';
import {
  classifyEntryFailure,
  classifyResetFailure,
  entryRefusalText,
  generalHomeAction,
  generalSeasonChange,
  generalSeasonPollMs,
  isGeneralLeagueOpen,
  isSeasonEntryRequired,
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
  state: 'ranked', reason: null, entryId: 'e1', baselineKrw: '12000000.00000000', baselineAt: START, baselineReason: 'carry_over',
  totalAssetKrw: '12500000.00000000', pnlKrw: '500000.00000000', returnRate: '4.16666667', rank: 12, participantCount: 345,
  tier: 'gold', valuedAt: START, ...over,
});
const active = (over: Partial<GeneralSeasonCurrentDto> = {}): GeneralSeasonCurrentDto => ({
  state: 'active',
  season: { id: 's1', name: '일반 시즌 1', status: 'active', startAt: START, endAt: END },
  next: null,
  me: me(),
  entry: null,
  previous: null,
  latestSettled: null,
  reset: { limit: 1, used: 0, remaining: 1, available: true, reason: null, targetKrwBalance: '10000000.00000000' },
  adFundingClosed: true,
  ...over,
});
const inactive: GeneralSeasonCurrentDto = { state: 'inactive', season: null, next: null, me: null, entry: null, reset: null,
  previous: null, latestSettled: null, adFundingClosed: false };
const next = () => ({
  season: { id: 's2', name: '일반 시즌 2', status: 'upcoming' as const, startAt: END, endAt: '2027-06-30T15:00:00.000Z' },
});
const notEntered = me({ state: 'entry_required', reason: 'ENTRY_REQUIRED', entryId: null, baselineKrw: null, baselineAt: null,
  baselineReason: null, totalAssetKrw: null, pnlKrw: null, returnRate: null, rank: null, tier: null });
const previous = (state: 'settled' | 'settling' | 'not_entered') =>
  ({ season: { id: 's0', name: '일반 시즌 0', status: 'ended' as const, startAt: '2026-10-01T15:00:00.000Z', endAt: START }, state, result: null });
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

test('the next season is announced two weeks ahead, or as soon as no season runs before it', () => {
  const day = 86_400_000;
  assert.equal(visibleNextSeason(inactive, at(END)), null);
  assert.equal(visibleNextSeason(active({ next: next() }), at(END) - 15 * day), null);
  assert.equal(visibleNextSeason(active({ next: next() }), at(END) - 14 * day)?.season.id, 's2');
  assert.equal(visibleNextSeason({ ...inactive, state: 'upcoming', next: next() }, at(END) - 60 * day)?.season.id, 's2');
});

test('a season start reads as its Korea-time day', () => {
  assert.equal(seasonStartText(END), '4월 1일');
  assert.equal(seasonStartText('2027-03-31T06:30:00.000Z'), '3월 31일 15:30');
});

test('the entry is asked only while a season runs and the server says it is still open', () => {
  assert.equal(isSeasonEntryRequired(active({ me: notEntered })), true);
  assert.equal(isSeasonEntryRequired(active()), false);
  assert.equal(isSeasonEntryRequired(active({ state: 'settling', me: notEntered })), false);
  assert.equal(isSeasonEntryRequired(inactive), false);
  assert.equal(isSeasonEntryRequired(undefined), false);
  assert.equal(standingNote(notEntered), '참여 방법을 선택하면 순위에 포함돼요.');
});

test('an entry whose answer was lost is asked again; an entry made elsewhere and a refusal are final', () => {
  assert.equal(classifyEntryFailure({ isAxiosError: true, code: 'ECONNABORTED', request: {} }), 'uncertain');
  assert.equal(classifyEntryFailure(refusal(500, 'INTERNAL_SERVER_ERROR')), 'uncertain');
  assert.equal(classifyEntryFailure(refusal(409, 'GENERAL_SEASON_ALREADY_ENTERED')), 'entered');
  assert.equal(classifyEntryFailure(refusal(409, 'GENERAL_SEASON_ENTRY_UNAVAILABLE', { reason: 'VALUATION_UNAVAILABLE' })), 'refused');
  const texts = ['VALUATION_UNAVAILABLE', 'PREVIOUS_SEASON_PENDING', 'SEASON_NOT_ACTIVE', 'TRADING_ACCOUNT_NOT_ACTIVE', 'SOMETHING_NEW']
    .map((reason) => entryRefusalText(refusal(409, 'GENERAL_SEASON_ENTRY_UNAVAILABLE', { reason })) ?? '');
  assert.match(texts[0], /시세나 환율을 확인할 수 없어.*자산은 그대로/u);
  assert.match(texts[1], /지난 시즌 마감 자산을 아직 확인/u);
  assert.match(texts[2], /이 시즌은 끝났거나/u);
  assert.match(texts[3], /정지된 계정/u);
  // No raw code ever reaches the screen.
  for (const text of texts) assert.doesNotMatch(text, /[A-Z_]{5,}/u);
  assert.equal(entryRefusalText(refusal(409, 'GENERAL_SEASON_ALREADY_ENTERED')), '이미 참여 방법을 선택한 시즌입니다.');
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
  assert.match(resetBlockNote({ available: false, reason: 'ENTRY_REQUIRED' }) ?? '', /참여 방법을 먼저 선택/u);
  assert.match(resetBlockNote({ available: false, reason: 'TRANSITION_PENDING' }) ?? '', /지난 시즌 결과를 확인/u);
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
  // Settling: fast right after the end, then at the ordinary pace however long it takes.
  assert.equal(generalSeasonPollMs(active({ state: 'settling' }), at(END) + 10 * 60_000), 15_000);
  assert.equal(generalSeasonPollMs(active({ state: 'settling' }), at(END) + 40 * 60_000), 60_000);
  assert.equal(generalSeasonPollMs(active({ previous: previous('settling') }), at(START) + 10 * 60_000), 15_000);
  assert.equal(generalSeasonPollMs(active({ previous: previous('settling') }), mid), 60_000);
  assert.equal(generalSeasonPollMs(active({ previous: previous('settled') }), at(START) + 10 * 60_000), 60_000);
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
  // The first entry, confirmed here or on another device.
  assert.deepEqual(generalSeasonChange(active({ me: notEntered }), active({ me: me({ baselineAt: '2027-01-20T00:00:00.000Z' }) })), { assets: false, season: true });
  assert.deepEqual(generalSeasonChange(active({ me: notEntered }), active({ me: me({ baselineReason: 'transition_reset' }) })), { assets: true, season: true });
  assert.deepEqual(generalSeasonChange(active(), active({ state: 'settling', me: me({ state: 'preparing', baselineAt: null }) })), { assets: false, season: true });
});

test('a settlement that finishes refreshes the results although the running season stays the same', () => {
  const settled = (seasonId: string, settledAt: string) => ({ latestSettled: { seasonId, settledAt } });
  const before = active({ me: notEntered, previous: previous('settling') });
  assert.deepEqual(generalSeasonChange(before, active({ me: notEntered, previous: previous('settled') })), { assets: false, season: true });
  // An older season that settles late is not the previous one: only its settlement tells.
  assert.deepEqual(generalSeasonChange(active(), active(settled('s-1', '2027-01-03T00:00:00.000Z'))), { assets: false, season: true });
  assert.deepEqual(generalSeasonChange(active(settled('s-1', '2027-01-03T00:00:00.000Z')), active(settled('s0', '2027-01-04T00:00:00.000Z'))), { assets: false, season: true });
  // The same answer again starts nothing.
  assert.deepEqual(generalSeasonChange(active(settled('s0', '2027-01-04T00:00:00.000Z')), active(settled('s0', '2027-01-04T00:00:00.000Z'))), { assets: false, season: false });
});
