import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const { futuresHarness, closedTrade, deferred } = require('../../../test/futuresHarness.cjs');
const { getQuestGuideFacts, setQuestGuideCommandSink } = require('../../features/quest/questGuideBridge.ts');

/** 16 선물 종료 완료 (2027-01-01): the member's own close, with the server's figures. */
const words = (node: any) => [node?.props.children].flat(Infinity)
  .filter((part: unknown) => typeof part === 'string' || typeof part === 'number').join('');
const text = (node: any) => node ? node.findAll((n: any) => n.type === 'Text').map(words).join(' ') : '';
// Open = the sheet takes touches; this harness's motion never ends, so a closed one stays drawn without them.
const isOpen = (h: any, id = 'futures-closed') => h.node(id)?.props.pointerEvents === 'auto';
const color = (h: any, id: string) => Object.assign({}, ...[h.node(id).props.style].flat()).color;

async function closing(t: any, { ratio, ...options }: Record<string, any> = {}, prepare: (h: any) => void = () => {}) {
  const h = futuresHarness({ position: true, ...options });
  prepare(h);
  await h.start(); t.after(h.close);
  await h.view('positions');
  await h.press('futures-position-A:position-close');
  if (ratio) await h.press(`futures-close-amount-ratio-${ratio}`);
  await h.press('futures-close-submit');
  return h;
}

test('a whole close: what it was, the position’s result, and its rows as the server gave them', async (t) => {
  const h = await closing(t);
  assert.equal(isOpen(h), true);
  assert.deepEqual(h.resultReads, ['A:execution:execution-1']);
  assert.equal(words(h.node('futures-closed-title')), '포지션을 종료했어요');
  assert.equal(words(h.node('futures-closed-position')), 'BTCUSDT 무기한 · 롱 100x');
  assert.deepEqual([words(h.node('futures-closed-pnl')), words(h.node('futures-closed-rate'))], ['+$3.60', '+180.00%']);
  assert.equal(text(h.node('futures-closed-rows')),
    '종료 수량 2 BTC 진입가 $100.0 평균 청산가 $102.0 수수료 합계 $0.40 종료 시각 1월 5일 21:10');
  assert.equal(h.node('futures-closed-count') === undefined, true, 'one close needs no explanation');
  assert.equal(color(h, 'futures-closed-pnl'), color(h, 'futures-closed-rate'));
});

test('a part has its own title and result; a position closed in several goes says its figures are of all of them', async (t) => {
  const part = await closing(t, { ratio: 50 }, (h) => { h.tradeResult = () => closedTrade({ key: 'execution:execution-1', partial: { percent: '50.00000000' },
    realizedPnl: '-1.20000000', returnRate: '-60.00000000', closedQuantity: '1.00000000', closeCount: 1 }); });
  assert.equal(words(part.node('futures-closed-title')), '포지션 일부를 종료했어요');
  assert.deepEqual([words(part.node('futures-closed-pnl')), words(part.node('futures-closed-rate'))], ['-$1.20', '-60.00%']);
  assert.match(text(part.node('futures-closed-rows')), /^종료 수량 1 BTC/u);

  const last = await closing(t, {}, (h) => { h.tradeResult = () => closedTrade({ closeCount: 3 }); });
  assert.equal(words(last.node('futures-closed-count')), '3번에 나눠 종료한 결과를 모두 더했어요.');
});

test('while the result is read the close is already told; a failed read can be asked again', async (t) => {
  const gate = deferred();
  const h = await closing(t, {}, (held) => { held.resultGate = gate; held.resultFailure = new Error('offline'); });
  assert.equal(words(h.node('futures-closed-title')), '포지션을 종료했어요');
  assert.equal(h.node('futures-closed-loading') !== undefined, true);
  assert.equal(h.node('futures-closed-share').props.state, 'disabled');
  gate.resolve(); await h.flush();
  assert.match(text(h.node('futures-closed')), /종료는 완료됐어요\. 결과를 불러오지 못했으니/u);
  h.resultGate = null; h.resultFailure = null;
  await h.press('futures-closed-retry');
  assert.equal(words(h.node('futures-closed-pnl')), '+$3.60');
  assert.equal(h.requests.length, 1, 'reading again never closes again');
});

test('a result the server cannot prove shows no figure and shares nothing', async (t) => {
  const h = await closing(t, {}, (held) => { held.tradeResult = () => null; });
  assert.equal(words(h.node('futures-closed-unknown')), '종료는 완료됐어요. 손익은 거래 내역에서 확인해 주세요.');
  assert.deepEqual([h.node('futures-closed-pnl') === undefined, h.node('futures-closed-share').props.state], [true, 'disabled']);
});

test('확인 closes it; 거래 내역 opens this account’s futures records', async (t) => {
  const h = await closing(t);
  await h.press('futures-closed-done');
  assert.equal(isOpen(h), false);
  assert.deepEqual(h.navigation, []);
  const history = await closing(t);
  await history.press('futures-closed-history');
  assert.equal(isOpen(history), false);
  assert.deepEqual(history.navigation, [['TradeHistory', { accountId: 'A', market: 'futures' }]]);
});

test('공유하기 opens the 수익 공유 of this trade in its place; closing that returns here; a room that got it leaves neither', async (t) => {
  const h = await closing(t, {}, (held) => { held.leagues = [{ leagueId: 'league-1', name: '주식 처음방', tradingAccountId: 'A', status: 'active', isOwner: false, memberCount: 5, daysLeft: 5, rank: 2 }]; });
  await h.press('futures-closed-share');
  assert.deepEqual([isOpen(h), isOpen(h, 'trade-share-sheet')], [false, true]);
  assert.equal(words(h.node('trade-share-card-title')), 'BTCUSDT Perpetual');
  await h.press('trade-share-sheet-close');
  assert.deepEqual([isOpen(h), isOpen(h, 'trade-share-sheet')], [true, false]);
  await h.press('futures-closed-share');
  await h.press('trade-share-chat');
  await h.press('league-trade-send');
  assert.deepEqual(h.chatTrades.map(([leagueId, message]: any) => [leagueId, message.tradeKey]), [['league-1', 'futures:A:position']]);
  assert.deepEqual(['futures-closed', 'trade-share-sheet', 'league-trade'].filter((id) => isOpen(h, id)), []);
  assert.deepEqual(h.navigation, [['FriendLeague', { screen: 'LeagueChat', params: { leagueId: 'league-1' }, pop: true }]]);
});

test('the guide steps aside for it, and another account’s screen never shows it', async (t) => {
  const h = await closing(t);
  assert.equal(getQuestGuideFacts('futures')?.positionSheetOpen, true);
  h.accountId = h.routeAccountId = 'B';
  await h.update();
  assert.equal(isOpen(h), false);
});

test('a close a beginner quest asked for is its guide’s to review: this sheet stays away', async (t) => {
  const claimed: string[] = [];
  t.after(setQuestGuideCommandSink((command: any) => { claimed.push(command.operation); return true; }));
  const h = await closing(t);
  assert.deepEqual(claimed, ['close']);
  assert.deepEqual([h.node('futures-closed') === undefined, h.resultReads.length], [true, 0]);
  assert.equal(isOpen(h, 'futures-close-sheet'), false, 'its own sheet closed as before');
});
