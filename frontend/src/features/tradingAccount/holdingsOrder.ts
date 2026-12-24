import Decimal from 'decimal.js';
import type { PositionItemDto } from '../position/api';
import type { FxRateDto } from '../wallet/api';
import { isPreviewFxAvailable } from './indicativePreview.ts';

/**
 * The order screen's 보유 tab (2026-12-24): the account's other holdings by
 * purchase amount (averageCost × quantity), largest first. Display order only
 * — nothing here is a valuation, a total or an order input, and Home keeps its
 * own order.
 *
 * KRW and USD purchase amounts are compared only through a usable USD/KRW rate
 * (`isPreviewFxAvailable`: available, USD→KRW, positive, not expired). Without
 * one no cross-currency order is made up: each currency is ordered on its own,
 * KRW first, and the caller says so. A purchase amount that cannot be computed
 * sorts after its currency's computable ones; ties keep the server's order.
 */
export type HoldingsOrderGroup<T> = { currency: string; positions: T[] };
export type HoldingsOrder<T> =
  | { kind: 'compared'; positions: T[] }
  | { kind: 'byCurrency'; groups: HoldingsOrderGroup<T>[] };

const D = Decimal.clone({ precision: 40 });
const AMOUNT = /^\d+(\.\d+)?$/u;

type Purchasable = Pick<PositionItemDto, 'averageCost' | 'quantity' | 'currencyCode'>;

/** averageCost × quantity, or null when either is not a plain non-negative number. */
export function holdingPurchaseAmount(position: Pick<PositionItemDto, 'averageCost' | 'quantity'>): Decimal | null {
  if (!AMOUNT.test(position.averageCost ?? '') || !AMOUNT.test(position.quantity ?? '')) return null;
  return new D(position.averageCost).mul(position.quantity);
}

function byAmount<T>(items: Array<{ item: T; index: number; amount: Decimal | null }>) {
  return [...items].sort((a, b) => {
    if (a.amount && b.amount) return b.amount.cmp(a.amount) || a.index - b.index;
    if (a.amount) return -1;
    if (b.amount) return 1;
    return a.index - b.index;
  }).map((entry) => entry.item);
}

export function orderHoldingsByPurchase<T extends Purchasable>(
  positions: readonly T[],
  usdKrw: FxRateDto | null | undefined,
  now: number,
): HoldingsOrder<T> {
  const currencies = [...new Set(positions.map((position) => position.currencyCode))];
  const rate = isPreviewFxAvailable(usdKrw, now) && usdKrw ? new D(usdKrw.rate) : null;
  const comparable = currencies.length <= 1 || (!!rate && currencies.every((currency) => currency === 'KRW' || currency === 'USD'));
  if (comparable) {
    return {
      kind: 'compared',
      positions: byAmount(positions.map((item, index) => {
        const amount = holdingPurchaseAmount(item);
        return { item, index, amount: amount && item.currencyCode === 'USD' && rate && currencies.length > 1 ? amount.mul(rate) : amount };
      })),
    };
  }
  const order = (currency: string) => (currency === 'KRW' ? 0 : currency === 'USD' ? 1 : 2);
  return {
    kind: 'byCurrency',
    groups: [...currencies].sort((a, b) => order(a) - order(b) || a.localeCompare(b)).map((currency) => ({
      currency,
      positions: byAmount(positions.map((item, index) => ({ item, index, amount: holdingPurchaseAmount(item) }))
        .filter((entry) => entry.item.currencyCode === currency)),
    })),
  };
}
