import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  app,
  fixture,
  now,
  positionBody,
  openBody,
  price as futuresPrice,
  type Scenario,
} from './futures-integration';
import {
  parseTradeKey,
  type TradeResult,
} from '../src/completed-trades/trade-result';
import type { ChatTrade } from '../src/friend-leagues/chat.views';
import {
  agree,
  chatReads,
  chatWrites,
  createLeague,
  D,
  db,
  finish,
  join,
  type Member,
  member,
  openAccount,
  pass,
  price,
  refuses,
  trade,
  trades,
} from './lib/friend-league-fixture';

/**
 * Sharing a trade on PostgreSQL (docs/completed-trades-share-contract.md and
 * docs/friend-league-contract.md §8): the result of one sale or close, read
 * from fills the product's own order and Futures services made, and its one
 * message in a league chat.
 *   FRIEND_LEAGUE_DB_INTEGRATION=1 FUTURES_DB_INTEGRATION=1 NODE_ENV=test \
 *     DATABASE_URL=…_test tsx scripts/friend-league-trade-integration.ts
 */
type Spot = Extract<TradeResult, { kind: 'spot' }>;
type Futures = Extract<TradeResult, { kind: 'futures' }>;
const read = (accountId: string, key: string) =>
  trades.read(accountId, parseTradeKey(key)!);
const share = (
  who: Pick<Member, 'userId'>,
  leagueId: string,
  tradeKey: string,
  more: Record<string, unknown> = {},
) =>
  chatWrites.sendTrade(who.userId, leagueId, {
    clientRequestId: randomUUID(),
    tradeKey,
    ...more,
  });
const listed = async (who: Pick<Member, 'userId'>, accountId: string) =>
  (await trades.list(who.userId, accountId)).data.items;

/** Bought 100 at 70,000 and sold 30 of them at 77,000 (0.1% fees). */
async function sold(who: Member) {
  await price(who.assetId, '70000');
  const buy = await trade(who, 'buy', '100');
  await price(who.assetId, '77000');
  return { buy, sell: await trade(who, 'sell', '30') };
}

async function spotSales() {
  const [mic, other] = [await member(), await member()];
  const { buy, sell } = await sold(mic);
  const stored = await db.order.findUniqueOrThrow({ where: { id: sell } });
  // Net 2,307,690 for what cost 30 × 70,070.
  assert.equal(stored.realizedPnl?.toFixed(2), '205590.00');
  const first = (await read(mic.accountId, `order:${sell}`)) as Spot;
  assert.deepEqual(
    [
      first.key,
      first.buyAmount,
      first.realizedPnl,
      first.returnRate,
      first.averageBuyPrice,
      first.averageSellPrice,
      first.partial,
      first.completedAt,
    ],
    [
      `order:${sell}`,
      '2102100.00000000',
      '205590.00000000',
      '9.78021978',
      '70000.00000000',
      '77000.00000000',
      { percent: '30.00' },
      stored.executedAt!.toISOString(),
    ],
  );
  assert.deepEqual(await listed(mic, mic.accountId), []);
  pass('a partial sale is that sale alone, with its share of the holding');

  await price(mic.assetId, '80000');
  await trade(mic, 'buy', '50');
  const second = await trade(mic, 'sell', '60');
  const later = (await read(mic.accountId, `order:${second}`)) as Spot;
  // 70 at 70,000 and 50 at 80,000 were held; 60 of the 120 were sold.
  assert.deepEqual(
    [later.averageBuyPrice, later.partial],
    ['74166.66666667', { percent: '50.00' }],
  );
  const last = await trade(mic, 'sell', '60');
  const [completed] = await listed(mic, mic.accountId);
  assert.deepEqual(await read(mic.accountId, `order:${last}`), {
    ...completed,
    partial: null,
  });
  assert.deepEqual(
    await read(mic.accountId, `spot:${mic.assetId}`),
    await read(mic.accountId, `order:${last}`),
  );
  // The earlier parts stay what they were.
  assert.deepEqual(await read(mic.accountId, `order:${sell}`), first);
  pass('the sale that closed the holding is the completed trade itself');

  assert.equal(await read(mic.accountId, `order:${buy}`), null);
  assert.equal(await read(other.accountId, `order:${sell}`), null);
  assert.equal(await read(mic.accountId, `order:${randomUUID()}`), null);
  await refuses(
    trades.result(other.userId, mic.accountId, `order:${sell}`),
    'TRADING_ACCOUNT_NOT_FOUND',
  );
  await refuses(
    trades.result(mic.userId, mic.accountId, 'ledger:1'),
    'INVALID_COMPLETED_TRADE_KEY',
  );
  assert.equal(
    (await trades.result(mic.userId, mic.accountId, `order:${sell}`)).data.trade
      ?.key,
    `order:${sell}`,
  );
  // An order filled before its PnL was stored has no result of its own.
  await db.order.update({ where: { id: sell }, data: { realizedPnl: null } });
  assert.equal(await read(mic.accountId, `order:${sell}`), null);
  await db.order.update({
    where: { id: sell },
    data: { realizedPnl: stored.realizedPnl },
  });
  // A holding the fills do not explain: still a part, of an unknown whole.
  await db.position.updateMany({
    where: { tradingAccountId: mic.accountId, assetId: mic.assetId },
    data: { quantity: '5' },
  });
  const unproven = (await read(mic.accountId, `order:${sell}`)) as Spot;
  assert.deepEqual(
    [unproven.partial, unproven.averageBuyPrice, unproven.returnRate],
    [{ percent: null }, null, first.returnRate],
  );
  pass('nothing is read of another account, a buy or an unproven sale');
}

