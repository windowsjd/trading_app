import React, { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { View, Text, StyleSheet } from '../../theme/native';
import { primaryGradient, semantic } from '../../theme/tokens';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { getAssets, type AssetType } from '../../features/market/api';
import { marketSortParams } from '../../features/market/marketSort';
import { getMarketChangeDisplay, getMarketException } from '../../features/market/marketPresentation';
import { getAssetNameDisplay, getAssetNameSubline, getAssetPriceText, getAssetSymbolMarketDisplay } from '../../utils/format';
import AssetLogo from '../../features/market/AssetLogo';
import ActionPressable from '../../components/common/ActionPressable';
import SegmentedControl from '../../components/common/SegmentedControl';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';
import ErrorState from '../../components/states/ErrorState';
import InlineEmptyState from '../../components/states/InlineEmptyState';
import SectionSkeleton from '../../components/states/SectionSkeleton';
import { GUEST_LIST_REFRESH_MS, guestRefetchInterval, isGuestBrowsing, isGuestSignInRequired, retryGuestRead } from '../../features/auth/guestBrowsing';

const CATEGORIES: { key: AssetType; label: string }[] = [
  { key: 'domestic_stock', label: '국내주식' },
  { key: 'us_stock', label: '미국주식' },
  { key: 'crypto', label: '암호화폐' },
];

export function useHomeHotMarket(enabled: boolean) {
  const [assetType, setAssetType] = useState<AssetType>('domestic_stock');
  const refreshingCategory = useRef<AssetType | null>(null);
  const params = { ...marketSortParams('turnover_desc'), assetType, withPrice: true, limit: 5, offset: 0 };
  const query = useQuery({
    // Market uses an infinite shape. Keep its resource prefix, but never share
    // a single-page result with its pages/pageParams cache.
    queryKey: QUERY_KEYS.market.assetPreview(params),
    queryFn: () => getAssets({ ...params, sortRefresh: refreshingCategory.current === assetType }),
    enabled,
    // A guest's 401 is "sign in to see this market", not a blip to retry; with
    // no socket, a guest's shown TOP 5 re-reads itself (`enabled` = in front).
    ...(isGuestBrowsing() ? { retry: retryGuestRead, refetchInterval: guestRefetchInterval(enabled, GUEST_LIST_REFRESH_MS) } : {}),
  });
  const refetch = async (options?: { cancelRefetch?: boolean }) => {
    refreshingCategory.current = assetType;
    try { return await query.refetch(options); }
    finally { refreshingCategory.current = null; }
  };
  return { assetType, setAssetType, query, refreshQuery: { ...query, refetch, enabled } };
}

export type HomeHotMarketData = ReturnType<typeof useHomeHotMarket>;

export default function HomeHotMarket({ hot, onOpenAsset, onOpenMarket }: {
  hot: HomeHotMarketData;
  onOpenAsset: (assetId: string) => void;
  onOpenMarket: (assetType: AssetType) => void;
}) {
  const { assetType, setAssetType, query } = hot;
  // The server sorts its whole universe before slicing. Only omit unusable
  // turnover evidence; never sort locally or fill the list from another page.
  const assets = query.data?.assets.filter(item => item.isActive && item.assetType === assetType &&
    typeof item.turnover === 'string' && /^\d+(\.\d+)?$/.test(item.turnover.trim())) ?? [];
  const category = CATEGORIES.find(item => item.key === assetType);
  return (
    <View testID="home-hot" style={styles.card}>
      <Text accessibilityRole="header" style={styles.heading}>HOT 🔥</Text>
      <SegmentedControl testID="home-hot-tabs" accessibilityLabel="HOT 시장" value={assetType} onChange={setAssetType}
        options={CATEGORIES.map(item => ({ key: item.key, label: item.label, testID: `home-hot-tab-${item.key}` }))} />
      <Text style={styles.caption}>거래대금 TOP 5</Text>
      {query.isLoading ? <SectionSkeleton lines={3} /> : null}
      {/* A market not served to signed-out visitors (guest browsing) is a
          sign-in notice, never a failure. */}
      {query.isError && isGuestSignInRequired(query.error)
        ? <InlineEmptyState testID="home-hot-sign-in" title={`로그인하면 ${category?.label ?? ''} 거래대금 TOP 5를 확인할 수 있습니다.`} />
        : query.isError ? <ErrorState title="HOT 종목을 불러오지 못했습니다."
          onRetry={() => void hot.refreshQuery.refetch()} diagnosticError={query.error} /> : null}
      {!query.isLoading && !query.isError && !assets.length ? <InlineEmptyState message="거래대금을 확인할 수 있는 종목이 없습니다." /> : null}
      {assets.map((item, index) => {
        const nameDisplay = getAssetNameDisplay(item);
        const name = nameDisplay.primary;
        // A KRX listing shows its code under its name, as in the market list.
        const caption = nameDisplay.code ? getAssetNameSubline(nameDisplay) : getAssetSymbolMarketDisplay(item);
        const price = getAssetPriceText(item);
        const change = getMarketChangeDisplay(item);
        const exception = getMarketException(item);
        const priceError = query.data?.priceErrors?.find(error => error.assetId === item.id);
        return <View key={item.id}>
          <ActionPressable testID={`home-hot-item-${item.id}`} style={styles.row} accessibilityRole="button"
            accessibilityLabel={`${index + 1}위 ${name}, 현재가 ${price}, 등락률 ${change.text}`}
            onPress={() => onOpenAsset(item.id)}>
            <Text style={styles.rank}>{index + 1}</Text>
            <View style={styles.rowContent}>
              {/* The market list's logo beside the same name. */}
              <View style={styles.leading}>
                <AssetLogo testID={`home-hot-logo-${item.id}`} assetType={item.assetType} market={item.market}
                  symbol={item.symbol} name={name} />
                <View style={styles.identity}>
                  <Text style={styles.name}>{name}</Text>
                  <Text style={styles.caption}>{caption}</Text>
                </View>
              </View>
              <View style={styles.values}>
                <Text style={styles.price}>{price}</Text>
                <Text testID={`home-hot-change-${item.id}`} style={[styles.change, { color: change.color }]}>{change.text}</Text>
                {exception ? <Text style={styles.exception}>{exception}</Text> : null}
              </View>
            </View>
          </ActionPressable>
          {priceError && item.price?.state !== 'available' ? <AdminDiagnosticPanel diagnostic={priceError.diagnostic} /> : null}
        </View>;
      })}
      <ActionPressable primary testID="home-hot-market" style={styles.marketAction} accessibilityRole="button"
        accessibilityLabel={`${category.label} 마켓으로 이동`} onPress={() => onOpenMarket(assetType)}>
        <Text style={styles.actionText}>마켓으로 이동 ›</Text>
      </ActionPressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // An open section like 보유종목 및 포지션: a hairline above, rows on the canvas.
  card: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: semantic.border, paddingTop: 20, gap: 8, minWidth: 0 },
  heading: { fontSize: 18, lineHeight: 27, fontWeight: '700' },
  caption: { fontSize: 12, lineHeight: 18, color: semantic.secondary },
  row: { flexDirection: 'row', gap: 8, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: semantic.border, minHeight: 44 },
  rank: { minWidth: 14, fontSize: 14, lineHeight: 23, fontWeight: '700', color: semantic.secondary, fontVariant: ['tabular-nums'] },
  rowContent: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'flex-start' },
  // The logo's 40 + 10 beside the names' former 100 before the values wrap below.
  leading: { flexDirection: 'row', alignItems: 'center', gap: 10, flexGrow: 1, flexShrink: 1, flexBasis: 150, minWidth: 0 },
  identity: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, lineHeight: 23, fontWeight: '600' },
  values: { flexGrow: 1, flexShrink: 1, minWidth: 0, maxWidth: '100%', alignItems: 'stretch' },
  price: { fontSize: 15, lineHeight: 23, fontWeight: '600', textAlign: 'right', fontVariant: ['tabular-nums'] },
  change: { fontSize: 13, lineHeight: 20, textAlign: 'right', fontVariant: ['tabular-nums'] },
  exception: { fontSize: 12, lineHeight: 18, textAlign: 'right', color: semantic.warning },
  marketAction: { minHeight: 48, marginTop: 4, paddingVertical: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 9999 },
  actionText: { fontSize: 13, lineHeight: 20, color: primaryGradient.foreground, fontWeight: '600' },
});
