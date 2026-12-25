import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';

const require = createRequire(import.meta.url);
const { setup, account, flush, act } = require('../../../test/homeDiscoveryHarness.cjs');
const { active, upcoming, nextSeason, INACTIVE, PREPARING, RANKED, RESET, SEASON_1 } = require('../../../test/generalSeasonHarness.cjs');

/** Home of a general account around its season: the row, the tier, 보상 → 초기화, and the choice. */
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
    assert.equal(h.sheet('SeasonResetSheet') === undefined && h.sheet('SeasonChoiceSheet') === undefined, true);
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
});

describe('다음 시즌 시작 방법 on Home', () => {
  it('nothing opens by itself; the row opens the sheet and shows a stored choice', async (t) => {
    const h = await home(t, active({ next: nextSeason() }));
    assert.equal(h.shown('SeasonChoiceSheet'), false);
    assert.equal(h.text('home-general-season-choice'), '4월 1일 시작 · 선택하지 않으면 자산 이어가기');
    await h.press('home-general-season-next');
    assert.equal(h.shown('SeasonChoiceSheet'), true);
    act(() => h.sheet('SeasonChoiceSheet').props.onClose()); await flush();
    await h.answer(active({ next: nextSeason({ choice: 'reset', chosenAt: '2027-03-20T00:00:00.000Z' }) }));
    assert.equal(h.text('home-general-season-choice'), '4월 1일 시작 · 자산 초기화');
    assert.match(h.text('home-general-season-next'), /변경/u);
  });

  it('before the first season its members can choose too; a season whose choice is not open yet is only announced', async (t) => {
    const h = await home(t, upcoming());
    assert.match(h.text('home-general-season-next'), /2027 시즌 1 시작 방법1월 2일 시작/u);
    await h.press('home-general-season-next');
    assert.equal(h.shown('SeasonChoiceSheet'), true);
    // The period closes while the sheet is open: the sheet leaves with it.
    await h.answer(upcoming({ next: nextSeason({ season: { ...SEASON_1, status: 'upcoming' }, choiceOpen: false }) }));
    assert.equal(h.sheet('SeasonChoiceSheet') === undefined, true);
    assert.equal(h.text('home-general-season-next'), '2027 시즌 11월 2일 시작');
    assert.equal(h.node('home-general-season-next').props.onPress === undefined, true);
  });

  it('during a season, the next one stays off Home until its choice opens', async (t) => {
    const h = await home(t, active({ me: RANKED, next: nextSeason({ choiceOpen: false }) }));
    assert.equal(h.has('home-general-season-next'), false);
  });
});
