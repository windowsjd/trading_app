import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const { tradeShareHarness, futuresTrade, spotTrade, league, deferred } = require('../../../test/tradeShareHarness.cjs');
const session = require(resolve('src/services/api/sessionOwnership.ts'));

const FUTURES = 'futures:lifetime-1';
const SPOT = 'spot:asset-samsung';
const card = (h: any, part: string) => h.words(`trade-share-card-${part}`);
const disabled = (h: any, id: string) => h.node(id)?.props.disabled === true;
const names = (h: any) => h.calls.map((call: any) => call.name).join(',');
const ROOM = league('league-1', '주식 처음방');
const refused = (code: string) => Object.assign(new Error(code), { response: { status: 409, data: { success: false, error: { code } } } });
const sent = (h: any) => h.messages.map(([, message]: any) => message);

async function opened(t: any, options: Record<string, unknown> = {}, key = FUTURES) {
  const h = tradeShareHarness(options);
  await h.start();
  t.after(h.close);
  await h.open(key);
  return h;
}

test('거래 완료 lists the pinned account\'s confirmed results, each with 공유', async (t) => {
  const h = tradeShareHarness();
  await h.start();
  t.after(h.close);
  assert.deepEqual(h.reads, ['season-1']);
  assert.equal(h.words(`completed-trade-${FUTURES}-name`), 'Bitcoin');
  assert.equal(h.words(`completed-trade-${FUTURES}-meta`), '2026-11-05 21:44:04 완료 · 10x');
  assert.equal(h.words(`completed-trade-${FUTURES}-result`), '실현 손익 +$152.34 · 수익률 +3.42%');
  assert.equal(h.words(`completed-trade-${SPOT}-name`), '삼성전자');
  assert.equal(h.words(`completed-trade-${SPOT}-result`), '실현 손익 -62,815원 · 수익률 -5.92%');
  assert.equal(h.has(`completed-trade-${SPOT}-share`), true);
  assert.equal(h.has('trade-share-body'), false, 'no sheet until 공유 is pressed');
});

test('a read about another account is never listed', async (t) => {
  const h = tradeShareHarness();
  h.answerAccountId = 'someone-else';
  await h.start();
  t.after(h.close);
  assert.equal(h.has(`completed-trade-${FUTURES}`), false);
});

test('the card: the member\'s own nickname and completion time, the design\'s contract and position lines, 수익금액 by default', async (t) => {
  const h = await opened(t);
  assert.equal(card(h, 'nickname'), 'User-923a3');
  assert.equal(card(h, 'time'), '2026-11-05 21:44:04');
  assert.equal(card(h, 'title'), 'BTCUSDT Perpetual');
  assert.equal(card(h, 'direction'), 'Long');
  assert.equal(card(h, 'leverage'), '10x');
  assert.equal(card(h, 'headline'), '+152.34');
  assert.equal(card(h, 'unit'), 'USD');
  assert.deepEqual([card(h, 'price-0-label'), card(h, 'price-0'), card(h, 'price-1-label'), card(h, 'price-1')],
    ['진입가', '80,958.27', '평균 청산가', '85,681.22']);
  assert.equal(card(h, 'brand'), '트레이딩 클래스');
  assert.equal(card(h, 'invite'), '가상트레이딩 리그에 참여해보세요!');
  assert.equal(h.node('trade-share-metric-amount').props['aria-selected'], true);
  const cardText = h.text(h.node('trade-share-card'));
  assert.equal(/모의투자|선물 모의|가상 트레이딩 ·/u.test(cardText), false, 'no extra category wording');
  assert.equal(cardText.includes('%'), false, '수익금액 shows no rate');
  // The member's own photo policy: no photo → the app's default avatar.
  const avatar = h.renderer.root.findAll((n: any) => n.type === 'ProfileAvatar')[0];
  assert.equal(avatar.props.profileImageUrl === null, true);
  // The image does not follow the system font size.
  const texts = h.node('trade-share-card').findAll((n: any) => n.type === 'Text');
  assert.equal(texts.length > 10 && texts.every((n: any) => n.props.allowFontScaling === false), true);
});

