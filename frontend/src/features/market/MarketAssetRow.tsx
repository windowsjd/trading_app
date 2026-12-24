import { semantic } from '../../theme/tokens';
import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from '../../theme/native';
import ActionPressable from '../../components/common/ActionPressable';

import { TEST_IDS } from '../../constants/testIds';
import {
  getAssetNameSubline,
  getAssetNameDisplay,
  getAssetPriceText,
  getAssetSymbolMarketDisplay,
} from '../../utils/format';
import type { AssetTickerMessage } from '../asset/assetTickerPolicy';
import { getMarketChangeDisplay, getMarketException } from './marketPresentation';
import { getLastSessionCloseLabel } from '../asset/lastSessionClose';
import { getExtendedHoursPriceLabel } from '../asset/extendedHours';
import type { AssetPriceErrorDto, MarketAssetItemDto } from './api';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';
import { mergeMarketAssetTicker } from './mergeMarketAssetTicker';
import AssetLogo from './AssetLogo';
import { FavoriteStarButton } from './FavoriteStar';

type Props = {
  /** REST baseline row — never rebuilt when some other asset ticks. */
  item: MarketAssetItemDto;
  /** This asset's latest realtime ticker, or null. */
  ticker?: AssetTickerMessage | null;
  /** True when this row's realtime price is past the freshness threshold. */
  isStale?: boolean;
  priceError?: AssetPriceErrorDto;
  onPress: (assetId: string) => void;
  /** Defaults to the Spot list ids; other lists keep their own ids. */
  testID?: string;
  changeTestID?: string;
  /** True when the active account holds an open position in this asset/contract. */
  held?: boolean;
  /** The list's last row: no hairline under it. */
  last?: boolean;
  /** Draws the member's star beside the name; without it (the asset picker) there is none. */
  onToggleFavorite?: (assetId: string) => void;
  /** null: not known yet. */
  favorite?: boolean | null;
};

/**
 * One market list row: an open row on the list's canvas, divided from the
 * next by a hairline (none under the last one), never a card of its own.
 *
 * The REST item and this asset's ticker arrive as SEPARATE props and are
 * merged here, inside the row: a BTC tick changes only the BTC row's `ticker`
 * prop, so the memo comparator below short-circuits every other row instead of
 * the screen rebuilding a merged object per row on every tick.
 */
