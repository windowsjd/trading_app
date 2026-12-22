import { useQuery } from '@tanstack/react-query';
import { getAssetDetail } from '../../features/asset/api';
import { findAccountPosition, getTradingAccountPositions } from '../../features/tradingAccount/api';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { useLearningAccess } from '../../features/quest/useLearningAccess';
import QuestTarget from '../../features/quest/QuestTarget';
import { questGuideTarget } from '../../features/quest/questGuideBridge';
import { useTradingGuideFacts } from '../../features/quest/useTradingGuideFacts';
import { semantic } from '../../theme/tokens';
import { financial } from '../../theme/financialColors';
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from '../../theme/native';
import { SafeAreaView, useSafeAreaInsets } from '../../theme/safeArea';
import type { AssetDetailScreenProps } from '../../app/navigation/types';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import { BUY_COLOR, SELL_COLOR } from '../../features/order/sideColors';
import { TEST_IDS } from '../../constants/testIds';
import { formatAssetPrice, formatFixedSignedPercent, getFinancialDirection } from '../../utils/format';
import CTAButton from '../../components/common/CTAButton';
import InlineEmptyState from '../../components/states/InlineEmptyState';
import { AssetMarketChart } from './AssetChartScreen';
import OrderAssetSheet from '../order/OrderAssetSheet';
import GuestSignInSheet from '../../components/guest/GuestSignInSheet';
import { isGuestBrowsing } from '../../features/auth/guestBrowsing';
import { useIsFocused } from '@react-navigation/native';

export default function AssetDetailScreen(props: AssetDetailScreenProps) {
  const { assetId } = props.route.params;
  const focused = useIsFocused();
  // The order screen's asset sheet, opened the way the order screen opens it
  // (every market with its market choice, from any asset): another asset is
  // picked over this screen and the detail is rebuilt for it in place.
  const [assetSheetOpen, setAssetSheetOpen] = useState(false);
  // The sheet never stays over another screen.
  useEffect(() => {
    if (!focused) setAssetSheetOpen(false);
  }, [focused]);
  const selectAsset = (nextAssetId: string) => {
    setAssetSheetOpen(false);
    if (nextAssetId !== assetId) props.navigation.setParams({ assetId: nextAssetId });
  };
  return (
    <>
      {/* Recreate the chart subscription and timeframe state when the pair changes. */}
      <AssetDetailContent key={assetId} {...props} onOpenAssetSheet={() => setAssetSheetOpen(true)} />
      <OrderAssetSheet visible={assetSheetOpen && focused} onClose={() => setAssetSheetOpen(false)} onSelect={selectAsset} />
    </>
  );
}

