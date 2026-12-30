import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { semantic } from '../../theme/tokens.ts';
const { futuresHarness } = createRequire(import.meta.url)('../../../test/futuresHarness.cjs');

// 선물 실배율 상한 (2026-12-30) on the order screen: the server's room and
// notice, worded. Fixture: Futures Last 102, Mark 101, plenty of collateral.
const REACHED = '선물 포지션이 총자산의 5배에 도달해 새로 진입할 수 없습니다. 포지션을 줄이거나 종료하면 다시 진입할 수 있습니다.';
const UNKNOWN = '총자산을 확인할 수 없어 새로 진입할 수 없습니다. 잠시 후 다시 시도해주세요.';
const IMMEDIATE = '지금 상태로는 이 주문이 지정가에 닿는 즉시 취소됩니다. 체결되면 선물 포지션이 총자산의 5배를 넘기 때문입니다.';
const POSSIBLE = '이 주문은 체결 전에 취소될 수 있습니다. 체결 시점에 선물 포지션이 총자산의 5배를 넘으면 자동으로 취소됩니다.';
const words = (node: any) => [node?.props.children].flat(Infinity).filter((part: unknown) => typeof part === 'string').join('');
const flat = (style: any): any => Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : style || {};
const asks = (h: any) => h.reads.filter((path: string) => path.includes('/entry-limit'));
const room = (remainingNotionalUsd: string, cancelNotice: string | null = null) => (order: unknown) =>
  ({ state: 'available', maxEffectiveLeverage: 5, remainingNotionalUsd, cancelNotice: order ? cancelNotice : null });
/** The draft's own question is asked once it rests (300 ms). */
const rest = async (h: any) => { for (let i = 0; i < 16; i++) await h.flush(); };

async function open(t: any, entryLimit: unknown, options = {}) {
  const h = futuresHarness(options);
  h.entryLimit = entryLimit;
  await h.start();
  t.after(h.close);
  await h.flush();
  return h;
}
async function limitDraft(h: any, amount = '125') {
  await h.selectMethod('limit');
  await h.amount(amount);
  await h.change('futures-limit-price', '100');
}

test('a market entry above the room is stopped before it is sent, with the room in USD', async t => {
  // 1,010 USD at Mark 101 is an amount of 1,020 at Futures Last 102.
  const h = await open(t, room('1010.00000000'));
  await h.amount('1020');
  assert.equal(h.node('futures-entry-limit') === undefined, true);
  assert.equal(h.node('futures-submit').props.state, 'enabled');
  await h.amount('1020.01');
  assert.equal(words(h.node('futures-entry-limit')), '선물 포지션은 총자산의 5배까지 잡을 수 있습니다. 지금은 1,020 USD까지 진입할 수 있습니다.');
  assert.equal(flat(h.node('futures-entry-limit').props.style).color, semantic.error);
  assert.equal(h.node('futures-entry-limit').props.numberOfLines === undefined, true, 'wraps whole, never cut');
  assert.equal(h.node('futures-submit').props.state, 'disabled');
  await h.press('futures-submit');
  assert.equal(h.requests.length, 0);
  assert.equal(h.node('order-confirm-submit') === undefined, true);
});

test('100% is the cap less the usual headroom when it is the smaller limit', async t => {
  const h = await open(t, room('1010.00000000'));
  await h.press('futures-ratio-100');
  assert.equal(h.node('futures-amount').props.value, '1014.9', '1,020 less 0.5%');
  assert.equal(h.node('futures-entry-limit') === undefined, true);
  const wide = await open(t, room('99999999.00000000'));
  await wide.press('futures-ratio-100');
  const plain = await open(t, undefined);
  await plain.press('futures-ratio-100');
  assert.equal(wide.node('futures-amount').props.value, plain.node('futures-amount').props.value, 'the collateral is the smaller limit');
});

test('no room left, and total assets that cannot be valued, stop an entry even before an amount', async t => {
  for (const [answer, message] of [[room('0.00000000'), REACHED], [() => ({ state: 'unavailable' }), UNKNOWN]] as const) {
    const h = await open(t, answer);
    assert.equal(words(h.node('futures-entry-limit')), message);
    await h.amount('51');
    assert.equal(h.node('futures-submit').props.state, 'disabled');
    await h.selectMethod('limit');
    assert.equal(words(h.node('futures-entry-limit')), message);
    assert.equal(h.requests.length, 0);
  }
});

test('reducing and closing a position never wait for the cap', async t => {
  const h = await open(t, () => ({ state: 'unavailable' }), { position: true });
  await h.view('positions');
  const close = h.node('futures-position-A:position-close');
  assert.equal(close.props.state ?? 'enabled', 'enabled');
  await h.press('futures-position-A:position-close');
  assert.equal(h.node('futures-close-sheet') !== undefined, true);
});

test('a conditional entry is judged when it fires: registering is not stopped', async t => {
  const h = await open(t, room('0.00000000'));
  await h.selectMethod('conditional');
  assert.equal(h.node('futures-entry-limit') === undefined, true);
});

test('an account without the cap is asked once and nothing changes', async t => {
  const h = await open(t, undefined);
  await limitDraft(h);
  await rest(h);
  assert.equal(asks(h).length, 1, 'no question per draft');
  assert.equal(h.node('futures-entry-limit') === undefined && h.node('futures-limit-cancel-notice') === undefined, true);
  assert.equal(h.node('futures-limit-submit').props.state, 'enabled');
});