test('수익률 replaces the figure (never both); 수익금액 comes back the same', async (t) => {
  const h = await opened(t);
  await h.press('trade-share-metric-rate');
  assert.equal(card(h, 'headline'), '+3.42%');
  assert.equal(h.has('trade-share-card-unit'), false);
  assert.equal(h.text(h.node('trade-share-card')).includes('152.34'), false, '수익률 shows no amount');
  await h.press('trade-share-metric-amount');
  assert.equal(card(h, 'headline'), '+152.34');
  assert.equal(card(h, 'unit'), 'USD');
});

test('one saturated green for profit, red for a loss, neutral for zero; Long green, Short red', async (t) => {
  const color = (h: any, part: string) => h.node(`trade-share-card-${part}`).props.style.color;
  const profit = await opened(t);
  assert.equal(color(profit, 'headline'), '#14FA2A');
  assert.equal(color(profit, 'direction'), '#14FA2A');
  const loss = await opened(t, { trades: [spotTrade()] }, SPOT);
  assert.equal(card(loss, 'headline'), '-62,815');
  assert.equal(card(loss, 'unit'), '원', 'the trade\'s own currency, not the example\'s USDT');
  assert.equal(color(loss, 'headline'), '#FF3B4A');
  assert.deepEqual([card(loss, 'title'), card(loss, 'subtitle')], ['삼성전자', '005930']);
  assert.deepEqual([card(loss, 'price-0-label'), card(loss, 'price-1-label')], ['평균 매수가', '평균 매도가']);
  assert.equal(loss.has('trade-share-card-direction'), false);
  const zero = await opened(t, { trades: [futuresTrade({ realizedPnl: '0.00000000', returnRate: '0.00000000', direction: 'short' })] });
  assert.equal(card(zero, 'headline'), '0.00');
  assert.equal(color(zero, 'headline'), '#E8EDF7');
  assert.equal(color(zero, 'direction'), '#FF3B4A');
});

test('a trade without a return rate cannot select 수익률 and says why', async (t) => {
  const h = await opened(t, { trades: [futuresTrade({ returnRate: null })] });
  assert.equal(disabled(h, 'trade-share-metric-rate'), true);
  assert.match(h.words('trade-share-rate-unavailable') ?? '', /수익금액만 공유할 수 있어요/u);
  assert.equal(card(h, 'unit'), 'USD');
});

test('nothing can be shared or saved before every picture of the card is drawn', async (t) => {
  const h = tradeShareHarness();
  await h.start();
  t.after(h.close);
  await h.press(`completed-trade-${FUTURES}-share`);
  for (const id of ['trade-share-open', 'trade-share-save'])
    assert.equal(disabled(h, id), true, id);
  assert.equal(h.has('trade-share-preparing'), true);
  await h.loadPictures();
  assert.equal(disabled(h, 'trade-share-open'), false);
  assert.equal(h.has('trade-share-preparing'), false);
});

/** The sheet's actions, in order. */
const actions = (h: any) => h.renderer.root.findAll((n: any) => typeof n.type === 'string' && /^trade-share-(?:chat|open|save|target-.*)$/u.test(n.props.testID ?? ''))
  .map((n: any) => n.props.testID);

test('공유하기 and 이미지 저장 alone for a member in no league: no per-app buttons', async (t) => {
  const h = await opened(t);
  assert.deepEqual(actions(h), ['trade-share-open', 'trade-share-save']);
  assert.match(h.words('trade-share-footnote') ?? '', /^이미지는 이 기기에서만/u);
  assert.equal(h.text(h.node('trade-share-open')), '공유하기');
  assert.equal(h.text(h.node('trade-share-save')), '이미지 저장');
  const sheetText = h.text(h.node('trade-share-body'));
  assert.equal(/인스타그램 스토리|카카오톡|텔레그램|더보기/u.test(sheetText), false, 'no app names promise a direct share');
});

test('공유하기: the captured card goes to the system share sheet; nothing is said for a finished share', async (t) => {
  const h = await opened(t);
  await h.press('trade-share-open');
  assert.equal(names(h), 'capture,sheet');
  assert.equal(h.calls[0].target, 'trade-share-card', 'the card view on screen is what is captured');
  assert.equal(h.calls[1].image.uri, 'file:///cache/card-1.png');
  assert.equal(h.calls[1].args, 1, 'no app is preselected');
  assert.equal(h.status() === null, true);
});

