import { financial } from '../../theme/financialColors.ts';
import { semantic } from '../../theme/tokens.ts';
import { formatFixedSignedPercent } from '../../utils/format.ts';
import { getAssetTradingWarning } from '../asset/tradingUx.ts';
import { getExtendedHoursSessionLabel } from '../asset/extendedHours.ts';
import type { AssetTickerMessage } from '../asset/assetTickerPolicy';
import type { AssetType, MarketAssetItemDto } from './api';
import { mergeMarketAssetTicker } from './mergeMarketAssetTicker.ts';

/** Presentation only: the paired price/changeRate has already passed ticker policy. */
export function getMarketChangeDisplay(item: MarketAssetItemDto) {
  const value = item.price?.state === 'available' ? item.price.changeRate : null;
  const rate = value?.trim() ? Number(value) : NaN;
  if (!Number.isFinite(rate)) return { text: '-', color: semantic.secondary };
  const text = formatFixedSignedPercent(value);
  return {
    text,
    color: text.startsWith('+') ? financial.rise : text.startsWith('-') ? financial.fall : semantic.secondary,
  };
}

/** Keep exceptional restrictions visible without replacing the price or change. */
export function getMarketException(item: MarketAssetItemDto): string | null {
  if (item.isActive === false) return '비활성 종목';
  if (item.marketStatus === 'unknown') return '시장 상태 확인 불가';
  if (item.price?.state !== 'available') return '시세 확인 불가';
  const reason = item.tradeBlockedReason?.trim().toUpperCase();
  if (reason === 'MARKET_CLOSED' && item.marketStatus === 'closed') return null;
  if (!getAssetTradingWarning(item)) return null;
  if (reason === 'PRICE_UNAVAILABLE') return '시세 확인 불가';
  if (reason === 'PRICE_STALE') return '시세 지연';
  return '거래 제한';
}

export type MarketSessionTone = 'open' | 'closed' | 'unknown';

const SESSION_TONE_COLOR: Record<MarketSessionTone, string> = {
  open: semantic.success,
  closed: semantic.error,
  unknown: semantic.secondary,
};

/** Consensus of authoritative loaded rows, using the same accepted overlay as each row.
 * No clock/calendar inference, or assumption that one symbol speaks for the tab.
 * Color reflects market operating status only (independent of account trading restrictions). */
export function getMarketSessionDisplay(
  assetType: AssetType,
  items: readonly MarketAssetItemDto[],
  tickers: ReadonlyMap<string, AssetTickerMessage>,
): { label: string; tone: MarketSessionTone; color: string } {
  const result = (label: string, tone: MarketSessionTone) => ({
    label,
    tone,
    color: SESSION_TONE_COLOR[tone],
  });
  const rows = items.filter((item) => item.assetType === assetType)
    .map((item) => mergeMarketAssetTicker(item, tickers.get(item.id)));
  const states = new Set(rows.map((row) => row.marketStatus));
  if (!states.size) return result('시장 상태 확인 중', 'unknown');
  if (states.has('unknown')) return result('시장 상태 확인 불가', 'unknown');
  if (states.size !== 1) return result('시장 상태 확인 중', 'unknown');
  if (assetType === 'crypto') {
    return states.has('always_open')
      ? result('24시간 거래', 'open')
      : result('시장 상태 확인 불가', 'unknown');
  }
  if (states.has('open')) return result('정규장 · 거래 중', 'open');
  if (states.has('closed')) {
    // US pre-market/after-hours, only when every row agrees (server state).
    const sessions = new Set(rows.map((row) => row.extendedHoursSession ?? null));
    const extended = sessions.size === 1 ? getExtendedHoursSessionLabel([...sessions][0]) : null;
    return extended
      ? result(`${extended} · 시간외 거래`, 'open')
      : result('휴장 · 거래 종료', 'closed');
  }
  return result('시장 상태 확인 불가', 'unknown');
}

export function getMarketSessionLabel(assetType: AssetType, items: readonly MarketAssetItemDto[], tickers: ReadonlyMap<string, AssetTickerMessage>): string {
  return getMarketSessionDisplay(assetType, items, tickers).label;
}