async function sharing() {
  const [mic, minsu, outsider] = [
    await member('mic'),
    await member('민수'),
    await member(),
  ];
  await agree(mic, minsu, outsider);
  const leagueId = await createLeague(mic);
  await join(minsu, leagueId);
  const { sell } = await sold(mic);
  const clientRequestId = randomUUID();
  // Whatever the app claims about the trade is not read.
  const claims = {
    clientRequestId,
    body: '드디어 팔았다',
    returnRate: '999.00',
    trade: { returnRate: '999.00', action: '매도' },
    tradingAccountId: outsider.accountId,
  };
  const sent = await share(mic, leagueId, `order:${sell}`, claims);
  assert.equal(sent.replayed, false);
  const seen = (
    await chatReads.page(minsu.userId, leagueId, {})
  ).messages.filter((message) => message.kind === 'trade');
  assert.deepEqual(
    seen.map(({ body, trade: shown }) => ({ body, trade: shown })),
    [
      {
        body: '드디어 팔았다',
        trade: {
          market: 'spot',
          asset: {
            market: 'KRX',
            symbol: (
              await db.asset.findUniqueOrThrow({ where: { id: mic.assetId } })
            ).symbol,
            name: 'friend league fixture',
          },
          action: '일부 매도',
          returnRate: '9.78',
        },
      },
    ],
  );
  const words = JSON.stringify(seen);
  for (const hidden of ['205590', '2102100', '77000', '70000', sell])
    assert.equal(words.includes(hidden), false, hidden);
  pass(
    'the room gets the asset, the action and the return, read by the server',
  );

  const again = await share(mic, leagueId, `order:${sell}`, claims);
  assert.deepEqual(
    [again.replayed, again.message.messageId],
    [true, sent.message.messageId],
  );
  await refuses(
    share(mic, leagueId, `order:${sell}`),
    'FRIEND_LEAGUE_TRADE_ALREADY_SHARED',
  );
  await refuses(
    share(mic, leagueId, `order:${randomUUID()}`, { clientRequestId }),
    'FRIEND_LEAGUE_TRADE_NOT_SHAREABLE',
  );
  await refuses(
    share(mic, leagueId, `order:${sell}`, { body: 'https://example.com' }),
    'COMMUNITY_LINK_NOT_ALLOWED',
  );
  await refuses(
    share(mic, leagueId, 'account:1'),
    'INVALID_FRIEND_LEAGUE_MESSAGE',
  );
  assert.equal(
    await db.friendLeagueMessage.count({ where: { leagueId, kind: 'trade' } }),
    1,
  );
  // Taken back, the same trade may be told again.
  await chatWrites.removeOwn(mic.userId, leagueId, sent.message.messageId);
  assert.equal(
    (await share(mic, leagueId, `order:${sell}`)).message.body,
    null,
  );
  pass('one trade is one message in a room');

  await refuses(
    share(outsider, leagueId, `order:${sell}`),
    'FRIEND_LEAGUE_NOT_FOUND',
  );
  await refuses(
    share(minsu, leagueId, `order:${sell}`),
    'FRIEND_LEAGUE_TRADE_NOT_SHAREABLE',
  );
  // The member's other account does not compete here.
  const beginner = {
    ...mic,
    accountId: await openAccount(mic.userId, 'beginner'),
  };
  await price(mic.assetId, '70000');
  await trade(beginner, 'buy', '10');
  await price(mic.assetId, '77000');
  const elsewhere = await trade(beginner, 'sell', '4');
  assert.equal(
    ((await read(beginner.accountId, `order:${elsewhere}`)) as Spot).partial
      ?.percent,
    '40.00',
  );
  await refuses(
    share(mic, leagueId, `order:${elsewhere}`),
    'FRIEND_LEAGUE_TRADE_NOT_SHAREABLE',
  );
  pass('only trades of the account that competes in the league are taken');

  const closing = await trade(mic, 'sell', '70');
  assert.equal(
    (await share(mic, leagueId, `spot:${mic.assetId}`)).message.trade?.action,
    '매도',
  );
  await refuses(
    share(mic, leagueId, `order:${closing}`),
    'FRIEND_LEAGUE_TRADE_ALREADY_SHARED',
  );
  // Bought and sold once more: the same asset, another trade.
  await trade(mic, 'buy', '1');
  await refuses(
    share(mic, leagueId, `spot:${mic.assetId}`),
    'FRIEND_LEAGUE_TRADE_NOT_SHAREABLE',
  );
  await trade(mic, 'sell', '1');
  await share(mic, leagueId, `spot:${mic.assetId}`);
  const second = await createLeague(mic, '대학 동기 리그');
  const both = await Promise.allSettled(
    [0, 1].map(() => share(mic, second, `spot:${mic.assetId}`)),
  );
  assert.deepEqual(both.map((result) => result.status).sort(), [
    'fulfilled',
    'rejected',
  ]);
  pass('the same close from two screens is one trade; a new round is another');
}