test('a dismissed share sheet is not an error; a sheet that cannot open says so', async (t) => {
  const h = await opened(t);
  h.answers.sheet = 'cancelled';
  await h.press('trade-share-open');
  assert.equal(h.status() === null, true, 'a cancel shows no error');
  h.answers.sheet = 'failed';
  await h.press('trade-share-open');
  assert.equal(h.status(), '공유를 열지 못했어요. 잠시 후 다시 시도해 주세요.');
  // The next attempt starts clean: a later cancel clears the old failure line.
  h.answers.sheet = 'cancelled';
  await h.press('trade-share-open');
  assert.equal(h.status() === null, true);
});

test('a double tap opens one share sheet; every action waits for the one in flight', async (t) => {
  const h = await opened(t);
  const pending = deferred();
  h.answers.sheet = () => pending.promise;
  await h.doublePress('trade-share-open');
  assert.equal(names(h), 'capture,sheet');
  assert.equal(h.text(h.node('trade-share-open')), '여는 중…');
  for (const id of ['trade-share-open', 'trade-share-save', 'trade-share-metric-rate'])
    assert.equal(disabled(h, id), true, id);
  await h.press('trade-share-save');
  assert.equal(names(h), 'capture,sheet', 'a press on a disabled action does nothing');
  pending.resolve('shared');
  await h.flush();
  assert.equal(disabled(h, 'trade-share-save'), false);
  assert.equal(h.text(h.node('trade-share-open')), '공유하기');
});

test('one capture per shown card: reused while unchanged, taken again after the figure changes', async (t) => {
  const h = await opened(t);
  await h.press('trade-share-open');
  await h.press('trade-share-save');
  assert.equal(names(h), 'capture,sheet,save');
  assert.equal(h.calls[2].image.uri, h.calls[1].image.uri);
  await h.press('trade-share-metric-rate');
  await h.press('trade-share-open');
  assert.equal(names(h), 'capture,sheet,save,capture,sheet');
  assert.notEqual(h.calls[4].image.uri, h.calls[1].image.uri);
});

test('a share call that throws (e.g. a build without the native module) is a reported failure, and the sheet stays usable', async (t) => {
  const h = await opened(t);
  h.answers.sheet = new Error('native module missing');
  await h.press('trade-share-open');
  assert.equal(names(h), 'capture,sheet');
  assert.equal(h.status(), '공유를 열지 못했어요. 잠시 후 다시 시도해 주세요.');
  assert.equal(disabled(h, 'trade-share-open'), false, 'the lock is released');
  assert.equal(disabled(h, 'trade-share-save'), false);
});

