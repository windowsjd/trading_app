import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { generalSeasonHarness, sheetMocks, active, entryRequired, React } = require('../../../test/generalSeasonHarness.cjs');
const { rewardSheetHarness } = require('../../../test/rewardSheetHarness.cjs');
const { item, list } = require('../../../test/friendLeagueHarness.cjs');

/**
 * 23: the reset's last question over the real list hook. Three places ask it:
 * the season's free reset, 새 시즌 참여 with 초기화 (05), and the ad reset.
 */
const MINE = (id: string) => [
  item({ leagueId: 'league-1', name: '주식 처음방', tradingAccountId: id, daysLeft: 5, rank: 3, returnRate: '-12.40' }),
  item({ leagueId: 'league-2', name: '대학 동기 리그', tradingAccountId: id, daysLeft: 0, rank: null, returnRate: null }),
  item({ leagueId: 'league-3', name: '초보방', tradingAccountId: 'beginner-account', returnRate: '1.00' }),
  item({ leagueId: 'league-4', name: '쉬는 방', tradingAccountId: id, status: 'paused', daysLeft: null, rank: null, returnRate: null }),
];
const UNKNOWN = '참가 중인 친구 리그가 있다면 수익률은 초기화되지 않아요.';
const BOX = '친구 리그 수익률은 초기화되지 않아요이 계좌로 참가 중인 리그는 지금 수익률에서 그대로 이어져요.주식 처음방5일 남음, 3위-12.4%대학 동기 리그오늘 마감, 거래 전';
type Leagues = unknown[] | Error | Promise<unknown>;
const leagueApi = (leagues: () => Leagues) => ({
  '../../features/friendLeague/api': { getLeagues: async () => { const value = await leagues(); if (value instanceof Error) throw value; return list(value); } },
  '../../features/me/api': { getMe: async () => ({ id: 'user-1' }) },
});
const settle = (h: any) => h.flush(20);

const PLACES = {
  '시즌 무료 초기화': async (t: TestContext, leagues: () => Leagues) => {
    const h = generalSeasonHarness({ current: active() });
    t.after(h.close);
    const path = '/trading-accounts/general-account/season-reset';
    h.answers[`POST ${path}`] = { tradingAccountId: 'general-account', duplicate: false, resetId: 'reset-1', seasonId: 'gs-1', sequence: 1, resetAt: '2027-02-01T00:00:00.000Z', totalAssetKrw: '10000000.00000000', remaining: 0 };
    const Sheet = h.load('src/screens/home/SeasonResetSheet.tsx', { ...sheetMocks, ...leagueApi(leagues) }).default;
    await h.start(() => React.createElement(Sheet, { visible: true, accountId: 'general-account', current: h.current, onClose: () => undefined }));
    return { h, first: () => h.text(), ask: () => h.press('season-reset-start'), words: () => h.text('season-reset-confirm'), run: async () => { await h.press('season-reset-run'); return h.sent('POST', path).length; } };
  },
  '시즌 참여의 초기화': async (t: TestContext, leagues: () => Leagues) => {
    const h = generalSeasonHarness({ current: entryRequired() });
    t.after(h.close);
    const entered: string[] = [];
    const Choice = h.load('src/screens/season/SeasonEntryChoice.tsx', {
      ...sheetMocks, ...leagueApi(leagues),
      '../../features/tradingAccount/api': { getTradingAccountPortfolio: () => new Promise(() => undefined), getTradingAccountWallets: () => new Promise(() => undefined) },
      '../asset/PendingOrders': { __esModule: true, default: () => null },
      '../home/HomeHoldings': { __esModule: true, default: () => null, useHomeHoldings: () => null },
    }).default;
    await h.start(() => React.createElement(Choice, { accountId: 'general-account', offer: { resetAvailable: true, resetReason: null, targetKrwBalance: '10000000.00000000' }, settledBefore: true, sent: null, answer: null,
      onBack: () => undefined, onEnter: (choice: string) => entered.push(choice), onRecheck: () => undefined, onPick: () => undefined }));
    return { h, first: () => h.text(), ask: async () => { await h.press('season-entry-reset'); await h.press('season-entry-next'); await h.flush(110); }, words: () => h.text('season-entry-reset-sheet'),
      run: async () => { await h.press('season-entry-reset-run'); return entered.length; } };
  },
  '광고 초기화': async (t: TestContext, leagues: () => Leagues) => {
    const h = rewardSheetHarness({ mocks: leagueApi(leagues) });
    t.after(h.close);
    await h.start();
    const inner = (id: string) => { const read = (node: any): string => node.children.map((child: any) => (typeof child === 'string' ? child : read(child))).join(''); return read(h.node(id)); };
    return { h, first: () => h.text(), ask: () => h.press('reward-reset-start'), words: () => inner('reward-reset-confirm'), run: async () => { await h.press('reward-reset-run'); return h.sessions.length; } };
  },
};
const ACCOUNT = { '시즌 무료 초기화': 'general-account', '시즌 참여의 초기화': 'general-account', '광고 초기화': 'G' } as const;

for (const [name, place] of Object.entries(PLACES)) {
  describe(`23 친구 리그 안내: ${name}`, () => {
    it('the last question says which leagues of this account go on, and from what', async (t) => {
      const { h, first, ask, words } = await place(t, () => MINE(ACCOUNT[name as keyof typeof ACCOUNT]));
      await settle(h);
      assert.doesNotMatch(first(), /친구 리그/u, 'only the last question says it');
      await ask();
      const text = words();
      assert.equal(text.includes(BOX), true, text);
      assert.doesNotMatch(text, /초보방|쉬는 방/u, 'another account’s league and one without a round are not touched by it');
      // Between the words and the buttons, read as one line each.
      assert.match(text, new RegExp(`(되돌릴 수 없어요|무료 초기화 1회|되돌리기 어렵습니다\\.).*${BOX.slice(0, 20)}`, 'su'));
      assert.deepEqual(h.renderer.root.findAll((node: any) => typeof node.type === 'string' && /^league-reset-league/u.test(node.props.testID ?? '')).map((node: any) => node.props.accessibilityLabel),
        ['주식 처음방, 5일 남음, 3위, 수익률 -12.4%', '대학 동기 리그, 오늘 마감, 거래 전']);
    });

    it('unknown leagues are mentioned in one sentence and never hold the reset up', async (t) => {
      for (const leagues of [() => new Error('offline'), () => new Promise(() => undefined)]) {
        const { h, ask, words, run } = await place(t, leagues);
        await settle(h);
        await ask();
        assert.equal(words().includes(UNKNOWN), true);
        assert.equal(await run(), 1, 'the reset is sent all the same');
      }
    });

    it('without a league of this account nothing is said', async (t) => {
      const { h, ask, words } = await place(t, () => MINE('another-account'));
      await settle(h);
      await ask();
      assert.doesNotMatch(words(), /친구 리그|리그/u);
    });
  });
}
