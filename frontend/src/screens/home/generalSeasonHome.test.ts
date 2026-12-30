import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';

const require = createRequire(import.meta.url);
const { setup, account, flush, act } = require('../../../test/homeDiscoveryHarness.cjs');
const { active, entryRequired, upcoming, nextSeason, INACTIVE, PREPARING, RANKED, RESET, SEASON_1, SEASON_2 } = require('../../../test/generalSeasonHarness.cjs');

/** Home of a general account around its season: the row, the tier, 보상 → 초기화, and the first entry. */
const strings = (node: any): string[] =>
  node.children.flatMap((child: any) => (typeof child === 'string' ? [child] : strings(child)));
async function home(t: TestContext, generalSeason: unknown, mode = 'general') {
  const h = setup(mode, 0, 'home', { generalSeason, queryDefaults: { staleTime: 0 } });
  t.after(h.close); await flush();
  h.header = () => h.headerOptions.at(-1).headerRight?.()?.props;
  h.sheet = (name: string) => h.renderer.root.findAll((node: any) => node.type === name)[0];
  h.shown = (name: string) => h.sheet(name)?.props.visible === true;
  h.has = (id: string) => h.node(id) !== undefined;
  h.text = (id: string) => { const node = h.node(id); return node === undefined ? '' : strings(node).join(''); };
  h.label = (id: string) => h.node(id)?.props.accessibilityLabel;
  h.count = (section: string) => h.requests.filter((request: any) => request.section === section).length;
  h.answer = async (current: unknown) => {
    h.generalSeason = current;
    await act(async () => { await h.client.refetchQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.current(h.account.id) }); });
    await flush();
  };
  return h;
}

describe('general home without a season', () => {
  it('is the home of before the feature: 보상, no season row, no tier', async (t) => {
    const h = await home(t, INACTIVE);
    assert.deepEqual([h.header().mode, h.header().action], ['general', 'reward']);
    for (const id of ['home-general-season', 'home-tier-name']) assert.equal(h.has(id), false, id);
    assert.equal(h.sheet('GeneralRewardSheet') !== undefined, true);
    assert.equal(h.sheet('SeasonResetSheet') === undefined, true);
    assert.equal(h.navigation.length, 0);
    assert.equal(h.count('ranking'), 0);
  });

  it('season and beginner accounts never read a general season', async (t) => {
    for (const mode of ['season', 'beginner']) {
      const h = await home(t, active(), mode);
      assert.equal(h.count('generalSeason'), 0, mode);
      assert.equal(h.has('home-general-season'), false, mode);
      assert.equal(h.sheet('SeasonResetSheet') === undefined, true, mode);
    }
  });

  it('a failed season read keeps the usual home; until the first answer neither 보상 nor 초기화 is offered', async (t) => {
    const failed = await home(t, new Error('Network Error'));
    assert.equal(failed.header().action, 'reward');
    assert.equal(failed.has('home-general-season'), false);
    const waiting = setup('general', 0, 'home', { generalSeason: active(), beforeRead: ({ section }: any) => section === 'generalSeason' ? new Promise(() => undefined) : undefined });
    t.after(waiting.close); await flush();
    assert.equal(waiting.headerOptions.at(-1).headerRight().props.action === null, true);
  });
});

