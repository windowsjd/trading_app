import { tradingSessions } from '../test/support/trading-session-fixture';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import {
  db,
  fixture,
  cleanup,
  now,
  price,
  spotPrice,
  fxEvidence,
  fxEvidenceIds,
  openBody,
  positionBody,
} from './futures-integration';
import {
  practiceFoundation,
  practiceOrder,
  practiceServices,
} from './lib/beginner-quest-practice';
import { FuturesLimitService } from '../src/futures/futures-limit.service';
import { FuturesConditionalEntryService } from '../src/futures/futures-conditional-entry.service';
import { FuturesLiquidationService } from '../src/futures/futures-liquidation.service';

const target = new URL(process.env.DATABASE_URL ?? 'http://invalid');
const disposableDatabase =
  target.pathname.endsWith('_test') ||
  (process.env.GITHUB_ACTIONS === 'true' && target.pathname === '/trading_app');
if (
  process.env.NODE_ENV !== 'test' ||
  process.env.BEGINNER_ACCOUNT_DB_INTEGRATION !== '1' ||
  !['localhost', '127.0.0.1'].includes(target.hostname) ||
  !disposableDatabase
)
  throw new Error('Disposable local test database opt-in required');
// Isolated subprocess fixtures only; application/default configuration is untouched.
process.env.LIMIT_ORDER_ENABLED = 'true';
process.env.CONDITIONAL_ORDERS_ENABLED = 'true';
// New OCO groups are retired by default (2026-10-16); this runner keeps
// covering the legacy OCO engine behind the compatibility flag.
process.env.LEGACY_OCO_REGISTRATION_ENABLED = 'true';
process.env.INDEPENDENT_TP_SL_ORDERS_ENABLED = 'true';
process.env.CONDITIONAL_SELL_ORDERS_ENABLED = 'true';
process.env.FUTURES_TRADING_MODE = 'ENABLED';
process.env.FUTURES_RISK_ENGINE_ENABLED = 'true';
process.env.FUTURES_CONDITIONAL_ENTRY_ENABLED = 'true';
async function rejects(work: Promise<unknown>, code: string) {
  try {
    await work;
  } catch (error) {
    if (!(error instanceof HttpException)) throw error;
    assert.equal(
      (error.getResponse() as { error: { code: string } }).error.code,
      code,
    );
    return;
  }
  assert.fail(`Expected ${code}`);
}
let checks = 0;
async function main() {
  await db.$connect();
  const s = await fixture('beginner', '10000', true);
  const other = await fixture('general');
  // QUEST 04 through an independent stop-loss instead of the OCO protection.
  const u = await fixture('beginner', '10000', true);
  const stocks: string[] = [];
  const app = practiceServices(db);
  const read = async () =>
    (await app.quests.getQuestProgress(s.userId, s.accountId)).data;
  const assetId = s.instruments[0].asset.id;
  const buy = { assetId, side: 'buy', orderType: 'market', amount: '100' };
  const limit = { ...buy, orderType: 'limit', limitPrice: '90' };
  const mark = async (value = '100') => {
    const at = await now();
    await db.futuresMarkSnapshot.createMany({
      data: s.instruments.map(({ instrument, asset }) => ({
        instrumentId: instrument.id,
        symbol: asset.symbol,
        source: 'binance_usdm_mark_ws',
        price: value,
        effectiveAt: at,
        capturedAt: at,
      })),
      skipDuplicates: true,
    });
  };
  const fresh = async () => {
    await fxEvidence();
    await spotPrice(s, '100', 0, 0);
    await price(s, '100', 0, 0);
    await price(s, '100', 1, 0);
    await mark();
  };
  const allPermissionsOpen = (permissions: Record<string, boolean>) =>
    Object.values(permissions).every(Boolean);
  try {
    await fresh();
    // Fresh beginner (0 quests done): trading is unrestricted, while quest
    // prerequisites and ownership stay strictly enforced.
    assert.equal(allPermissionsOpen((await read()).learningPermissions), true);
    await app.orders.quoteOrderForTradingAccount(s.userId, s.accountId, buy);
    await rejects(
      app.quests.acknowledge(s.userId, s.accountId, {
        stepId: 'holdings_reviewed',
        orderId: 'invented',
      }),
      'BEGINNER_QUEST_PREREQUISITE',
    );
    await rejects(
      app.quests.getQuestProgress(other.userId, s.accountId),
      'TRADING_ACCOUNT_NOT_FOUND',
    );
    const entries = new FuturesLimitService(db, app.access, app.futures);
    // Free trading on a brand-new beginner account (0 quests completed):
    // Spot market/limit, OCO protection, Futures 1x open/increase/close,
    // Futures limit entry fill, and Futures conditional entry trigger all work
    // without falsely completing any quest.
    await spotPrice(other, '100', 0, 0);
    const otherAssetId = other.instruments[0].asset.id;
    await db.tradingAccount.update({
      where: { id: other.accountId },
      data: { mode: 'beginner' },
    });
    await practiceOrder(app, other.userId, other.accountId, {
      assetId: otherAssetId,
      side: 'buy',
      orderType: 'market',
      amount: '100',
    });
    const pending = await practiceOrder(app, other.userId, other.accountId, {
      assetId: otherAssetId,
      side: 'buy',
      orderType: 'limit',
      amount: '90',
      limitPrice: '90',
    });
    const holding = await db.position.findFirstOrThrow({
      where: { tradingAccountId: other.accountId, assetId: otherAssetId },
    });
    const protection = await app.conditional.create(
      other.userId,
      other.accountId,
      {
        domain: 'spot',
        assetId: otherAssetId,
        positionId: holding.id,
        idempotencyKey: randomUUID(),
        legs: [
          {
            kind: 'take_profit',
            triggerPrice: '120',
            childOrderType: 'market',
          },
          { kind: 'stop_loss', triggerPrice: '80', childOrderType: 'market' },
        ],
      },
    );
    const markAt = await now();
    await db.futuresMarkSnapshot.create({
      data: {
        instrumentId: other.instruments[0].instrument.id,
        symbol: other.instruments[0].asset.symbol,
        price: '100',
        source: 'binance_usdm_mark_ws',
        capturedAt: markAt,
        effectiveAt: markAt,
      },
    });
    await price(other, '100', 1, 0);
    const secondMarkAt = await now();
    await db.futuresMarkSnapshot.create({
      data: {
        instrumentId: other.instruments[1].instrument.id,
        symbol: other.instruments[1].asset.symbol,
        price: '100',
        source: 'binance_usdm_mark_ws',
        capturedAt: secondMarkAt,
        effectiveAt: secondMarkAt,
      },
    });
    const acceptedLimit = await entries.create(other.userId, other.accountId, {
      instrumentId: other.instruments[1].instrument.id,
      direction: 'long',
      marginMode: 'isolated',
      leverage: 2,
      quantity: '1',
      limitPrice: '90',
      idempotencyKey: randomUUID(),
    });
    const watches = new FuturesConditionalEntryService(
      db,
      app.access,
      app.futures,
      entries,
    );
    const acceptedWatch = await watches.create(other.userId, other.accountId, {
      instrumentId: other.instruments[0].instrument.id,
      direction: 'long',
      marginMode: 'isolated',
      leverage: 2,
      quantity: '1',
      triggerCondition: 'at_or_above',
      triggerPrice: '120',
      executionType: 'market',
      idempotencyKey: randomUUID(),
    });
    const reserved = (
      await db.cashWallet.findUniqueOrThrow({
        where: { id: other.futuresWalletId },
      })
    ).reservedAmount.toFixed(8);
    assert.equal(
      Number(reserved) > 0,
      true,
      'the accepted limit actually reserves collateral',
    );
    // 1x leverage open + position increase + close all succeed without quests.
    const freeOneX = await app.futures.execute(
      other.userId,
      other.accountId,
      openBody(other, { leverage: 1, marginMode: 'isolated' }),
    );
    await app.futures.execute(other.userId, other.accountId, {
      instrumentId: other.instruments[0].instrument.id,
      positionId: freeOneX.data.position.id,
      operation: 'increase',
      direction: 'long',
      leverage: 1,
      marginMode: 'isolated',
      quantity: '0.5',
      idempotencyKey: randomUUID(),
    });
    await app.futures.execute(other.userId, other.accountId, {
      instrumentId: other.instruments[0].instrument.id,
      positionId: freeOneX.data.position.id,
      operation: 'close',
      direction: 'long',
      leverage: 1,
      marginMode: 'isolated',
      quantity: '1.5',
      idempotencyKey: randomUUID(),
    });
    assert.equal(
      (
        await app.quests.getQuestProgress(other.userId, other.accountId)
      ).data.quests.some((q) => q.status !== 'not_started'),
      false,
      'free trading without QUEST 01 must not fabricate quest completion',
    );
    await app.orders.cancelOrderForTradingAccount(
      other.userId,
      other.accountId,
      pending.data.order.orderId,
    );
    await app.conditional.cancelGroup(
      other.userId,
      other.accountId,
      (protection as { data: { groupId: string } }).data.groupId,
      { idempotencyKey: randomUUID() },
    );
    await practiceOrder(app, other.userId, other.accountId, {
      assetId: otherAssetId,
      side: 'sell',
      orderType: 'market',
      quantity: holding.quantity.toFixed(8),
    });
    await price(other, '80', 1, 0);
    assert.equal(
      (await entries.evaluate(acceptedLimit.data.order.id)).state,
      'executed',
    );
    assert.equal(
      (
        await db.cashWallet.findUniqueOrThrow({
          where: { id: other.futuresWalletId },
        })
      ).reservedAmount.toFixed(8),
      '0.00000000',
    );
    const filled = await db.futuresPosition.findFirstOrThrow({
      where: {
        tradingAccountId: other.accountId,
        instrumentId: other.instruments[1].instrument.id,
        status: 'open',
      },
    });
    await app.futures.execute(other.userId, other.accountId, {
      instrumentId: filled.instrumentId,
      positionId: filled.id,
      operation: 'close',
      direction: 'long',
      leverage: 2,
      marginMode: 'isolated',
      quantity: '1',
      idempotencyKey: randomUUID(),
    });
    checks++;
    // Conditional entry watch also triggers and executes freely on a beginner
    // account with 0 quests completed.
    await price(other, '120', 0, 0);
    assert.equal(
      (await watches.evaluate(acceptedWatch.data.entry.id)).state,
      'ordered',
    );
    const watchPosition = await db.futuresPosition.findFirstOrThrow({
      where: {
        tradingAccountId: other.accountId,
        instrumentId: other.instruments[0].instrument.id,
        status: 'open',
      },
    });
    await app.futures.execute(other.userId, other.accountId, {
      instrumentId: watchPosition.instrumentId,
      positionId: watchPosition.id,
      operation: 'close',
      direction: 'long',
      leverage: 2,
      marginMode: 'isolated',
      quantity: '1',
      idempotencyKey: randomUUID(),
    });
    checks++;
    assert.equal(
      (await app.quests.getQuestProgress(other.userId, other.accountId)).data
        .learningAccess.allTrading,
      false,
    );
    assert.equal(
      allPermissionsOpen(
        (await app.quests.getQuestProgress(other.userId, other.accountId)).data
          .learningPermissions,
      ),
      true,
    );
    await rejects(
      app.quests.acknowledge(s.userId, s.accountId, {
        stepId: 'holdings_reviewed',
        orderId: pending.data.order.orderId,
      }),
      'BEGINNER_QUEST_PREREQUISITE',
    );
    checks++;
    await practiceFoundation(
      db,
      s.userId,
      s.accountId,
      assetId,
      async (stage) => {
        await fresh();
        const p = await read();
        const count =
          stage === 21 ? 2 : stage === 51 || stage === 52 ? 5 : stage;
        assert.equal(
          p.quests.slice(0, 6).filter((q) => q.status === 'completed').length,
          count,
        );
        assert.equal(p.learningAccess.allTrading, stage === 6);
        assert.equal(allPermissionsOpen(p.learningPermissions), true);
        if (stage === 21) {
          assert.equal(p.quests[2].status, 'in_progress');
        }
        if (stage === 51) {
          const id = p.quests[5].steps[0].referenceId!;
          await rejects(
            app.quests.acknowledge(s.userId, s.accountId, {
              stepId: 'limit_result_reviewed',
              orderId: id,
            }),
            'BEGINNER_QUEST_EVIDENCE_REQUIRED',
          );
        }
        if (stage === 52)
          assert.equal(
            p.quests[5].status,
            'in_progress',
            'cancellation alone is not UI review',
          );
        await new Promise((resolve) => setTimeout(resolve, 5)); // Distinct persisted millisecond evidence instants.
        checks++;
      },
    );
    const completed = await read();
    const counts = async () =>
      Promise.all([
        db.order.count({ where: { tradingAccountId: s.accountId } }),
        db.walletTransaction.count({
          where: { tradingAccountId: s.accountId },
        }),
        db.beginnerQuestAcknowledgement.count({
          where: { tradingAccountId: s.accountId },
        }),
      ]);
    const before = await counts();
    assert.deepEqual(await read(), completed);
    assert.deepEqual(await counts(), before);
    for (const [index, stepId] of [
      [2, 'holdings_reviewed'],
      [5, 'limit_result_reviewed'],
    ] as const) {
      await app.quests.acknowledge(s.userId, s.accountId, {
        stepId,
        orderId: completed.quests[index].steps[0].referenceId,
      });
    }
    assert.deepEqual(await read(), completed);
    assert.deepEqual(await counts(), before);
    // Operational flags still gate beginner trading independently of quests.
    process.env.LIMIT_ORDER_ENABLED = 'false';
    await rejects(
      app.orders.quoteOrderForTradingAccount(s.userId, s.accountId, limit),
      'LIMIT_ORDER_DISABLED',
    );
    process.env.LIMIT_ORDER_ENABLED = 'true';
    process.env.FUTURES_TRADING_MODE = 'DISABLED';
    await rejects(
      app.futures.execute(s.userId, s.accountId, openBody(s, { leverage: 2 })),
      'FUTURES_TRADING_DISABLED',
    );
    process.env.FUTURES_TRADING_MODE = 'ENABLED';
    await fresh();
    const six = await read();
    assert.equal(six.learningAccess.allTrading, true);
    assert.equal(allPermissionsOpen(six.learningPermissions), true);
    // Another user's account is still refused by ownership checks.
    await rejects(
      app.orders.quoteOrderForTradingAccount(s.userId, other.accountId, buy),
      'TRADING_ACCOUNT_NOT_FOUND',
    );
    checks++;
    // Short first: no dependency on Long or either stock quest.
    // 1x leverage is freely usable as an ordinary trade, yet never completes
    // the Futures quest (which still requires leverage > 1).
    for (const direction of ['short', 'long'] as const) {
      await fresh();
      const index = direction === 'short' ? 9 : 8;
      const oneX = await app.futures.execute(
        s.userId,
        s.accountId,
        openBody(s, { direction, leverage: 1, marginMode: 'isolated' }),
      );
      await app.futures.execute(s.userId, s.accountId, {
        instrumentId: s.instruments[0].instrument.id,
        positionId: oneX.data.position.id,
        direction,
        leverage: 1,
        marginMode: 'isolated',
        operation: 'close',
        quantity: '1',
        idempotencyKey: randomUUID(),
      });
      assert.equal(
        (await read()).quests[index].status,
        'not_started',
        '1x leverage is allowed for trading but never satisfies the >1x quest rule',
      );
      if (direction === 'long') {
        // A liquidated practice never counts and never blocks a retry.
        const liquidated = await app.futures.execute(
          s.userId,
          s.accountId,
          openBody(s, { direction, leverage: 2, marginMode: 'isolated' }),
        );
        await mark('0.01');
        assert.equal(
          (
            await new FuturesLiquidationService(db).liquidate(
              s.accountId,
              liquidated.data.position.id,
            )
          ).state,
          'liquidated',
        );
        const retry = await read();
        assert.equal(retry.quests[index].status, 'not_started');
        assert.equal(retry.learningPermissions.futuresLongOpen, true);
        await fresh();
      }
      const position = await app.futures.execute(
        s.userId,
        s.accountId,
        openBody(s, { direction, leverage: 2, marginMode: 'isolated' }),
      );
      const inProgress = await read();
      assert.equal(inProgress.quests[index].status, 'in_progress');
      assert.equal(allPermissionsOpen(inProgress.learningPermissions), true);
      // Opening a second position on another contract in the same direction
      // and increasing an open position are both allowed now.
      const secondPos = await app.futures.execute(
        s.userId,
        s.accountId,
        openBody(s, {
          direction,
          leverage: 2,
          marginMode: 'isolated',
          instrumentId: s.instruments[1].instrument.id,
        }),
      );
      await app.futures.execute(s.userId, s.accountId, {
        instrumentId: s.instruments[1].instrument.id,
        positionId: secondPos.data.position.id,
        direction,
        leverage: 2,
        marginMode: 'isolated',
        operation: 'close',
        quantity: '1',
        idempotencyKey: randomUUID(),
      });
      // Closing the second (>1x) lifetime also satisfies the quest evidence.
      assert.equal((await read()).quests[index].status, 'completed');
      // Increase, partial reduce and full close of the first position also work.
      const increased = await app.futures.execute(s.userId, s.accountId, {
        instrumentId: s.instruments[0].instrument.id,
        positionId: position.data.position.id,
        direction,
        leverage: 2,
        marginMode: 'isolated',
        operation: 'increase',
        quantity: '0.5',
        idempotencyKey: randomUUID(),
      });
      assert.equal(increased.data.position.quantity, '1.50000000');
      const partial = await app.futures.execute(s.userId, s.accountId, {
        instrumentId: s.instruments[0].instrument.id,
        positionId: position.data.position.id,
        direction,
        leverage: 2,
        marginMode: 'isolated',
        operation: 'reduce',
        quantity: '0.25',
        idempotencyKey: randomUUID(),
      });
      assert.equal(partial.data.position.quantity, '1.25000000');
      await app.futures.execute(s.userId, s.accountId, {
        instrumentId: s.instruments[0].instrument.id,
        positionId: position.data.position.id,
        direction,
        leverage: 2,
        marginMode: 'isolated',
        operation: 'close',
        quantity: '1.25',
        idempotencyKey: randomUUID(),
      });
      assert.equal((await read()).quests[6].status, 'not_started');
      checks++;
    }
    // US first; use real trading validators with the existing deterministic calendar fixture.
    const stock: Record<'us_stock' | 'domestic_stock', string> = {
      us_stock: '',
      domestic_stock: '',
    };
    for (const [type, market, currency, source] of [
      ['us_stock', 'NASDAQ', 'USD', 'kis_us_delayed_trade'],
      ['domestic_stock', 'KRX', 'KRW', 'koscom_krx_realtime_price'],
    ] as const) {
      const asset = await db.asset.create({
        data: {
          assetType: type,
          market,
          symbol: `Q${randomUUID().slice(0, 7)}`,
          name: 'Quest integration fixture',
          currencyCode: currency,
          priceCurrency: currency,
          settlementCurrency: currency,
        },
      });
      stocks.push(asset.id);
      stock[type] = asset.id;
      const at = await now();
      tradingSessions.set(at, new Date(at.getTime() + 86400000), ['KRX', 'US']);
      await db.assetPriceSnapshot.create({
        data: {
          assetId: asset.id,
          price: '100',
          currencyCode: currency,
          sourceType: 'provider_api',
          sourceName: source,
          effectiveAt: at,
          capturedAt: at,
        },
      });
    }
    // QUEST 08 with a known key: its committed create replays cleanly, and
    // subsequent US stock BUYs and Limit SELLs also remain available.
    await fxEvidence();
    const usBody = {
      assetId: stock.us_stock,
      side: 'buy',
      orderType: 'market',
      quantity: '1',
    };
    const usQuote = await app.orders.quoteOrderForTradingAccount(
      s.userId,
      s.accountId,
      usBody,
    );
    const usCreate = {
      ...usBody,
      quoteId: usQuote.data.quoteId,
      idempotencyKey: randomUUID(),
    };
    const usOrder = await app.orders.createOrderForTradingAccount(
      s.userId,
      s.accountId,
      usCreate,
    );
    const usDone = await read();
    assert.equal(usDone.quests[7].status, 'completed');
    assert.equal(usDone.quests[6].status, 'not_started');
    assert.equal(usDone.learningPermissions.usStockMarketBuy, true);
    const ordersBefore = await db.order.count({
      where: { tradingAccountId: s.accountId },
    });
    const replayed = await app.orders.createOrderForTradingAccount(
      s.userId,
      s.accountId,
      usCreate,
    );
    assert.equal(replayed.data.order.orderId, usOrder.data.order.orderId);
    assert.equal(
      await db.order.count({ where: { tradingAccountId: s.accountId } }),
      ordersBefore,
    );
    await app.orders.quoteOrderForTradingAccount(s.userId, s.accountId, {
      ...usBody,
      side: 'sell',
      orderType: 'limit',
      limitPrice: '120',
    });
    const sold = await practiceOrder(app, s.userId, s.accountId, {
      ...usBody,
      side: 'sell',
    });
    assert.equal(sold.data.order.status, 'executed');
    checks++;
    await practiceOrder(app, s.userId, s.accountId, {
      assetId: stock.domestic_stock,
      side: 'buy',
      orderType: 'market',
      quantity: '1',
    });
    const all = await read();
    assert.equal(all.quests[6].status, 'completed');
    assert.equal(
      all.quests.every((q) => q.status === 'completed'),
      true,
    );
    assert.equal(allPermissionsOpen(all.learningPermissions), true);
    await fresh();
    await practiceOrder(app, s.userId, s.accountId, buy);
    await app.orders.quoteOrderForTradingAccount(s.userId, s.accountId, limit);
    await app.orders.quoteOrderForTradingAccount(s.userId, s.accountId, {
      assetId: stock.domestic_stock,
      side: 'sell',
      orderType: 'limit',
      limitPrice: '120',
      quantity: '1',
    });
    const unlocked = await app.futures.execute(
      s.userId,
      s.accountId,
      openBody(s, { leverage: 1, marginMode: 'isolated' }),
    );
    await app.futures.execute(
      s.userId,
      s.accountId,
      await positionBody(s, 'increase', { quantity: '0.5' }),
    );
    await app.futures.execute(s.userId, s.accountId, {
      ...(await positionBody(s, 'close')),
      positionId: unlocked.data.position.id,
      quantity: '1.5',
    });
    checks++;
    // QUEST 04 via the order screen's stop-loss/take-profit setting: one
    // stop-loss proves the quest, and its automatic sale is not QUEST 05.
    const uAssetId = u.instruments[0].asset.id;
    const uRead = async () =>
      (await app.quests.getQuestProgress(u.userId, u.accountId)).data;
    const uFresh = async () => {
      await fxEvidence();
      await spotPrice(u, '100', 0, 0);
    };
    let settingId = '';
    await practiceFoundation(
      db,
      u.userId,
      u.accountId,
      uAssetId,
      async (stage, practice) => {
        await uFresh();
        if (stage === 4) {
          const p = await uRead();
          assert.equal(p.quests[3].status, 'completed');
          const row = await db.conditionalSellOrder.findFirstOrThrow({
            where: { tradingAccountId: u.accountId, kind: 'stop_loss' },
          });
          settingId = row.id;
          assert.equal(p.quests[3].steps[0].referenceId, row.id);
          // The stop-loss fires and sells its half automatically.
          await spotPrice(u, '79', 0, 0);
          assert.equal(
            (await practice.conditionalSell.evaluate(row.id)).state,
            'ordered',
          );
          const after = await uRead();
          assert.equal(after.quests[4].status, 'not_started');
          assert.equal(after.learningAccess.cryptoLimitBuy, false);
          await uFresh();
        }
        if (stage === 5)
          assert.equal((await uRead()).quests[4].status, 'completed');
        await new Promise((resolve) => setTimeout(resolve, 5));
      },
      { protection: 'independent' },
    );
    assert.ok(settingId);
    assert.equal(
      (await uRead()).quests.slice(0, 6).every((q) => q.status === 'completed'),
      true,
    );
    checks++;
    assert.equal(
      await db.beginnerQuestAcknowledgement.count({
        where: { tradingAccountId: s.accountId },
      }),
      2,
    );
    console.log(
      `beginner full quest DB integration passed (${checks} free-trading/quest-evidence checks)`,
    );
  } finally {
    tradingSessions.reset();
    const uWhere = { tradingAccountId: u.accountId };
    await db.beginnerQuestAcknowledgement.deleteMany({ where: uWhere });
    await db.conditionalSellOrder.deleteMany({ where: uWhere });
    await db.walletTransaction.deleteMany({ where: uWhere });
    await db.order.deleteMany({ where: uWhere });
    await db.position.deleteMany({ where: uWhere });
    await db.dailyPortfolioSnapshot.deleteMany({ where: uWhere });
    await cleanup(u);
    const where = { tradingAccountId: s.accountId };
    await db.beginnerQuestAcknowledgement.deleteMany({ where });
    await db.protectionChild.deleteMany({ where: { group: where } });
    await db.protectionLeg.deleteMany({ where: { group: where } });
    await db.protectionGroup.deleteMany({ where });
    await db.protectionCommand.deleteMany({ where });
    await db.walletTransaction.deleteMany({ where });
    await db.order.deleteMany({ where });
    await db.position.deleteMany({ where });
    await db.dailyPortfolioSnapshot.deleteMany({ where });
    await cleanup(s);
    const otherWhere = { tradingAccountId: other.accountId };
    await db.futuresConditionalEntry.deleteMany({ where: otherWhere });
    await db.protectionLeg.deleteMany({ where: { group: otherWhere } });
    await db.protectionGroup.deleteMany({ where: otherWhere });
    await db.protectionCommand.deleteMany({ where: otherWhere });
    await db.walletTransaction.deleteMany({ where: otherWhere });
    await db.order.deleteMany({ where: otherWhere });
    await db.position.deleteMany({ where: otherWhere });
    await db.dailyPortfolioSnapshot.deleteMany({ where: otherWhere });
    await cleanup(other);
    await db.assetPriceSnapshot.deleteMany({
      where: { assetId: { in: stocks } },
    });
    await db.asset.deleteMany({ where: { id: { in: stocks } } });
  }
}
main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.fxRateSnapshot.deleteMany({
      where: { id: { in: fxEvidenceIds } },
    });
    await db.$disconnect();
  });
