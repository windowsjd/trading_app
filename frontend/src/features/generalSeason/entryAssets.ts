import Decimal from 'decimal.js';
import type { TradingAccountPortfolioDto, TradingAccountWalletsDto } from '../tradingAccount/api';

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
const MONEY = /^-?\d+(\.\d+)?$/u;
const money = (value: string | null | undefined) => (typeof value === 'string' && MONEY.test(value) ? new D(value) : null);

export type SeasonEntryAsset = { key: 'cash' | 'domestic' | 'us' | 'crypto' | 'futures'; label: string; valueKrw: string | null };

/**
 * The holdings summary on the season entry screen, in KRW. Every figure is the
 * portfolio's own; the futures wallet's cash is taken out of 현금·외화 and
 * shown with its positions as 선물 자산, so the rows still add up to the total
 * assets. Display only: the season's baseline is measured by the server when
 * the member confirms. A missing part is null, never 0.
 */
export function seasonEntryAssets(
  portfolio: Pick<TradingAccountPortfolioDto, 'summary' | 'allocation'> | undefined,
  wallets: Pick<TradingAccountWalletsDto, 'wallets'> | undefined,
): SeasonEntryAsset[] {
  const { summary, allocation } = portfolio ?? {};
  const known = allocation?.state === 'available' ? allocation : null;
  const futuresCash = futuresCashKrw(summary?.usdCashKrw, wallets);
  const futuresPnl = money(summary?.futuresUnrealizedPnlKrw);
  const cash = money(known?.cashKrwValue);
  return [
    // Until the wallets are read the two cannot be told apart, so neither is shown.
    { key: 'cash', label: '현금·외화', valueKrw: cash && futuresCash ? cash.sub(futuresCash).toFixed(8) : null },
    { key: 'domestic', label: '국내주식', valueKrw: known?.domesticStockValueKrw ?? null },
    { key: 'us', label: '미국주식', valueKrw: known?.usStockValueKrw ?? null },
    { key: 'crypto', label: '암호화폐 현물', valueKrw: known?.cryptoValueKrw ?? null },
    { key: 'futures', label: '선물 자산', valueKrw: futuresCash && futuresPnl ? futuresCash.add(futuresPnl).toFixed(8) : null },
  ];
}

/** The futures wallet's share of the portfolio's USD cash, at the rate the portfolio used. */
function futuresCashKrw(usdCashKrw: string | null | undefined, wallets: Pick<TradingAccountWalletsDto, 'wallets'> | undefined) {
  if (!wallets) return null;
  let total = new D(0);
  let futures = new D(0);
  for (const wallet of wallets.wallets) {
    if (wallet.currencyCode !== 'USD') continue;
    const balance = money(wallet.balanceAmount);
    if (!balance) return null;
    total = total.add(balance);
    if (wallet.walletScope === 'crypto_futures') futures = futures.add(balance);
  }
  if (futures.isZero()) return new D(0);
  const krw = money(usdCashKrw);
  return krw && !total.isZero() ? krw.mul(futures).div(total) : null;
}