describe('general home in a season', () => {
  it('shows the period, my rank and the 시즌 수익률 in one row that opens the ranking, and my tier', async (t) => {
    const h = await home(t, active());
    assert.equal(h.text('home-general-season-name'), '2027 시즌 1');
    // The end is exclusive: the last day is the one before it.
    assert.equal(h.text('home-general-season-period'), '2027.01.02 ~ 2027.03.31');
    assert.equal(h.text('home-general-season-rank'), '3위 / 1,240명');
    assert.equal(h.text('home-general-season-rate'), '시즌 수익률 +10%');
    assert.match(h.label('home-general-season-current'), /2027 시즌 1.*3위, 참가자 1240명, 시즌 수익률 \+10%, 랭킹 보기/u);
    await h.press('home-general-season-current');
    assert.equal(JSON.stringify(h.navigation), JSON.stringify([['MainTabs', { screen: 'CommunityTab', params: { screen: 'Community', params: { section: 'ranking' }, pop: true } }]]));
    assert.equal(h.count('ranking'), 0, 'season mode’s ranking is never asked');
  });

  it('초기화 takes 보상’s place and opens the reset sheet; the ad sheet is gone', async (t) => {
    const h = await home(t, active());
    assert.equal(h.header().action, 'reset');
    assert.equal(h.sheet('GeneralRewardSheet') === undefined, true);
    assert.equal(h.shown('SeasonResetSheet'), false);
    act(() => h.header().onReward()); await flush();
    assert.equal(h.shown('SeasonResetSheet'), true);
    assert.equal(h.sheet('SeasonResetSheet').props.accountId, 'general');
    // Another tab or account closes it, and nothing reopens by itself.
    await h.setFocused(false); await h.setFocused(true);
    assert.equal(h.shown('SeasonResetSheet'), false);
    act(() => h.header().onReward()); await flush();
    await h.switch(account('season'));
    assert.equal(h.sheet('SeasonResetSheet') === undefined, true);
    await h.switch(account('general'));
    assert.equal(h.shown('SeasonResetSheet'), false);
  });

  it('a rank still being prepared, or an excluded account, says so without a figure', async (t) => {
    const h = await home(t, active({ me: PREPARING }));
    assert.equal(h.has('home-general-season-rank'), false);
    assert.equal(h.text('home-general-season-note'), '순위를 집계하고 있어요.');
    await h.answer(active({ me: { ...PREPARING, state: 'unranked', reason: 'BASELINE_NOT_POSITIVE' } }));
    assert.equal(h.text('home-general-season-note'), '시작 자산이 0원 이하라 순위에서 빠졌어요.');
  });

  it('the season starts while Home is open: the row, tier and 초기화 appear without a restart', async (t) => {
    const h = await home(t, upcoming());
    assert.equal(h.header().action, 'reward');
    assert.equal(h.has('home-general-season-current'), false);
    // The ad sheet is open at the start: it stays until closed, then 초기화 is what the button opens.
    act(() => h.header().onReward()); await flush();
    await h.answer(active());
    assert.equal(h.has('home-general-season-current'), true);
    assert.deepEqual([h.shown('GeneralRewardSheet'), h.shown('SeasonResetSheet'), h.header().action], [true, false, 'reset']);
    act(() => h.sheet('GeneralRewardSheet').props.onClose()); await flush();
    assert.equal(h.sheet('GeneralRewardSheet') === undefined, true);
    act(() => h.header().onReward()); await flush();
    assert.equal(h.shown('SeasonResetSheet'), true);
  });

  it('while results settle and between seasons there is no reset and the ad top-up does not come back', async (t) => {
    const settling = { ...PREPARING, reason: 'SEASON_SETTLING' };
    const h = await home(t, active({ state: 'settling', season: { ...SEASON_1, status: 'ended' }, me: settling, reset: null }));
    assert.equal(h.text('home-general-season-note'), '시즌 결과를 집계하고 있어요.');
    assert.equal(h.header().action === null, true);
    await h.answer({ ...INACTIVE, adFundingClosed: true });
    assert.equal(h.has('home-general-season'), false);
    assert.equal(h.header().action === null, true);
    assert.equal(h.sheet('GeneralRewardSheet') === undefined && h.sheet('SeasonResetSheet') === undefined, true);
  });

  it('a used reset still opens the sheet, which says why', async (t) => {
    const h = await home(t, active({ reset: { ...RESET, used: 1, remaining: 0, available: false, reason: 'RESET_ALREADY_USED' } }));
    assert.equal(h.header().action, 'reset');
    act(() => h.header().onReward()); await flush();
    assert.equal(h.sheet('SeasonResetSheet').props.current.reset.remaining, 0);
  });

  it('keeps Home portfolio total independent from ranking total and refreshes on focus only when invalidated or failed', async (t) => {
    const h = await home(t, active({ me: { ...RANKED, rank: 3, participantCount: 10, tier: 'platinum', totalAssetKrw: '10001751.00000000' } }));
    // Home keeps its own portfolio valuation (never replaced by ranking's totalAssetKrw).
    assert.equal(h.text('home-general-season-rank'), '3위 / 10명');
    assert.equal(h.text('home-asset-hero-total') === '10,001,751원', false);
    const readsFresh = h.count('generalSeason');
    // Rapid tab return while fresh sends zero extra /current requests.
    await h.setFocused(false); await h.setFocused(true);
    assert.equal(h.count('generalSeason'), readsFresh);
    // Once invalidated (e.g. after a transient sync failure), returning to Home refreshes /current once.
    h.generalSeason = active({ me: { ...RANKED, rank: 2, participantCount: 10, tier: 'diamond', rankingCapturedAt: '2027-01-05T03:05:00.000Z' } });
    await h.client.invalidateQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.current(h.account.id), refetchType: 'none' });
    await h.setFocused(false); await h.setFocused(true);
    assert.equal(h.count('generalSeason'), readsFresh + 1);
    assert.equal(h.text('home-general-season-rank'), '2위 / 10명');
  });
});

