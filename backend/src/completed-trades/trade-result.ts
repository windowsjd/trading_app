import { returnRate } from '../friends/friend-completed-trades';
import {
  futuresDecimal,
  futuresMoney,
  marginCeil,
} from '../futures/futures-math';
import { presentFuturesInstrument } from '../futures/futures.presenter';
import { Prisma } from '../generated/prisma/client';
import {
  averagePrice,
  type CompletedTradeOptions,
  type FuturesClosing,
  type OwnCompletedTrade,
  readCompletedTradeRecords,
} from './own-completed-trades';

/**
 * The result of one trade by its key (docs/completed-trades-share-contract.md
 * 「One trade's result」): what the success and share screens and a league chat
 * show. A trade that closed the whole holding or position is the completed
 * trade itself, unchanged; one that closed a part is that sale or close alone:
 *
 * - Spot: the SELL's stored realized PnL over the cost of what it sold (net
 *   amount less that PnL). An order without a stored PnL has no result.
 * - Futures: the close's realized PnL less its own fee and less the entry fees
 *   paid so far for the closed quantity, over quantity × entry price ÷
 *   leverage. Entry fees follow the position the way its average entry price
 *   does: every close takes its share of what is left, so the parts of a
 *   lifetime add up to its fees.
 *
 * How much of the holding was sold is only told when the stored fills prove
 * it. Read inside the caller's snapshot; nothing is estimated or written.
 */
export type TradeKey = {
  kind: 'spot' | 'futures' | 'order' | 'execution';
  id: string;
};
const TRADE_KEY = /^(spot|futures|order|execution):([A-Za-z0-9_-]{1,64})$/;

/** `spot:<assetId>`, `futures:<positionId>` (the completed-trades list),
 * `order:<orderId>`, `execution:<executionId>`. */
export function parseTradeKey(value: unknown): TradeKey | null {
  const match = typeof value === 'string' ? TRADE_KEY.exec(value) : null;
  return match && { kind: match[1] as TradeKey['kind'], id: match[2] };
}

/** One sale or close of a part; `percent` of the holding, two places. */
export type TradePart = { percent: string | null };
type Spot = Extract<OwnCompletedTrade, { kind: 'spot' }>;
type Futures = Extract<OwnCompletedTrade, { kind: 'futures' }>;
export type TradeResult =
  | (Spot & { partial: TradePart | null })
  | (Futures & FuturesClosing & { partial: TradePart | null });

type Tx = Prisma.TransactionClient;
type Options = Pick<CompletedTradeOptions, 'spotSince' | 'spotDisplayDecimals'>;

export async function readTradeResult(
  tx: Tx,
  tradingAccountId: string,
  key: TradeKey,
  options: Options,
): Promise<TradeResult | null> {
  switch (key.kind) {
    case 'spot':
      return readCompleted(tx, tradingAccountId, options, { assetId: key.id });
    case 'futures':
      return readCompleted(tx, tradingAccountId, options, {
        positionId: key.id,
      });
    case 'order':
      return readSale(tx, tradingAccountId, key.id, options);
    case 'execution':
      return readClose(tx, tradingAccountId, key.id, options);
  }
}

async function readCompleted(
  tx: Tx,
  tradingAccountId: string,
  options: Options,
  only: CompletedTradeOptions['only'],
): Promise<TradeResult | null> {
  const { records } = await readCompletedTradeRecords(tx, tradingAccountId, {
    ...options,
    only,
  });
  const record = records.at(0);
  if (!record) return null;
  return record.item.kind === 'spot'
    ? { ...record.item, partial: null }
    : { ...record.item, ...record.closing!, partial: null };
}

type Fill = {
  id: string;
  side: 'buy' | 'sell';
  quantity: Prisma.Decimal;
  grossAmount: Prisma.Decimal | null;
  executedAt: Date;
};
const ZERO = new Prisma.Decimal(0);
const percentOf = (part: Prisma.Decimal, whole: Prisma.Decimal) =>
  part.div(whole).mul(100).toDecimalPlaces(2).toFixed(2);

