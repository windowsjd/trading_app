import type { PositionItemDto } from './api.ts';
import {
  formatFixedMoneyDecimal,
  formatFixedSignedPercent,
  formatQuantityDecimal,
  getAssetNameDisplay,
  getAssetNameSubline,
  getFinancialDirection,
  normalizeCurrencyCode,
} from '../../utils/format.ts';
import type { PositionValuationDto } from './api.ts';
import { isHeldPosition } from '../tradingAccount/holdings.ts';

export type SpotHoldingDisplay = Pick<PositionItemDto, 'name' | 'symbol' | 'assetType' | 'market' | 'quantity'> & {
  valuation: { state: 'unavailable' } | {
    state: 'available' | 'stale_cache'; priceCurrency: string;
    positionValue: string; positionValueKrw?: string | null; unrealizedPnl: string; returnRate: string;
    diagnostic?: Extract<PositionValuationDto, { state: 'stale_cache' }>['diagnostic'];
  };
};

/** A holding's entire local value and unrealized return come from valuation.
 * Unit prices, quantity and KRW conversion do not determine these display values. */
export function getPositionAssetDisplay(position: SpotHoldingDisplay) {
  isHeldPosition(position);
  const nameDisplay = getAssetNameDisplay(position);
  const name = nameDisplay.primary;
  // A US listing shown by its Korean name keeps `(English) · SYMBOL` under it.
  const englishName = getAssetNameSubline(nameDisplay);
  const unit = position.assetType === 'crypto'
    ? position.market === 'BINANCE' ? position.symbol.replace(/USDT$/u, '') : position.symbol
    : '주';
  const quantity = `보유수량 ${formatQuantityDecimal(position.quantity)} ${unit}`;
  const valuation = position.valuation;
  if (valuation.state === 'unavailable') {
    return { name, englishName, quantity, value: '-', krwValue: null, pnl: '-', returnRate: '-', performance: '-', direction: 'neutral' as const, notice: '현재 시세 조회 불가' };
  }
  const pnl = formatFixedMoneyDecimal(valuation.unrealizedPnl, valuation.priceCurrency, true);
  const returnRate = formatFixedSignedPercent(valuation.returnRate);
  const krwFormatted =
    normalizeCurrencyCode(valuation.priceCurrency) === 'USD' && valuation.positionValueKrw
      ? formatFixedMoneyDecimal(valuation.positionValueKrw, 'KRW')
      : '-';
  return {
    name, englishName, quantity, pnl, returnRate,
    value: formatFixedMoneyDecimal(valuation.positionValue, valuation.priceCurrency),
    krwValue: krwFormatted !== '-' ? `약 ${krwFormatted}` : null,
    performance: `${pnl} (${returnRate})`,
    direction: getFinancialDirection(valuation.unrealizedPnl),
    notice: valuation.state === 'stale_cache' ? '이전 시세 · 최신 시세 확인 불가' : null,
  };
}