describe('the next season on Home', () => {
  it('is announced with its name and start, and offers nothing to choose', async (t) => {
    const h = await home(t, active({ next: nextSeason() }));
    assert.match(h.text('home-general-season-next'), /^2027 시즌 2\d+월 \d+일 \d\d:\d\d 시작$/u);
    assert.equal(h.node('home-general-season-next').props.onPress === undefined, true);
    const first = await home(t, upcoming());
    assert.equal(first.text('home-general-season-next'), '2027 시즌 11월 2일 시작');
    assert.equal(first.node('home-general-season-next').props.onPress === undefined, true);
    for (const shown of [h, first]) assert.doesNotMatch(shown.text('home-general-season'), /이어가기|초기화|선택|변경/u);
    // Announcing it opens nothing.
    await settle();
    assert.equal(first.navigation.length, 0);
  });

  it('stays off Home while it is far away', async (t) => {
    const h = await home(t, active({ me: RANKED, next: { season: { ...SEASON_2, startAt: '2099-01-01T00:00:00.000Z', endAt: '2099-04-01T00:00:00.000Z' } } }));
    assert.equal(h.has('home-general-season-next'), false);
  });
});

/** Longer than the pause before 새 시즌 참여 opens by itself. */
const settle = async () => { await act(async () => { await new Promise((done) => setTimeout(done, 420)); }); await flush(); };
const ENTRY = JSON.stringify(['GeneralSeasonEntry']);
const opened = (h: any) => h.navigation.filter((call: unknown) => JSON.stringify(call) === ENTRY).length;

describe('새 시즌 참여 from Home', () => {
  it('opens by itself once, is not decided by seeing it, and the season row opens it again', async (t) => {
    const h = await home(t, entryRequired());
    await settle();
    assert.equal(opened(h), 1);
    // Left without a choice: Home is usable, says so, and does not open it over and over.
    await h.setFocused(false); await h.setFocused(true); await settle();
    assert.equal(opened(h), 1);
    assert.equal(h.text('home-general-season-note'), '참여 방법을 선택하면 순위에 포함돼요.');
    assert.equal(h.has('home-general-season-rank'), false);
    assert.match(h.label('home-general-season-current'), /참여 방법 선택하기$/u);
    await h.press('home-general-season-current');
    assert.equal(opened(h), 2);
    assert.equal(h.requests.some((request: any) => /entry/u.test(request.section ?? '')), false);
  });

  it('is offered again each time general mode is entered, and never in another mode', async (t) => {
    const h = await home(t, entryRequired());
    await settle();
    await h.switch(account('season')); await settle();
    assert.equal(opened(h), 1);
    await h.switch(account('general')); await settle();
    assert.equal(opened(h), 2);
    for (const mode of ['season', 'beginner']) {
      const other = await home(t, entryRequired(), mode);
      await settle();
      assert.equal(opened(other), 0, mode);
    }
  });

  it('a season that starts while Home is open offers it; one already entered never does', async (t) => {
    const h = await home(t, upcoming());
    await settle();
    assert.equal(opened(h), 0);
    await h.answer(entryRequired()); await settle();
    assert.equal(opened(h), 1);
    const entered = await home(t, active());
    await settle();
    assert.equal(opened(entered), 0);
    // The next season, straight after, is a new choice.
    await entered.answer(entryRequired({ season: { ...SEASON_2, status: 'active' } })); await settle();
    assert.equal(opened(entered), 1);
  });

  it('waits while another screen is in front or a sheet is open on Home', async (t) => {
    const h = await home(t, upcoming());
    act(() => h.header().onReward()); await flush();
    await h.answer(entryRequired()); await settle();
    assert.equal(opened(h), 0);
    act(() => h.sheet('GeneralRewardSheet').props.onClose()); await flush();
    await h.setFocused(false); await settle();
    assert.equal(opened(h), 0);
    await h.setFocused(true); await settle();
    assert.equal(opened(h), 1);
  });

  it('초기화 stays in the header; its sheet says the entry comes first', async (t) => {
    const h = await home(t, entryRequired());
    assert.equal(h.header().action, 'reset');
    act(() => h.header().onReward()); await flush();
    assert.equal(h.sheet('SeasonResetSheet').props.current.reset.reason, 'ENTRY_REQUIRED');
  });
});