test('a failed read leaves the decision to the server', async t => {
  const h = futuresHarness();
  h.readFailures = { '/trading-accounts/A/futures/entry-limit': new Error('Network Error') };
  await h.start(); t.after(h.close);
  await h.flush();
  await h.amount('51');
  assert.equal(h.node('futures-entry-limit') === undefined, true);
  assert.equal(h.node('futures-submit').props.state, 'enabled');
});

for (const [notice, message, color] of [['immediate', IMMEDIATE, semantic.error], ['possible', POSSIBLE, semantic.secondary]] as const)
  test(`a limit draft the server calls ${notice}: one notice, and the order is not stopped`, async t => {
    const h = await open(t, room('99999.00000000', notice));
    await limitDraft(h);
    await rest(h);
    assert.match(asks(h).at(-1), /instrumentId=btc&direction=long&quantity=1\.25&limitPrice=100$/u);
    const node = h.node('futures-limit-cancel-notice');
    assert.equal(words(node), message);
    assert.equal(flat(node.props.style).color, color);
    // Other terms are not covered by that answer.
    await h.change('futures-limit-price', '99');
    assert.equal(h.node('futures-limit-cancel-notice') === undefined, true);
    await h.change('futures-limit-price', '100');
    await rest(h);
    await h.submit('futures-limit-submit');
    assert.equal(h.requests.length, 1);
    await rest(h);
    assert.equal(h.node('futures-limit-cancel-notice') === undefined, true, 'the placed entry is on the pending list');
    assert.match(words(h.node('futures-limit-notice')), /접수되었습니다/u);
  });

test('a limit entry above the room is refused at registration, and the refusal is the only line', async t => {
  const h = await open(t, room('100.00000000', 'immediate'));
  await limitDraft(h);
  await rest(h);
  assert.match(words(h.node('futures-entry-limit')), /지금은 100 USD까지/u);
  assert.equal(h.node('futures-limit-cancel-notice') === undefined, true);
  assert.equal(h.node('futures-limit-submit').props.state, 'disabled');
  await h.press('futures-limit-submit');
  assert.equal(h.requests.length, 0);
});

test('the server’s refusal is worded with its own room and the cap is read again', async t => {
  const h = await open(t, room('99999.00000000'));
  h.failure = { response: { status: 409, data: { success: false, error: { code: 'FUTURES_EFFECTIVE_LEVERAGE_EXCEEDED', message: '-', details: { remainingNotionalUsd: '12.00000000' } } } } };
  await h.amount('51');
  const before = asks(h).length;
  await h.submit('futures-submit');
  assert.match(JSON.stringify(h.node('futures-order-notice').props), /지금은 12 USD까지 진입할 수 있습니다/u);
  assert.equal(asks(h).length > before, true);
});

test('the pending list shows each entry’s notice and drops it when the server does', async t => {
  const entry = (id: string, cancelNotice: string | null) => ({ id, tradingAccountId: 'A', instrumentId: 'btc', direction: 'long', marginMode: 'isolated', leverage: 5,
    quantity: '1.00000000', limitPrice: '90.00000000', reservedAmount: '20.00000000', status: 'submitted', executionId: null, terminalReason: null,
    createdAt: '2026-12-30T00:00:00.000Z', endedAt: null, instrument: { underlying: { symbol: 'BTCUSDT', name: '비트코인' } }, cancelNotice });
  const h = futuresHarness();
  h.pendingEntries = [entry('one', 'immediate'), entry('two', 'possible'), entry('three', null)];
  await h.start(); t.after(h.close);
  await h.view('pending');
  await h.flush();
  const notice = (id: string) => h.node(`pending-item-futures_limit-${id}-cap-notice`);
  assert.deepEqual([words(notice('one')), flat(notice('one').props.style).color], [IMMEDIATE, semantic.error]);
  assert.deepEqual([words(notice('two')), flat(notice('two').props.style).color], [POSSIBLE, semantic.secondary]);
  assert.equal(notice('three') === undefined, true);
  // Closing a position (any Futures command) re-reads the list; the server's new answer replaces the words.
  h.pendingEntries = [entry('one', 'possible'), entry('two', null), entry('three', 'immediate')];
  await h.client.invalidateQueries({ queryKey: ['tradingAccount', 'futures', 'A'] });
  await h.flush();
  assert.deepEqual([words(notice('one')), notice('two') === undefined, words(notice('three'))], [POSSIBLE, true, IMMEDIATE]);
});

test('종료 이력 says why the cap canceled an entry, apart from the owner’s own cancel', async t => {
  const canceled = (id: string, terminalReason: string) => ({ id, tradingAccountId: 'A', instrumentId: 'btc', direction: 'short', status: 'canceled', terminalReason,
    createdAt: '2026-12-30T00:00:00.000Z', endedAt: '2026-12-30T01:00:00.000Z', instrument: { underlying: { symbol: 'BTCUSDT', name: '비트코인' } } });
  const h = futuresHarness();
  h.canceledEntries = [canceled('cap', 'effective_leverage_exceeded'), canceled('mine', 'user_canceled')];
  await h.start(); t.after(h.close);
  await h.view('pending');
  await h.press('pending-history-toggle');
  await h.flush();
  assert.equal(words(h.node('pending-history-futures_limit-cap-reason')), '선물 포지션이 총자산의 5배를 넘게 되어 체결되지 않았어요.');
  assert.deepEqual(['cap', 'mine'].map((id) => words(h.node(`pending-history-futures_limit-${id}-state`))), ['주문 취소', '사용자 취소']);
});
