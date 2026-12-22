import { financial } from '../../theme/financialColors';
import { semantic } from '../../theme/tokens';
import React, { useMemo, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from '../../theme/native';
import {
  formatOrderBookCompactQuantity,
  formatOrderBookDecimal,
  normalizeOrderBook,
  type AssetOrderBook,
} from './orderBook';

/** Presentation only: depth never supplies the current price or an order input. */
export default function AssetOrderLadder({
  book,
  statusMessage,
  currentPrice,
}: {
  book: AssetOrderBook | null;
  statusMessage: string | null;
  currentPrice: React.ReactNode;
}) {
  const snapshot = useMemo(
    () => (book ? normalizeOrderBook(book) : null),
    [book],
  );
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const levels = [...(snapshot?.asks ?? []), ...(snapshot?.bids ?? [])];
  // Estimate the inline width needed for tabular digits + compact quantities at
  // the user's actual fontScale. When the available column cannot fit both side
  // by side (e.g., narrow phone with large system font or ultra-long decimal
  // prices), stack price over quantity so horizontal scrolling is never needed.
  const maxPriceChars = Math.max(
    4,
    ...levels.map((row) => formatOrderBookDecimal(row.price).length),
  );
  const maxQuantityChars = Math.max(
    3,
    ...levels.map((row) => formatOrderBookCompactQuantity(row.quantity).length),
  );
  const estimatedInlineWidth = (maxPriceChars + maxQuantityChars) * 6.2 * fontScale + 16;
  const stacked = width > 0 && estimatedInlineWidth > width;
  return (
    <View
      testID="asset-order-book"
      style={styles.container}
      onLayout={(event) => {
        const nextWidth = event.nativeEvent.layout.width;
        if (nextWidth > 0 && Math.abs(nextWidth - width) >= 1) setWidth(nextWidth);
      }}
    >
      {statusMessage ? (
        <Text
          testID="asset-order-book-status"
          accessibilityLiveRegion="polite"
          style={styles.status}
        >
          {statusMessage}
        </Text>
      ) : null}
      {(['asks', 'bids'] as const).map((side) => {
        const ask = side === 'asks';
        const entries = ask
          ? [...(snapshot?.asks ?? [])].reverse()
          : (snapshot?.bids ?? []);
        return (
          <React.Fragment key={side}>
            {!ask ? currentPrice : null}
            {snapshot ? (
              <View style={styles.table} testID={`asset-order-book-${side}`}>
                {ask ? (
                  stacked ? (
                    <View style={styles.headerStacked}>
                      <Text style={styles.columnStacked}>
                        가격 ({snapshot.priceUnit}) / 수량 ({snapshot.quantityUnit})
                      </Text>
                    </View>
                  ) : (
                    <View style={styles.row}>
                      <Text
                        numberOfLines={1}
                        ellipsizeMode="tail"
                        style={[styles.column, styles.priceCol]}
                      >
                        가격 ({snapshot.priceUnit})
                      </Text>
                      <Text
                        numberOfLines={1}
                        ellipsizeMode="tail"
                        style={[styles.column, styles.quantityCol]}
                      >
                        수량 ({snapshot.quantityUnit})
                      </Text>
                    </View>
                  )
                ) : null}
                {entries.map((level, index) => {
                  const rank = ask ? entries.length - index : index + 1;
                  const price = formatOrderBookDecimal(level.price);
                  const exactQuantity = formatOrderBookDecimal(level.quantity);
                  const compactQuantity = formatOrderBookCompactQuantity(level.quantity);
                  return (
                    <View
                      key={rank}
                      testID={`asset-order-book-${side}-${rank}`}
                      accessible
                      accessibilityLabel={`${ask ? '매도' : '매수'} ${rank}호가, 가격 ${price} ${snapshot.priceUnit}, 수량 ${exactQuantity} ${snapshot.quantityUnit}`}
                      style={[
                        stacked ? styles.rowStacked : styles.row,
                        ask ? styles.askRow : styles.bidRow,
                      ]}
                    >
                      <Text
                        style={[
                          styles.number,
                          stacked ? styles.stackedPrice : styles.priceCol,
                          ask ? styles.ask : styles.bid,
                        ]}
                      >
                        {price}
                      </Text>
                      <Text
                        style={[
                          styles.number,
                          stacked ? styles.stackedQuantity : styles.quantityCol,
                        ]}
                      >
                        {compactQuantity}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ) : null}
          </React.Fragment>
        );
      })}
    </View>
  );
}
const styles = StyleSheet.create({
  container: { minWidth: 0, overflow: 'hidden', gap: 4 },
  table: { width: '100%', minWidth: 0 },
  row: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 4,
    minHeight: 23,
    paddingHorizontal: 3,
  },
  rowStacked: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'column',
    alignItems: 'flex-end',
    paddingHorizontal: 4,
    paddingVertical: 3,
    gap: 1,
  },
  headerStacked: { width: '100%', minWidth: 0, paddingHorizontal: 4, paddingVertical: 4 },
  column: {
    fontSize: 10,
    color: semantic.muted,
    textAlign: 'right',
    paddingVertical: 5,
  },
  columnStacked: {
    fontSize: 10,
    color: semantic.muted,
    textAlign: 'right',
  },
  priceCol: { flex: 1.35, minWidth: 0 },
  quantityCol: { flex: 0.9, minWidth: 0 },
  number: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    color: semantic.secondary,
    textAlign: 'right',
    paddingVertical: 3,
  },
  stackedPrice: {
    width: '100%',
    paddingVertical: 0,
  },
  stackedQuantity: {
    width: '100%',
    paddingVertical: 0,
    fontSize: 10,
    color: semantic.muted,
  },
  // Book sides, not order-button roles: asks red, bids blue (green under the
  // Green/Red preference), each side's number and row in the same color.
  ask: { color: financial.askText },
  bid: { color: financial.bidText },
  askRow: { backgroundColor: financial.askSurface },
  bidRow: { backgroundColor: financial.bidSurface },
  status: { fontSize: 11, color: semantic.warning },
});
