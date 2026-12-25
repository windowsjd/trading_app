import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { generalSeasonHarness, sheetMocks, active, coded, RESET, React, act } = require('../../../test/generalSeasonHarness.cjs');

/**
 * 계정 초기화 (무료 1회): the real sheet, API module and cache over a fixture
 * server. Small values only: request bodies, texts and states.
 */
const PATH = '/trading-accounts/general-account/season-reset';
const DONE = { tradingAccountId: 'general-account', duplicate: false, resetId: 'reset-1', seasonId: 'gs-1', sequence: 1,
  resetAt: '2027-02-01T00:00:00.000Z', totalAssetKrw: '10000000.00000000', remaining: 0 };

async function open(t: TestContext, current: unknown = active()) {
  const h = generalSeasonHarness({ current });
  t.after(h.close);
  const Sheet = h.load('src/screens/home/SeasonResetSheet.tsx', sheetMocks).default;
  h.visible = true; h.closed = 0;
  await h.start(() => React.createElement(Sheet, { visible: h.visible, accountId: 'general-account', current: h.current,
    onClose: () => { h.closed += 1; } }));
  h.sheet = () => h.node('season-reset-sheet');
  h.posts = () => h.sent('POST', PATH);
  return h;
}

describe('계정 초기화 sheet', () => {
  it('lists what is reset and what stays, then asks once more: one tap never resets', async (t) => {
    const h = await open(t);
    const text = h.text('season-reset-sheet');
    assert.equal(h.text('season-reset-remaining'), '이번 시즌 무료 초기화 1회 남음');
    for (const part of ['시작 자산1,000만 원', '보유종목·선물 포지션모두 정리', '미체결·조건 주문모두 취소', '개인·시즌 수익률0%부터', '거래 기록·지난 시즌 결과그대로 보존'])
      assert.equal(text.includes(part), true, part);
    assert.doesNotMatch(text, /결제|유료|5,000|광고|보상/u, 'no paid reset, price or ad');
    await h.press('season-reset-start');
    assert.equal(h.posts().length, 0, 'the first tap only opens the confirmation');
    assert.match(h.text('season-reset-confirm'), /정말 초기화할까요\?.*모두 사라지고 1,000만 원으로 바뀌어요\. 되돌릴 수 없어요\./u);
    await h.press('season-reset-cancel');
    assert.equal(h.has('season-reset-remaining'), true);
    assert.equal(h.posts().length, 0);
  });

  it('a confirmed reset names its season, refreshes every money view and the season, and says it is done', async (t) => {
    const h = await open(t);
    h.answers[`POST ${PATH}`] = DONE;
    await h.press('season-reset-start'); await h.press('season-reset-run');
    assert.equal(h.posts().length, 1);
    const { body } = h.posts()[0];
    assert.deepEqual(Object.keys(body).sort(), ['idempotencyKey', 'seasonId']);
    assert.equal(body.seasonId, 'gs-1');
    assert.match(body.idempotencyKey, /^season_reset/u);
    assert.match(h.text('season-reset-done'), /계정을 초기화했어요\.1,000만 원으로 다시 시작해요/u);
    for (const key of ['tradingAccount/wallets/general-account', 'tradingAccount/portfolio/general-account',
      'tradingAccount/positions/general-account', 'tradingAccount/generalSeason/general-account'])
      assert.equal(h.invalidations.some((read: string) => read.startsWith(key)), true, key);
    await h.press('season-reset-close');
    assert.equal(h.closed, 1);
  });

  it('two taps before the next render send one command, and the sheet cannot be closed while it runs', async (t) => {
    const h = await open(t);
    let finish: (value: unknown) => void = () => undefined;
    h.answers[`POST ${PATH}`] = () => new Promise((done) => { finish = done; });
    await h.press('season-reset-start');
    const run = h.node('season-reset-run').props.onPress;
    await act(async () => { run(); run(); });
    await h.flush();
    assert.equal(h.posts().length, 1);
    assert.equal(h.node('season-reset-run').props.state, 'loading');
    assert.equal(h.sheet().props.dismissible, false);
    await act(async () => h.sheet().props.onClose());
    assert.equal(h.closed, 0);
    finish(DONE); await h.flush();
    assert.equal(h.has('season-reset-done'), true);
  });

  it('an answer that never came is asked again with the same key, never a second reset', async (t) => {
    const h = await open(t);
    let calls = 0;
    h.answers[`POST ${PATH}`] = () => { calls += 1; return calls === 1 ? new Error('Network Error') : calls === 2 ? coded(503, 'SERVICE_UNAVAILABLE') : { ...DONE, duplicate: true }; };
    await h.press('season-reset-start'); await h.press('season-reset-run');
    assert.match(h.text('season-reset-uncertain'), /결과를 확인하지 못했어요\..*두 번 초기화되지 않아요/u);
    // Another tab and back: the unanswered attempt is still the one being asked about.
    h.visible = false; await h.update(); h.visible = true; await h.update();
    assert.equal(h.has('season-reset-uncertain'), true);
    await h.press('season-reset-recheck');
    assert.equal(h.has('season-reset-uncertain'), true, 'a server failure is not an answer either');
    await h.press('season-reset-recheck');
    assert.equal(h.has('season-reset-done'), true);
    assert.equal(h.posts().length, 3);
    assert.equal(new Set(h.posts().map((request: any) => JSON.stringify(request.body))).size, 1);
  });

  it('a refusal says nothing was reset or spent, in the server’s reason', async (t) => {
    const h = await open(t);
    h.answers[`POST ${PATH}`] = coded(409, 'GENERAL_SEASON_RESET_UNAVAILABLE', { reason: 'TRANSITION_PENDING' });
    await h.press('season-reset-start'); await h.press('season-reset-run');
    assert.match(h.text('season-reset-refused'), /초기화하지 못했어요\. 자산과 무료 횟수는 그대로예요\.지난 시즌 결과를 확인하고 있어요/u);
    assert.equal(h.text('season-reset-remaining'), '이번 시즌 무료 초기화 1회 남음');
    assert.equal(h.invalidations.some((read: string) => read.startsWith('tradingAccount/generalSeason/general-account')), true, 'the count is read again');
  });

  it('a used reset, a suspended account and a missing season leave the button disabled with the reason', async (t) => {
    const h = await open(t, active({ reset: { ...RESET, used: 1, remaining: 0, available: false, reason: 'RESET_ALREADY_USED' } }));
    assert.equal(h.text('season-reset-remaining'), '이번 시즌 무료 초기화 0회 남음');
    assert.match(h.text('season-reset-blocked'), /이미 사용했어요\. 다음 시즌에 1회가 새로 생겨요/u);
    assert.equal(h.node('season-reset-start').props.state, 'disabled');
    h.current = active({ reset: { ...RESET, available: false, reason: 'TRADING_ACCOUNT_NOT_ACTIVE' } }); await h.update();
    assert.match(h.text('season-reset-blocked'), /정지된 계정/u);
    h.current = null; await h.update();
    assert.equal(h.node('season-reset-start').props.state, 'disabled');
    assert.equal(h.posts().length, 0);
  });

  it('closing starts the next opening from the list again; a different sign-in never draws the old answer', async (t) => {
    const h = await open(t);
    await h.press('season-reset-start');
    h.visible = false; await h.update(); h.visible = true; await h.update();
    assert.equal(h.has('season-reset-confirm'), false);
    h.answers[`POST ${PATH}`] = async () => { h.generation += 1; return DONE; };
    await h.press('season-reset-start'); await h.press('season-reset-run');
    assert.equal(h.has('season-reset-done'), false);
  });
});
