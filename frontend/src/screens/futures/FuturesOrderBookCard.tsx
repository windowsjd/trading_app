import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { buildWsUrl } from '../../constants/env';
import AssetOrderLadder from '../../features/asset/AssetOrderLadder';
import { useFuturesOrderBook } from '../../features/futures/useFuturesOrderBook';
import type { OrderPriceTarget } from '../order/OrderAside';

/**
 * The contract's own Binance USDⓈ-M ten-level book, in the Spot ladder, as the
 * left column beside the trade form (the spot order screen's layout).
 * Display only: virtual fills never use these quantities, and the middle
 * row is the Futures Last price this app executes against. Hidden (the
 * header's 호가 toggle, another tab, another screen in front) it draws nothing
 * and holds no subscription. Keyed by instrument by the caller.
 *
 * A tapped row fills the form's price field (`target`) only while the book
 * shown is this contract's and live (no stale or reconnecting notice).
 */
export default function FuturesOrderBookCard({ instrumentId, lastPrice, active, open, target }: {
  instrumentId: string;
  lastPrice: string;
  active: boolean;
  open: boolean;
  target: OrderPriceTarget | null;
}) {
  const wsUrl = useMemo(() => buildWsUrl('/api/v1/ws'), []);
  const { latestOrderBook, statusMessage } = useFuturesOrderBook({
    instrumentId,
    wsUrl: wsUrl ?? '',
    enabled: active && open && !!wsUrl,
  });
  if (!open) return null;
  const book = latestOrderBook?.assetId === instrumentId ? latestOrderBook : null;
  const fillable = !!target && !!book && statusMessage === null;
  return (
    <View style={styles.card} testID="futures-order-book-card">
      <AssetOrderLadder
        book={book}
        statusMessage={statusMessage}
        onSelectPrice={fillable ? target.fill : undefined}
        selectLabel={target?.label}
        currentPrice={
          <View style={styles.current} testID="futures-order-book-last">
            <Text style={styles.label}>현재가 · 선물 Last</Text>
            <Text selectable style={styles.price}>{lastPrice}</Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 8, minWidth: 0 },
  current: { paddingVertical: 12, gap: 2, minWidth: 0 },
  label: { fontSize: 11, color: semantic.muted },
  price: { fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'], color: semantic.text },
});
