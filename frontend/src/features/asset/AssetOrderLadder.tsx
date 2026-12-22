import { financial } from '../../theme/financialColors';
import { semantic } from '../../theme/tokens';
import React, { useMemo, useState } from 'react';
import {
  ScrollView,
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
  const priceWidth =
    Math.max(
      5,
      ...levels.map((row) => formatOrderBookDecimal(row.price).length),
    ) *
      6 *
      fontScale +
    8;
  const quantityWidth =
    Math.max(
      4,
      ...levels.map((row) => formatOrderBookCompactQuantity(row.quantity).length),
    ) *
      6 *
      fontScale +
    8;
  const tableWidth = Math.max(width, priceWidth + quantityWidth);
  const overflowing = width > 0 && tableWidth > width;
  return (
    <View
      testID="asset-order-book"
      style={styles.container}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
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
              <ScrollView
                horizontal
                nestedScrollEnabled
                scrollEnabled={overflowing}
                showsHorizontalScrollIndicator={overflowing}
                testID={`asset-order-book-${side}-scroll`}
                style={styles.scroll}
              >
                <View
                  style={{ width: tableWidth }}
                  testID={`asset-order-book-${side}`}
                >
                  {ask ? (
                    <View style={styles.row}>
                      <Text
                        numberOfLines={1}
                        ellipsizeMode="tail"
                        style={[styles.column, { width: priceWidth }]}
                      >
                        가격 ({snapshot.priceUnit})
                      </Text>
                      <Text
                        numberOfLines={1}
                        ellipsizeMode="tail"
                        style={[
                          styles.column,
                          { flex: 1, minWidth: quantityWidth },
                        ]}
                      >
                        수량 ({snapshot.quantityUnit})
                      </Text>
                    </View>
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
                          styles.row,
                          ask ? styles.askRow : styles.bidRow,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.number,
                            { width: priceWidth },
                            ask ? styles.ask : styles.bid,
                          ]}
                        >
                          {price}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.number,
                            { flex: 1, minWidth: quantityWidth },
                          ]}
                        >
                          {compactQuantity}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </ScrollView>
            ) : null}
          </React.Fragment>
        );
      })}
    </View>
  );
}
const styles = StyleSheet.create({
  container: { minWidth: 0, overflow: 'hidden', gap: 4 },
  scroll: { flexGrow: 0, width: '100%' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 23 },
  column: {
    fontSize: 10,
    color: semantic.muted,
    textAlign: 'right',
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  number: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    color: semantic.secondary,
    textAlign: 'right',
    paddingHorizontal: 4,
    paddingVertical: 3,
    flexShrink: 0,
  },
  // Book sides, not order-button roles: asks red, bids blue (green under the
  // Green/Red preference), each side's number and row in the same color.
  ask: { color: financial.askText },
  bid: { color: financial.bidText },
  askRow: { backgroundColor: financial.askSurface },
  bidRow: { backgroundColor: financial.bidSurface },
  status: { fontSize: 11, color: semantic.warning },
});