/**
 * The holding just before one sale, replayed from the epoch's fills: its
 * quantity and its average executed BUY price. null unless the fills have one
 * order in time and end at exactly what the account holds now.
 */
export function holdingBefore(
  fills: Fill[],
  orderId: string,
  heldNow: Prisma.Decimal,
): { quantity: Prisma.Decimal; averageBuyPrice: string | null } | null {
  let held = ZERO;
  // Gross cost of the units held; null once a BUY lacks its gross amount.
  let cost: Prisma.Decimal | null = ZERO;
  let before: ReturnType<typeof holdingBefore> = null;
  let last: number | null = null;
  for (const fill of fills) {
    if (fill.executedAt.getTime() === last) return null;
    last = fill.executedAt.getTime();
    if (fill.side === 'buy') {
      held = held.add(fill.quantity);
      cost = cost && fill.grossAmount && cost.add(fill.grossAmount);
      continue;
    }
    if (fill.quantity.gt(held)) return null;
    if (fill.id === orderId)
      before = { quantity: held, averageBuyPrice: averagePrice(cost, held) };
    const left = held.sub(fill.quantity);
    cost = left.eq(0) ? ZERO : cost && cost.mul(left).div(held);
    held = left;
  }
  return held.eq(heldNow) ? before : null;
}

async function readSale(
  tx: Tx,
  tradingAccountId: string,
  orderId: string,
  options: Options,
): Promise<TradeResult | null> {
  const order = await tx.order.findFirst({
    where: {
      id: orderId,
      tradingAccountId,
      side: 'sell',
      status: 'executed',
      ...(options.spotSince ? { executedAt: { gt: options.spotSince } } : {}),
    },
    select: {
      assetId: true,
      quantity: true,
      executedQuantity: true,
      currencyCode: true,
      grossAmount: true,
      netAmount: true,
      realizedPnl: true,
      executedAt: true,
      asset: {
        select: { symbol: true, name: true, market: true, assetType: true },
      },
    },
  });
  if (!order?.executedAt) return null;
  const { assetId, asset, executedAt } = order;
  const position = await tx.position.findUnique({
    where: { tradingAccountId_assetId: { tradingAccountId, assetId } },
    select: { quantity: true },
  });
  if (!position) return null;
  if (position.quantity.eq(0)) {
    const completed = await readCompleted(tx, tradingAccountId, options, {
      assetId,
    });
    if (completed?.kind === 'spot' && completed.lastSellOrderId === orderId)
      return completed;
  }
  const fills = await tx.$queryRaw<Fill[]>`
    SELECT o.id, o.side::text AS "side",
           COALESCE(o.executed_quantity, o.quantity) AS "quantity",
           o.gross_amount AS "grossAmount", o.executed_at AS "executedAt"
    FROM orders o
    WHERE o.trading_account_id = ${tradingAccountId}
      AND o.asset_id = ${assetId} AND o.status = 'executed'
      AND o.executed_at > ${options.spotSince ?? new Date(0)}::timestamp
    ORDER BY o.executed_at, o.id`;
  const before = holdingBefore(fills, orderId, position.quantity);
  const quantity = order.executedQuantity ?? order.quantity;
  // It sold everything: only the completed trade above is its result.
  const soldAll = before
    ? before.quantity.eq(quantity)
    : position.quantity.eq(0) &&
      fills.findLast((fill) => fill.side === 'sell')?.id === orderId;
  if (soldAll || !order.realizedPnl || !order.netAmount) return null;
  const basis = order.netAmount.sub(order.realizedPnl);
  const rate = returnRate(order.realizedPnl, basis);
  if (rate === null) return null;
  return {
    kind: 'spot',
    key: `order:${orderId}`,
    assetId,
    ...asset,
    currencyCode: order.currencyCode,
    buyAmount: basis.toFixed(8),
    realizedPnl: order.realizedPnl.toFixed(8),
    returnRate: rate,
    completedAt: executedAt.toISOString(),
    lastSellOrderId: orderId,
    averageBuyPrice: before?.averageBuyPrice ?? null,
    averageSellPrice: averagePrice(order.grossAmount, quantity),
    displayPriceDecimals: options.spotDisplayDecimals(asset),
    partial: { percent: before && percentOf(quantity, before.quantity) },
  };
}