function MarketAssetRowComponent({
  item,
  ticker,
  isStale,
  priceError,
  onPress,
  testID,
  changeTestID,
  held = false,
  last = false,
  onToggleFavorite,
  favorite = false,
}: Props) {
  const displayItem = useMemo(
    () => mergeMarketAssetTicker(item, ticker ?? undefined),
    [item, ticker],
  );
  const nameDisplay = getAssetNameDisplay(displayItem);
  // A US stock shown by its Korean name keeps its English name under it:
  // `(Apple Inc.) · AAPL`. Every other row keeps `symbol · market`.
  const secondLine = getAssetNameSubline(nameDisplay) ?? getAssetSymbolMarketDisplay(displayItem);
  const change = getMarketChangeDisplay(displayItem);
  const exception = getMarketException(displayItem);
  // A closed US market's last confirmed close is named 종가 (no date), never "live".
  // ...and a pre-market/after-hours price is named by its session.
  const lastClose =
    displayItem.price?.state === 'available'
      ? (getLastSessionCloseLabel(displayItem.price) ??
        getExtendedHoursPriceLabel(displayItem.price, displayItem.extendedHoursSession))
      : null;

  return (
    <View>
      <ActionPressable
        testID={testID ?? TEST_IDS.market.item(item.id)}
        // A screen reader names the row and that it opens (its texts make the label).
        accessibilityRole="button"
        style={[styles.itemRow, last && styles.last]}
        onPress={() => onPress(item.id)}
        // VoiceOver reads the row as one element: the star is also its action.
        {...(onToggleFavorite ? {
          accessibilityActions: [{ name: 'favorite', label: favorite ? '즐겨찾기 해제' : '즐겨찾기 추가' }],
          onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => {
            if (event.nativeEvent.actionName === 'favorite') onToggleFavorite(item.id);
          },
        } : {})}
      >
        <View style={styles.leading}>
          <AssetLogo testID={`market-logo-${item.id}`} assetType={displayItem.assetType} market={displayItem.market}
            symbol={displayItem.symbol} name={nameDisplay.primary} />
          <View style={styles.identity}>
            <View style={styles.nameRow}>
              <Text testID={`market-name-${item.id}`} style={styles.itemSymbol}>{nameDisplay.primary}</Text>
              {onToggleFavorite ? (
                <FavoriteStarButton testID={`market-favorite-${item.id}`} name={nameDisplay.primary} on={favorite}
                  onPress={() => onToggleFavorite(item.id)} />
              ) : null}
            </View>
            {secondLine || held ? (
              <View style={styles.metaRow}>
                {secondLine ? (
                  <Text testID={`market-subtitle-${item.id}`} style={styles.helper}>{secondLine}</Text>
                ) : null}
                {held ? (
                  <View testID={`market-held-${item.id}`} style={styles.heldBadge}>
                    <Text style={styles.heldBadgeText}>보유중</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.alignEnd}>
          <Text
            style={[
              styles.itemPrice,
              isStale &&
                displayItem.marketStatus !== 'closed' &&
                styles.itemPriceStale,
            ]}
          >
            {getAssetPriceText(displayItem)}
          </Text>
          <Text testID={changeTestID ?? `market-change-${item.id}`} style={[styles.helper, styles.figure, { color: change.color }]}>{change.text}</Text>
          {lastClose ? (
            <Text testID={`market-last-close-${item.id}`} style={styles.lastClose}>{lastClose}</Text>
          ) : null}
          {exception ? <Text style={styles.exception}>{exception}</Text> : null}
        </View>
      </ActionPressable>
      {priceError && displayItem.price?.state !== 'available' ? (
        <AdminDiagnosticPanel diagnostic={priceError.diagnostic} />
      ) : null}
    </View>
  );
}

export const MarketAssetRow = React.memo(
  MarketAssetRowComponent,
  (previous, next) =>
    previous.item === next.item &&
    // Identity comparison: the store hands out the same ticker object until
    // that asset actually receives a newer accepted ticker.
    (previous.ticker ?? null) === (next.ticker ?? null) &&
    previous.isStale === next.isStale &&
    previous.priceError === next.priceError &&
    previous.onPress === next.onPress &&
    previous.testID === next.testID &&
    previous.changeTestID === next.changeTestID &&
    (previous.held ?? false) === (next.held ?? false) &&
    (previous.last ?? false) === (next.last ?? false) &&
    previous.onToggleFavorite === next.onToggleFavorite &&
    previous.favorite === next.favorite,
);

const styles = StyleSheet.create({
  // The logo's fixed circle and the names; below this width the price column
  // wraps under them (the names alone kept 110 before the logo's 40 + 10).
  // Spare width goes to the names, which share theirs with the star.
  leading: { flexDirection: 'row', alignItems: 'center', gap: 10, flexGrow: 8, flexShrink: 1, flexBasis: 160, minWidth: 0 },
  identity: { flex: 1, minWidth: 0, gap: 2 },
  // The star follows the name (above the line under it, which its touch area overlaps).
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 2, minWidth: 0, zIndex: 1 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 2, minWidth: 0 },
  heldBadge: {
    backgroundColor: semantic.secondaryActionSurface,
    borderRadius: 5,
    paddingHorizontal: 6,
    paddingVertical: 1,
    flexShrink: 0,
  },
  heldBadgeText: { fontSize: 11, lineHeight: 15, fontWeight: '700', color: semantic.secondaryActionForeground },
  // An open row on the list's own canvas (no fill, corner or gap of its own):
  // the content sits on the screen's gutter, rows divided by one hairline.
  itemRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    justifyContent: 'space-between',
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: semantic.border,
  },
  last: { borderBottomWidth: 0 },
  // minWidth: a long one-word name breaks inside its column on the web too, as it does natively.
  itemSymbol: { flexShrink: 1, minWidth: 0, fontSize: 16, fontWeight: '700' },
  itemPrice: { maxWidth: '100%', textAlign: 'right', fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  // Figures keep one column width as they tick.
  figure: { fontVariant: ['tabular-nums'] },
  itemPriceStale: { color: semantic.warning },
  alignEnd: { alignItems: 'flex-end', flexGrow: 1, flexShrink: 1, minWidth: 0, maxWidth: '100%' },
  helper: { fontSize: 14, color: semantic.secondary },
  lastClose: { fontSize: 12, color: semantic.secondary, textAlign: 'right' },
  exception: { fontSize: 12, color: semantic.warning, textAlign: 'right' },
});

export default MarketAssetRow;