export function AssetDetailContent({
  route,
  navigation,
  onOpenAssetSheet,
}: AssetDetailScreenProps & { onOpenAssetSheet?: () => void }) {
  const { assetId } = route.params;
  const focused = useIsFocused();
  const { selectedAccountId, selectedAccount, isLoading } = useTradingAccount();
  const accountId =
    selectedAccount?.id === selectedAccountId ? selectedAccountId : null;
  const detail = useQuery({ queryKey: QUERY_KEYS.asset.detail(assetId), queryFn: () => getAssetDetail(assetId) });
  const learning = useLearningAccess(accountId);
  const insets = useSafeAreaInsets();
  // 매수하기 leads to every BUY of this market: open while any of them is (a
  // crypto limit BUY at QUEST 06, a stock market BUY at its own quest).
  const assetType = detail.data?.asset.assetType;
  const buyGate = learning.gate(assetType === 'crypto' ? ['cryptoMarketBuy', 'cryptoLimitBuy']
    : assetType === 'domestic_stock' ? 'krStockMarketBuy' : assetType === 'us_stock' ? 'usStockMarketBuy' : 'allTrading');
  useTradingGuideFacts({ screen: 'asset', accountId: accountId ?? '', assetId, assetType: detail.data?.asset.assetType }, focused);
  // Guest browsing: 매수하기/매도하기 stay pressable and explain that an order
  // needs an account (the sign-in sheet); no order screen, quote or request.
  const guest = isGuestBrowsing();
  const [signInOpen, setSignInOpen] = useState(false);
  useEffect(() => {
    if (!focused) setSignInOpen(false);
  }, [focused]);
  // Reuses the same query key as useSpotChartPriceLines so no duplicate request is issued.
  // Stale time 0 ensures screen re-entry and reconnect refresh immediately; errors clear stale rows.
  const positionQuery = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.positions(accountId ?? '', { assetId, limit: 20 }),
    queryFn: () => getTradingAccountPositions(accountId ?? '', { assetId, limit: 20, offset: 0 }),
    enabled: focused && !guest && !!accountId,
    staleTime: 0,
    refetchOnReconnect: true,
  });
  const positionData =
    !guest &&
    accountId &&
    !positionQuery.isError &&
    positionQuery.data &&
    (!positionQuery.data.tradingAccountId || positionQuery.data.tradingAccountId === accountId)
      ? positionQuery.data
      : undefined;
  const heldPosition = findAccountPosition(positionData, assetId);
  const hasHeldPosition = !!heldPosition && Number(heldPosition.quantity) > 0;
  const heldAvgCost = hasHeldPosition
    ? formatAssetPrice(heldPosition.averageCost, heldPosition.currencyCode, detail.data?.asset.displayPriceDecimals)
    : '-';
  const heldReturnRate = hasHeldPosition && heldPosition.valuation.state !== 'unavailable'
    ? formatFixedSignedPercent(heldPosition.valuation.returnRate)
    : '-';
  const heldDirection = hasHeldPosition && heldPosition.valuation.state !== 'unavailable'
    ? getFinancialDirection(heldPosition.valuation.returnRate)
    : 'neutral';
  const openOrder = (side: 'buy' | 'sell') => {
    if (guest) {
      setSignInOpen(true);
      return;
    }
    if (!accountId) return;
    navigation.navigate('Order', { assetId, accountId, side });
  };

  return (
    // The tab bar is hidden on this screen (MainTabs), so the order bar is the
    // screen's bottom edge: it pads itself by the bottom inset from the same
    // provider the tab bar uses, instead of the native SafeAreaView bottom edge
    // (left Android's buttons under the system navigation bar).
    <SafeAreaView edges={['left', 'right']} style={styles.screen}>
      <View ref={questGuideTarget('asset-viewport')} collapsable={false} style={{ flex: 1 }}>
      <View style={styles.content}>
        <AssetMarketChart
          assetId={assetId}
          variant="detail"
          onChangePair={onOpenAssetSheet}
          onRefreshExtra={!guest && accountId ? positionQuery.refetch : undefined}
          // Holdings, TP/SL and limit review live under the order screen (one place).
          footerContent={!isLoading && !accountId && !guest ? (
            <InlineEmptyState title="계정이 없습니다." message="계정을 개설하면 주문할 수 있습니다." />
          ) : null}
        />
      </View>
      {hasHeldPosition ? (
        <View
          testID="asset-detail-holding-strip"
          accessible
          accessibilityLabel={`내 보유, 평단가 ${heldAvgCost}, 수익률 ${heldReturnRate}`}
          style={styles.holdingStrip}
        >
          <Text style={styles.holdingTag}>내 보유</Text>
          <View style={styles.holdingMetrics}>
            <Text style={styles.holdingMetric}>평단 {heldAvgCost}</Text>
            <Text style={styles.holdingMetric}>
              수익률{' '}
              <Text style={[styles.holdingRate, heldDirection === 'rise' ? styles.up : heldDirection === 'fall' ? styles.down : null]}>
                {heldReturnRate}
              </Text>
            </Text>
          </View>
        </View>
      ) : null}
      <View style={{ ...styles.footer, paddingBottom: styles.footer.paddingBottom + insets.bottom }} testID="asset-order-actions">
        <QuestTarget id="asset-sell" style={styles.actionSlot}><CTAButton
          testID={TEST_IDS.assetDetail.openSellOrder}
          label="매도하기"
          state={accountId || guest ? 'enabled' : 'disabled'}
          onPress={() => openOrder('sell')}
          style={{ ...styles.action, backgroundColor: SELL_COLOR }}
        /></QuestTarget>
        <QuestTarget id="asset-buy" style={styles.actionSlot}><CTAButton
          testID={TEST_IDS.assetDetail.openBuyOrder}
          label="매수하기"
          state={accountId || guest ? 'enabled' : 'disabled'}
          learningHint={buyGate.locked ? buyGate.message : null}
          onPress={() => buyGate.guard(() => openOrder('buy'))}
          style={{ ...styles.action, backgroundColor: BUY_COLOR }}
        /></QuestTarget>
      </View>
    </View>
    {guest ? (
      <GuestSignInSheet testID="asset-sign-in" visible={signInOpen && focused} onClose={() => setSignInOpen(false)}
        message="매수·매도 주문은 로그인한 뒤 나의 가상투자 계정으로 할 수 있습니다." />
    ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, minHeight: 0, backgroundColor: semantic.screen },
  content: { flex: 1, minHeight: 0 },
  holdingStrip: {
    flexShrink: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
    rowGap: 2,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: semantic.border,
    backgroundColor: semantic.surface,
  },
  holdingTag: { fontSize: 12, lineHeight: 18, fontWeight: '700', color: semantic.text, flexShrink: 0 },
  holdingMetrics: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', columnGap: 10, rowGap: 2, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  holdingMetric: { fontSize: 12, lineHeight: 18, color: semantic.secondary, fontVariant: ['tabular-nums'], flexShrink: 1 },
  holdingRate: { fontWeight: '700', fontVariant: ['tabular-nums'] },
  up: { color: financial.rise },
  down: { color: financial.fall },
  footer: {
    flexShrink: 0,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
    borderTopWidth: 1,
    borderTopColor: semantic.border,
    backgroundColor: semantic.surface,
  },
  // Only the row's slots flex (horizontally). A flex: 1 button inside the
  // column-shaped QuestTarget gets a zero vertical basis in native Yoga:
  // the footer measures less than the button's actual minimum/text height.
  // Let the button (or its learning caption group) set the slot's height.
  actionSlot: { flex: 1, minWidth: 0 },
  action: { minWidth: 0, minHeight: 50, paddingHorizontal: 8 },
});