async function readClose(
  tx: Tx,
  tradingAccountId: string,
  executionId: string,
  options: Options,
): Promise<TradeResult | null> {
  const close = await tx.futuresExecution.findFirst({
    where: { id: executionId, tradingAccountId },
    include: { instrument: { include: { underlyingAsset: true } } },
  });
  if (close?.operation === 'close')
    return readCompleted(tx, tradingAccountId, options, {
      positionId: close.positionId,
    });
  if (
    close?.operation !== 'reduce' ||
    close.instrument.settlementCurrency !== 'USD'
  )
    return null;
  const fills = await tx.futuresExecution.findMany({
    where: { tradingAccountId, positionId: close.positionId },
    orderBy: [{ executedAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      operation: true,
      quantity: true,
      feeAmount: true,
      positionQuantityAfter: true,
    },
  });
  const share = entryFeeShare(fills, executionId);
  if (!share) return null;
  const { quantity } = close;
  const fees = futuresMoney(share.fee.add(close.feeAmount));
  const net = futuresMoney(futuresDecimal(close.realizedPnl).sub(fees));
  const margin = marginCeil(
    futuresDecimal(quantity)
      .mul(close.averageEntryPriceAfter)
      .div(close.leverage),
  );
  const { underlying } = presentFuturesInstrument(close.instrument);
  const { underlyingAsset: asset } = close.instrument;
  return {
    kind: 'futures',
    key: `execution:${executionId}`,
    assetId: asset.id,
    symbol: asset.symbol,
    name: asset.name,
    market: asset.market,
    direction: close.direction,
    currencyCode: 'USD',
    entryMargin: margin.toFixed(8),
    realizedPnl: net.toFixed(8),
    returnRate: returnRate(net, margin),
    positionId: close.positionId,
    leverage: close.leverage,
    marginMode: close.marginMode,
    closeKind: 'closed',
    completedAt: close.executedAt.toISOString(),
    averageEntryPrice: close.averageEntryPriceAfter.toFixed(8),
    averageExitPrice: close.executionPrice.toFixed(8),
    displayPriceDecimals: underlying.displayPriceDecimals,
    closedQuantity: quantity.toFixed(8),
    feeAmount: fees.toFixed(8),
    closeCount: 1,
    partial: { percent: percentOf(quantity, share.held) },
  };
}

/** The entry fees that belong to one partial close and the quantity held just
 * before it; null when the stored quantities do not add up. */
export function entryFeeShare(
  fills: Array<{
    id: string;
    operation: 'open' | 'increase' | 'reduce' | 'close';
    quantity: Prisma.Decimal;
    feeAmount: Prisma.Decimal;
    positionQuantityAfter: Prisma.Decimal;
  }>,
  executionId: string,
): { fee: Prisma.Decimal; held: Prisma.Decimal } | null {
  let held = futuresDecimal('0');
  let fees = futuresDecimal('0');
  for (const fill of fills) {
    const entry = fill.operation === 'open' || fill.operation === 'increase';
    const before = held;
    held = entry ? held.add(fill.quantity) : held.sub(fill.quantity);
    if (held.lt(0) || !held.eq(fill.positionQuantityAfter)) return null;
    if (entry) {
      fees = fees.add(fill.feeAmount);
      continue;
    }
    const left = fees.mul(held).div(before);
    if (fill.id === executionId) return { fee: fees.sub(left), held: before };
    fees = left;
  }
  return null;
}
