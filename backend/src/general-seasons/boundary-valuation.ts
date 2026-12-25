import {
  CurrencyCode,
  Prisma,
  type AssetType,
  type FuturesDirection,
  type WalletScope,
} from '../generated/prisma/client';
import { formatMoneyScale8 } from '../fx/fx-decimal-policy';
import { futuresPnl } from '../futures/futures-math';
import { calculatePositionValuation } from '../portfolio/portfolio-valuation.policy';

/**
 * One general account AS OF a past instant T (docs/general-season-contract.md
 * §3). A boundary is always settled late, so nothing here is "now": balances
 * and quantities are rebuilt from today's by taking back every ledger row and
 * fill stamped at or after T. The caller holds the account row lock, which
 * every one of those writers takes.
 */

export type BoundaryAsset = {
  id: string;
  assetType: AssetType;
  market: string;
  currencyCode: CurrencyCode;
  priceCurrency: CurrencyCode;
  settlementCurrency: CurrencyCode;
};

export type BoundaryHoldings = {
  wallets: Array<{
    walletScope: WalletScope;
    currencyCode: CurrencyCode;
    balance: Prisma.Decimal;
  }>;
  positions: Array<{ asset: BoundaryAsset; quantity: Prisma.Decimal }>;
  futures: Array<{
    instrumentId: string;
    direction: FuturesDirection;
    quantity: Prisma.Decimal;
    averageEntryPrice: Prisma.Decimal;
  }>;
};

const ZERO = new Prisma.Decimal(0);

export async function readHoldingsAsOf(
  tx: Pick<
    Prisma.TransactionClient,
    | 'cashWallet'
    | 'walletTransaction'
    | 'position'
    | 'order'
    | 'asset'
    | 'futuresPosition'
  >,
  tradingAccountId: string,
  at: Date,
): Promise<BoundaryHoldings> {
  const wallets = await tx.cashWallet.findMany({
    where: { tradingAccountId },
    select: {
      id: true,
      walletScope: true,
      currencyCode: true,
      balanceAmount: true,
    },
    orderBy: { id: 'asc' },
  });
  const later = await tx.walletTransaction.groupBy({
    by: ['walletId', 'direction'],
    where: { tradingAccountId, occurredAt: { gte: at } },
    _sum: { amount: true },
  });

  const quantities = new Map<string, Prisma.Decimal>();
  for (const row of await tx.position.findMany({
    where: { tradingAccountId, quantity: { not: 0 } },
    select: { assetId: true, quantity: true },
  }))
    quantities.set(row.assetId, row.quantity);
  const fills = await tx.order.findMany({
    where: { tradingAccountId, status: 'executed', executedAt: { gte: at } },
    select: {
      assetId: true,
      side: true,
      quantity: true,
      executedQuantity: true,
    },
  });
  for (const fill of fills) {
    const quantity = fill.executedQuantity ?? fill.quantity;
    const held = quantities.get(fill.assetId) ?? ZERO;
    quantities.set(
      fill.assetId,
      fill.side === 'buy' ? held.sub(quantity) : held.add(quantity),
    );
  }
  const heldIds = [...quantities]
    .filter(([, quantity]) => !quantity.isZero())
    .map(([assetId]) => assetId);
  const assets = heldIds.length
    ? await tx.asset.findMany({
        where: { id: { in: heldIds } },
        select: {
          id: true,
          assetType: true,
          market: true,
          currencyCode: true,
          priceCurrency: true,
          settlementCurrency: true,
        },
      })
    : [];

  // Lifetimes open at T, each in the state its last execution before T left.
  const lifetimes = await tx.futuresPosition.findMany({
    where: {
      tradingAccountId,
      OR: [{ closedAt: null }, { closedAt: { gte: at } }],
    },
    select: {
      instrumentId: true,
      direction: true,
      executions: {
        where: { executedAt: { lt: at } },
        orderBy: [{ executedAt: 'desc' }, { createdAt: 'desc' }],
        take: 1,
        select: { positionQuantityAfter: true, averageEntryPriceAfter: true },
      },
    },
  });

  return {
    wallets: wallets.map((wallet) => ({
      walletScope: wallet.walletScope,
      currencyCode: wallet.currencyCode,
      balance: later
        .filter((sum) => sum.walletId === wallet.id)
        .reduce(
          (balance, sum) =>
            sum.direction === 'credit'
              ? balance.sub(sum._sum.amount ?? 0)
              : balance.add(sum._sum.amount ?? 0),
          wallet.balanceAmount,
        ),
    })),
    positions: assets.map((asset) => ({
      asset,
      quantity: quantities.get(asset.id)!,
    })),
    futures: lifetimes.flatMap(({ instrumentId, direction, executions }) =>
      executions[0]?.positionQuantityAfter.gt(0)
        ? [
            {
              instrumentId,
              direction,
              quantity: executions[0].positionQuantityAfter,
              averageEntryPrice: executions[0].averageEntryPriceAfter,
            },
          ]
        : [],
    ),
  };
}

export type BoundaryPrices = {
  /** Asset id → price in the asset's price currency. */
  assets: ReadonlyMap<string, Prisma.Decimal>;
  /** Futures instrument id → Mark price (USD). */
  marks: ReadonlyMap<string, Prisma.Decimal>;
  usdKrw: Prisma.Decimal | null;
};

export function needsUsdKrw(holdings: BoundaryHoldings): boolean {
  return (
    holdings.futures.length > 0 ||
    holdings.wallets.some(
      (wallet) => wallet.currencyCode === 'USD' && !wallet.balance.isZero(),
    ) ||
    holdings.positions.some(({ asset }) => priceCurrency(asset) === 'USD')
  );
}

const priceCurrency = (asset: BoundaryAsset) =>
  asset.priceCurrency ?? asset.currencyCode;

/**
 * KRW cash + USD cash, holdings and Futures unrealized PnL at one USD/KRW —
 * the live portfolio total's own components and helpers, so an unchanged
 * account reads the same here and on Home. Null when a price is missing.
 */
export function totalAssetAt(
  holdings: BoundaryHoldings,
  prices: BoundaryPrices,
): Prisma.Decimal | null {
  if (needsUsdKrw(holdings) && !prices.usdKrw) return null;
  let total = ZERO;
  for (const { currencyCode, balance } of holdings.wallets)
    total = total.add(
      currencyCode === CurrencyCode.KRW
        ? balance
        : balance.mul(prices.usdKrw ?? 0),
    );
  for (const { asset, quantity } of holdings.positions) {
    const currentPrice = prices.assets.get(asset.id);
    if (!currentPrice) return null;
    total = total.add(
      calculatePositionValuation({
        quantity,
        averageCost: ZERO,
        currentPrice,
        currencyCode: priceCurrency(asset),
        usdKrwRate: prices.usdKrw,
      }).marketValueKrw,
    );
  }
  let futuresUsd = ZERO;
  for (const position of holdings.futures) {
    const mark = prices.marks.get(position.instrumentId);
    if (!mark) return null;
    futuresUsd = futuresUsd.add(
      futuresPnl(
        position.direction,
        position.averageEntryPrice,
        mark,
        position.quantity,
      ),
    );
  }
  return new Prisma.Decimal(
    formatMoneyScale8(total.add(futuresUsd.mul(prices.usdKrw ?? 0))),
  );
}