test('a failed capture shares nothing', async (t) => {
  const h = await opened(t);
  h.answers.capture = new Error('blank snapshot');
  await h.press('trade-share-open');
  assert.equal(names(h), 'capture');
  assert.equal(h.status(), '공유 이미지를 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
});

test('이미지 저장: saved, a refused permission or a failure, each told apart', async (t) => {
  const h = await opened(t);
  await h.press('trade-share-save');
  assert.equal(h.status(), '사진 앱에 저장했어요.');
  h.answers.save = 'permission_denied';
  await h.press('trade-share-save');
  assert.match(h.status() ?? '', /사진 저장 권한이 없어/u);
  h.answers.save = 'failed';
  await h.press('trade-share-save');
  assert.equal(h.status(), '이미지를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
});

test('closing the sheet while the card is captured drops the share', async (t) => {
  const h = await opened(t);
  const pending = deferred();
  h.answers.capture = () => pending.promise;
  await h.press('trade-share-open');
  await h.closeSheet();
  assert.equal(h.has('trade-share-body'), false);
  pending.resolve({ uri: 'file:///cache/late.png' });
  await h.flush();
  assert.equal(names(h), 'capture', 'nothing opens after the sheet closed');
});

test('a sign-out or another sign-in during an action drops the share', async (t) => {
  const h = await opened(t);
  const pending = deferred();
  h.answers.capture = () => pending.promise;
  await h.press('trade-share-open');
  session.invalidateSession(session.getSessionGeneration());
  pending.resolve({ uri: 'file:///cache/late.png' });
  await h.flush();
  assert.equal(names(h), 'capture');
});

test('without the app (web) the card previews, and actions say they need the app', async (t) => {
  const h = await opened(t, { supported: false });
  assert.equal(card(h, 'headline'), '+152.34');
  assert.equal(h.has('trade-share-unsupported'), true);
  assert.equal(disabled(h, 'trade-share-open'), true);
  assert.equal(disabled(h, 'trade-share-save'), true);
});

test('no profile, no card: the sheet offers a retry instead of a card without the member', async (t) => {
  const h = tradeShareHarness();
  h.meFailure = new Error('offline');
  await h.start();
  t.after(h.close);
  await h.open(FUTURES);
  assert.equal(h.has('trade-share-card'), false);
  assert.equal(h.has('trade-share-profile-error'), true);
  h.meFailure = null;
  await h.press('trade-share-profile-retry');
  assert.equal(card(h, 'nickname'), 'User-923a3');
});

// --- 친구 리그 채팅방에 공유 (2027-01-01) and 18 채팅방 선택 --------------------

test('a member of a league may send the trade to its chat first, then 공유하기, then 이미지 저장', async (t) => {
  const h = await opened(t, { leagues: [ROOM] });
  assert.deepEqual(actions(h), ['trade-share-chat', 'trade-share-open', 'trade-share-save']);
  assert.equal(h.node('trade-share-chat').props.label, '친구 리그 채팅방에 공유');
  assert.match(h.words('trade-share-footnote') ?? '', /^채팅방에는 거래 기록이 전송돼요\./u, 'that button does send something');
  // The picture is not needed for it: the room gets the trade, not the card.
  assert.equal(h.enabled('trade-share-chat'), true);
  const unread = await opened(t, { leagues: new Error('offline') as any });
  assert.deepEqual(actions(unread), ['trade-share-open', 'trade-share-save'], 'an unknown list never offers a room');
});

test('a trade without a return rate cannot go to a chat', async (t) => {
  const h = await opened(t, { leagues: [ROOM], trades: [futuresTrade({ returnRate: null })] });
  assert.equal(h.enabled('trade-share-chat'), false);
  assert.equal(h.words('trade-share-chat-unavailable'), '수익률이 없는 거래는 채팅방에 공유할 수 없어요.');
  assert.equal(h.enabled('trade-share-open'), true, 'its card can still be shared');
});

test('the only room of this account is chosen already; only the trade’s key goes, and that room opens', async (t) => {
  const h = await opened(t, { leagues: [ROOM, league('league-2', '코인방', { tradingAccountId: 'another-account' })] });
  await h.press('trade-share-chat');
  assert.deepEqual(h.openSheets(), ['league-trade'], '18 takes the share sheet’s place');
  assert.equal(h.node('league-trade-room-league-1').props.accessibilityState.checked, true);
  assert.equal(h.has('league-trade-room-league-2'), false, 'a league of another account is not offered');
  assert.equal(h.text(h.node('league-trade-room-league-1')), '주식 처음방 5명 · 5일 남음');
  assert.equal(h.node('league-trade-preview').props.accessibilityLabel, '보낼 매매, BTCUSDT 롱 종료, +3.4%');
  assert.equal(/152\.34|4,454|80,958/u.test(h.text(h.node('league-trade-preview'))), false, 'no amount, margin or price');
  await h.press('league-trade-send');
  assert.equal(h.messages[0][0], 'league-1');
  assert.deepEqual(Object.keys(sent(h)[0]).filter((key) => sent(h)[0][key] !== undefined).sort(), ['clientRequestId', 'tradeKey']);
  assert.equal(sent(h)[0].tradeKey, FUTURES);
  assert.match(sent(h)[0].clientRequestId, /^[A-Za-z0-9_-]{8,100}$/u);
  assert.deepEqual(h.navigation, [['FriendLeague', { screen: 'LeagueChat', params: { leagueId: 'league-1' }, pop: true }]]);
  assert.deepEqual(h.openSheets(), [], 'nothing is left open behind the room');
});

test('of several rooms none is chosen for the member; the words go along, trimmed', async (t) => {
  const h = await opened(t, { leagues: [ROOM, league('league-3', '쉬는방', { status: 'paused', daysLeft: null, rank: null, memberCount: 1 })], trades: [spotTrade({ lastSellOrderId: 'sell-9' })] }, SPOT);
  await h.press('trade-share-chat');
  assert.equal(h.enabled('league-trade-send'), false);
  assert.equal(h.ids(/^league-trade-room-/u).every((id: string) => h.node(id).props.accessibilityState.checked === false), true);
  await h.press('league-trade-room-league-3');
  assert.equal(h.node('league-trade-room-league-3').props.accessibilityState.checked, true);
  await h.type('league-trade-words', '  오늘은 여기까지!  ');
  await h.press('league-trade-send');
  assert.deepEqual([h.messages[0][0], sent(h)[0].tradeKey, sent(h)[0].body], ['league-3', 'order:sell-9', '오늘은 여기까지!'], 'the SELL names this very trade');
});

test('no league with this account: it says so, and nothing can be sent', async (t) => {
  const h = await opened(t, { leagues: [league('league-2', '코인방', { tradingAccountId: 'another-account' })] });
  await h.press('trade-share-chat');
  assert.equal(h.words('league-trade-none'), '이 계좌로 참가 중인 리그가 없어요.');
  assert.equal(h.has('league-trade-send'), false);
});

test('a send that fails stays with its reason; the same press is the same message, a changed one is new', async (t) => {
  const h = await opened(t, { leagues: [ROOM] });
  await h.press('trade-share-chat');
  h.answers.chat = new Error('network');
  await h.press('league-trade-send');
  assert.deepEqual([h.has('league-trade-error'), h.openSheets(), h.navigation], [true, ['league-trade'], []]);
  await h.press('league-trade-send');
  assert.equal(sent(h)[1].clientRequestId, sent(h)[0].clientRequestId, 'the lost answer may have been a success');
  await h.type('league-trade-words', '축하!');
  assert.equal(h.has('league-trade-error'), false);
  h.answers.chat = refused('FRIEND_LEAGUE_TRADE_ALREADY_SHARED');
  await h.press('league-trade-send');
  assert.notEqual(sent(h)[2].clientRequestId, sent(h)[0].clientRequestId);
  assert.equal(h.node('league-trade-error').props.error.response.data.error.code, 'FRIEND_LEAGUE_TRADE_ALREADY_SHARED');
});

test('a double tap sends once; the sheet waits for the answer', async (t) => {
  const h = await opened(t, { leagues: [ROOM] });
  await h.press('trade-share-chat');
  const pending = deferred();
  h.answers.chat = () => pending.promise;
  await h.doublePress('league-trade-send');
  assert.equal(h.messages.length, 1);
  assert.equal(h.node('league-trade-send').props.state, 'loading');
  await h.press('league-trade-backdrop');
  assert.deepEqual(h.openSheets(), ['league-trade'], 'not dismissible while it is being sent');
  pending.resolve({ messageId: 'm1' });
  await h.flush();
  assert.equal(h.navigation.length, 1);
  // Shared once more later (its message was deleted there): a message of its own.
  h.answers.chat = undefined;
  await h.press(`completed-trade-${FUTURES}-share`);
  await h.press('trade-share-chat');
  await h.press('league-trade-send');
  assert.equal(new Set(sent(h).map((message: any) => message.clientRequestId)).size, 2);
});

test('✕ on 18 returns to the card with the chosen figure', async (t) => {
  const h = await opened(t, { leagues: [ROOM] });
  await h.press('trade-share-metric-rate');
  await h.press('trade-share-chat');
  await h.press('league-trade-close');
  assert.deepEqual(h.openSheets(), ['trade-share-sheet']);
  assert.equal(card(h, 'headline'), '+3.42%');
  assert.deepEqual([h.messages, h.navigation], [[], []]);
});

test('the card of a part says so after its code, or after its leverage', async (t) => {
  const spot = await opened(t, { trades: [spotTrade({ partial: { percent: '30.00000000' } })] }, SPOT);
  assert.equal(card(spot, 'subtitle'), '005930  |  일부 매도 30%');
  const futures = await opened(t, { trades: [futuresTrade({ partial: { percent: '50.00000000' } })] });
  assert.deepEqual([card(futures, 'leverage'), card(futures, 'part')], ['10x', '일부 종료 50%']);
  const whole = await opened(t);
  assert.equal(whole.has('trade-share-card-part'), false);
});