const FEE = D('0.001');
async function mark(s: Scenario, value: string) {
  await futuresPrice(s, value, 0, 0);
  const clock = await now();
  await db.futuresMarkSnapshot.create({
    data: {
      instrumentId: s.instruments[0].instrument.id,
      symbol: s.instruments[0].asset.symbol,
      price: value,
      source: 'binance_usdm_mark_ws',
      effectiveAt: clock,
      capturedAt: clock,
    },
  });
}

async function futures() {
  const s = await fixture('general');
  const execute = async (value: string, body: Record<string, unknown>) => {
    await mark(s, value);
    return (await app.futures.execute(s.userId, s.accountId, body)).data
      .execution;
  };
  const step = async (
    value: string,
    operation: 'increase' | 'reduce' | 'close',
    quantity: string,
  ) => execute(value, await positionBody(s, operation, { quantity }));

  await execute('100', openBody(s, { quantity: '1', leverage: 10 }));
  const reduce = await step('110', 'reduce', '0.4');
  // 0.4 × (110 − 100) less its fee and 40% of the entry fee; 40 at 10x.
  const first = (await read(s.accountId, `execution:${reduce.id}`)) as Futures;
  const fees = D('0.4').mul(110).mul(FEE).add(D('0.4').mul(100).mul(FEE));
  assert.deepEqual(
    [
      first.realizedPnl,
      first.entryMargin,
      first.returnRate,
      first.closedQuantity,
      first.feeAmount,
      first.partial,
      first.averageEntryPrice,
      first.averageExitPrice,
      first.leverage,
    ],
    [
      D(4).sub(fees).toFixed(8),
      '4.00000000',
      D(4).sub(fees).div(4).mul(100).toFixed(8),
      '0.40000000',
      fees.toFixed(8),
      { percent: '40.00' },
      '100.00000000',
      '110.00000000',
      10,
    ],
  );
  assert.deepEqual(await listed(s, s.accountId), []);
  pass('a partial close is its own result, fees of its part included');

  await step('120', 'increase', '0.6');
  const next = await step('130', 'reduce', '0.6');
  // Entered at 110 on average by now: this last one closes at a loss.
  const close = await step('108', 'close', '0.6');
  const parts = [
    first,
    (await read(s.accountId, `execution:${next.id}`)) as Futures,
  ];
  const whole = (await read(s.accountId, `execution:${close.id}`)) as Futures;
  const [item] = await listed(s, s.accountId);
  const total = await db.futuresExecution.aggregate({
    where: { tradingAccountId: s.accountId },
    _sum: { feeAmount: true, realizedPnl: true },
  });
  assert.deepEqual(whole, {
    ...item,
    closedQuantity: '1.60000000',
    feeAmount: total._sum.feeAmount!.toFixed(8),
    closeCount: 3,
    partial: null,
  });
  assert.equal(
    whole.realizedPnl,
    total._sum.realizedPnl!.sub(total._sum.feeAmount!).toFixed(8),
  );
  // What the parts did not take is what the last close itself made.
  const rest = parts.reduce(
    (sum, part) => sum.sub(part.realizedPnl),
    D(whole.realizedPnl),
  );
  const entryFees = D('100').add(D('0.6').mul(120)).mul(FEE);
  const taken = parts.reduce(
    (sum, part, index) =>
      sum
        .add(part.feeAmount)
        .sub(D(['0.4', '0.6'][index]).mul(['110', '130'][index]).mul(FEE)),
    D(0),
  );
  assert.equal(
    rest.toFixed(8),
    D(close.realizedPnl)
      .sub(close.feeAmount)
      .sub(entryFees.sub(taken))
      .toFixed(8),
  );
  assert.equal(
    await read(s.accountId, `futures:${whole.positionId}`).then(
      (same) => same?.realizedPnl,
    ),
    whole.realizedPnl,
  );
  pass(
    'the last close is the lifetime’s completed trade, and the parts add up',
  );

  await agree(s);
  const leagueId = await createLeague({
    ...s,
    nickname: 'mic',
    assetId: '',
  });
  const lines: Array<ChatTrade | null> = [];
  for (const key of [`execution:${next.id}`, `execution:${close.id}`])
    lines.push((await share(s, leagueId, key)).message.trade);
  const symbol = s.instruments[0].asset.symbol;
  assert.deepEqual(
    lines.map((line) => [line?.market, line?.asset.symbol, line?.action]),
    [
      ['futures', symbol, '롱 일부 종료'],
      ['futures', symbol, '롱 종료'],
    ],
  );
  await refuses(
    share(s, leagueId, `futures:${whole.positionId}`),
    'FRIEND_LEAGUE_TRADE_ALREADY_SHARED',
  );
  pass('futures closes are shared by side, without quantity or price');
}

void finish({ spotSales, sharing, futures });
