import { useLearningAccess } from '../../features/quest/useLearningAccess';
import LearningLock from '../../features/quest/LearningLock';
import { QUEST_LOCK_CAPTION } from '../../features/quest/questProgress';
import { portfolioReadPolicy } from '../../features/tradingAccount/portfolioReadPolicy';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { revealInScrollView } from '../../hooks/useFocusedInputScroll';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import Svg, { Path } from 'react-native-svg';
import { ScrollView, View, Text, StyleSheet, Platform } from '../../theme/native';
import { SafeAreaView } from '../../theme/safeArea';
import { brandAccent, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import { getHeaderScreenContentStyle } from '../../theme/screenLayout';
import type { WalletScreenProps } from '../../app/navigation/types';
import { useRootNavigation } from '../../app/navigation/navigationHooks';
import { openInMarketTab } from '../../app/navigation/marketTabEntry';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { TEST_IDS } from '../../constants/testIds';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import {
  getTradingAccountPortfolio, getTradingAccountWallets, getTradingAccountPositions,
  getTradingAccountEquity,
  type TradingAccountDto,
  type TradingAccountPortfolioSummaryDto,
} from '../../features/tradingAccount/api';
import { getAccountHoldings } from '../../features/tradingAccount/holdings';
import { ACCOUNT_INTEGRITY_TITLE, findAccountIntegrityFailure } from '../../features/tradingAccount/accountIntegrityGate';
import { getCapabilityBlockMessage, type TradingAccountCapabilities } from '../../features/tradingAccount/capabilities';
import { getPortfolioNotice } from '../../features/tradingAccount/portfolioMessage';
import { getWalletByIdentity } from '../../features/wallet/mapper';
import { WALLET_GROUPS, WALLET_SCOPE_LABELS } from '../../features/wallet/walletIdentity';
import { formatKrw, formatMoney } from '../../utils/format';
import { financial } from '../../theme/financialColors';
import PositionAssetRow from '../../components/tradingAccount/PositionAssetRow';
import ActionPressable from '../../components/common/ActionPressable';
import FullPageLoading from '../../components/states/FullPageLoading';
import ErrorState from '../../components/states/ErrorState';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';
import SectionSkeleton from '../../components/states/SectionSkeleton';
import InlineEmptyState from '../../components/states/InlineEmptyState';
import HomeAssetHero from '../home/HomeAssetHero';
import HomeAssetTrend, { type HomeEquityRange } from '../home/HomeAssetTrend';
import { useFuturesHoldings } from '../../features/futures/useFuturesHoldings';
import FuturesPositionsSection from '../../components/tradingAccount/FuturesPositionsSection';
import { publishQuestGuideFacts, questGuideTarget, registerQuestGuideReveal, type QuestActionState } from '../../features/quest/questGuideBridge';
import { useQuestGuide } from '../../features/quest/QuestGuideProvider';
import { questNavigationAllowed } from '../../features/quest/questNavigationGuard';
import QuestTargetHighlight from '../../features/quest/QuestTargetHighlight';
import WalletFundingSheet, { type FundingRequest } from './WalletFundingSheet';
import { openingFundingLabel } from '../../features/tradingAccount/performanceEpoch';

export default function WalletScreen({ navigation }: WalletScreenProps) {
  const { selectedAccount, capabilities, isLoading, isError, error, refetchAccounts } = useTradingAccount();
  if (isLoading) return <FullPageLoading message="지갑 정보를 불러오는 중입니다." />;
  if (isError || !selectedAccount) {
    return <ErrorState error={isError ? error : undefined} title="계정 정보를 불러오지 못했습니다." message="요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요." onRetry={() => void refetchAccounts()} />;
  }
  return (
    <SafeAreaView edges={['left', 'right']} style={styles.screen}>
      <AccountWallet key={selectedAccount.id} account={selectedAccount} capabilities={capabilities} navigation={navigation} />
    </SafeAreaView>
  );
}

type AccountWalletProps = {
  account: TradingAccountDto;
  capabilities: TradingAccountCapabilities | null;
  navigation: WalletScreenProps['navigation'];
};

function AccountWallet({ account, capabilities, navigation }: AccountWalletProps) {
  const accountId = account.id;
  const { historyOnly } = useTradingAccount();
  const guide = useQuestGuide();
  // The round actions: brand blue ink on a quiet wash of it, per appearance.
  const accent = brandAccent[useAppearance().mode];
  const transferGate = useLearningAccess(accountId).gate('transfer');
  const rootNavigation = useRootNavigation();
  const [trendExpanded, setTrendExpanded] = useState(false);
  // 이체 and 환전 open over the wallet instead of a new page; leaving the wallet closes them.
  const focused = useIsFocused();
  const [funding, setFunding] = useState<FundingRequest | null>(null);
  useEffect(() => { if (!focused) setFunding(null); }, [focused]);
  const closeFunding = useCallback(() => setFunding(null), []);
  const fundingToMarket = useCallback(() => {
    setFunding(null);
    // `pop`: back to a Market list already open under a detail or order screen, never a second one on top.
    rootNavigation.navigate('MainTabs', { screen: 'MarketTab', params: { screen: 'Market', pop: true } });
  }, [rootNavigation]);
  const [equityRange, setEquityRange] = useState<HomeEquityRange>('30d');
  const portfolioQuery = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.portfolio(accountId),
    queryFn: () => getTradingAccountPortfolio(accountId),
    ...portfolioReadPolicy,
  });
  const walletsQuery = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.wallets(accountId),
    queryFn: () => getTradingAccountWallets(accountId),
  });
  const positionsQuery = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.holdings(accountId),
    queryFn: () => getAccountHoldings(accountId, getTradingAccountPositions),
  });
  const futures = useFuturesHoldings(accountId);
  const equityQuery = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.portfolioEquity(accountId, equityRange, 'daily'),
    queryFn: () => getTradingAccountEquity(accountId, equityRange, 'daily'),
    enabled: trendExpanded,
  });
  const refresh = usePullToRefresh([
    portfolioQuery, walletsQuery, positionsQuery, futures,
    { ...equityQuery, enabled: trendExpanded },
  ]);

  const integrityFailure = findAccountIntegrityFailure([
    { section: '총 자산', isError: portfolioQuery.isError, error: portfolioQuery.error, retry: () => void portfolioQuery.refetch() },
    { section: '현금', isError: walletsQuery.isError, error: walletsQuery.error, retry: () => void walletsQuery.refetch() },
    { section: '보유 종목', isError: positionsQuery.isError, error: positionsQuery.error, retry: () => void positionsQuery.refetch() },
    { section: '자산 추이', isError: equityQuery.isError, error: equityQuery.error, retry: () => void equityQuery.refetch() },
  ]);
  const portfolio = portfolioQuery.data;
  const notice = portfolio ? getPortfolioNotice(portfolio) : null;
  const blockMessage = capabilities?.canExchange ? null
    : getCapabilityBlockMessage(capabilities, capabilities?.exchangeBlockReason);
  const positions = positionsQuery.data?.tradingAccountId === accountId
    ? positionsQuery.data.positions : undefined;
  const quickActions = [
    {
      testID: 'wallet-transfer',
      label: '이체하기',
      // A wallet with money leaving it for another wallet. The arrowhead stands clear of the
      // wallet's open side (tips 4 units right of it: a 2-unit gap at stroke 2), never touching it.
      iconPath: 'M14.5 9.5v-1a2 2 0 0 0-2-2h-9a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-1 M8.5 12.5h13 M18.5 9.5l3 3-3 3',
      disabled: !capabilities?.canExchange,
      hidden: !!integrityFailure,
      questTarget: questGuideTarget('wallet-transfer'),
      // The sheet is not a route: an active quest guide checks it here.
      onPress: () => { if (questNavigationAllowed('WalletTransfer')) transferGate.guard(() => setFunding({ kind: 'transfer' })); },
    },
    {
      testID: 'wallet-exchange',
      label: '환전하기',
      // Two currencies trading places: arrows closing a circle.
      iconPath: 'M3.5 12a8.5 8.5 0 0 1 14.5-6l2 2 M20 3.5V8h-4.5 M20.5 12a8.5 8.5 0 0 1-14.5 6l-2-2 M4 20.5V16h4.5',
      disabled: !capabilities?.canExchange,
      hidden: !!integrityFailure,
      questTarget: questGuideTarget('wallet-exchange'),
      // 환전 is a sheet too (KRW → USD first); a quest guide names it WalletFx.
      onPress: () => { if (questNavigationAllowed('WalletFx')) setFunding({ kind: 'fx' }); },
    },
    {
      testID: 'wallet-ledger',
      label: '자금 내역',
      // An open ledger book.
      iconPath: 'M2.5 5.5c2.7-1.2 6-1.1 9.5 1.3v13c-3.5-2.4-6.8-2.5-9.5-1.3z M21.5 5.5c-2.7-1.2-6-1.1-9.5 1.3v13c3.5-2.4 6.8-2.5 9.5-1.3z',
      disabled: false,
      hidden: false,
      questTarget: undefined,
      onPress: () => navigation.navigate('WalletTransactions'),
    },
    {
      testID: 'wallet-orders',
      label: '주문 내역',
      iconPath: 'M5 3h14v18l-3-2-4 2-4-2-3 2V3Z M8 7h8 M8 11h8 M8 15l2 2 5-4',
      disabled: false,
      hidden: false,
      questTarget: undefined,
      onPress: () => rootNavigation.navigate('TradeHistory', { accountId }),
    },
  ];

  // The beginner quest guide follows these buttons; it never presses them.
  const questActions: QuestActionState = integrityFailure ? 'hidden' : capabilities?.canExchange ? 'enabled' : 'disabled';
  useEffect(() => {
    publishQuestGuideFacts('wallet', { screen: 'wallet', accountId, actions: questActions });
  });
  // No inputs here: only the guide's scroll-into-view, without keyboard tracking.
  const scrollRef = useRef<ScrollView>(null);
  const scrollY = useRef(0);
  useEffect(() => {
    registerQuestGuideReveal('wallet', node => revealInScrollView(scrollRef.current, scrollY.current, node, { align: 'start' }));
    return () => {
      registerQuestGuideReveal('wallet', null);
      publishQuestGuideFacts('wallet', null);
    };
  }, []);

  return (
    <View ref={questGuideTarget('wallet-viewport')} collapsable={false} style={styles.viewport}>
    <ScrollView ref={scrollRef} onScroll={event => { scrollY.current = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={16}
      refreshControl={refresh.refreshControl} testID="wallet-screen" contentContainerStyle={styles.content}>
      {integrityFailure ? (
        <View testID={TEST_IDS.tradingAccount.integrityError}>
          <ErrorState error={integrityFailure.error} title={ACCOUNT_INTEGRITY_TITLE} message={integrityFailure.message} onRetry={integrityFailure.retry} />
        </View>
      ) : (
        <>
          {portfolioQuery.isLoading ? <SectionSkeleton lines={3} />
            : !portfolio ? (
              <ErrorState error={portfolioQuery.error} title="총 자산을 불러오지 못했습니다." message="요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요." onRetry={() => void portfolioQuery.refetch()} />
            ) : (
              <>
                <HomeAssetHero compactTop compactBottom summary={portfolio.summary} settled={account.season?.seasonStatus === 'settled'} unavailableMessage={notice?.message} />
                {portfolio.summary ? principalSummary(portfolio.summary, account.mode === 'general') : null}
              </>
            )}
          {notice ? <View>
            <Text style={styles.notice}>{notice.message}</Text>
            {portfolio?.sectionErrors.map((failure, index) => (
              <AdminDiagnosticPanel key={index} diagnostic={failure.diagnostic} />
            ))}
          </View> : null}
          <HomeAssetTrend
            expanded={trendExpanded}
            onToggle={() => setTrendExpanded(value => !value)}
            range={equityRange}
            onRangeChange={setEquityRange}
            equity={equityQuery.data}
            loading={equityQuery.isLoading}
            failed={equityQuery.isError}
            error={equityQuery.error}
            general={account.mode !== 'season'}
          />
        </>
      )}
      <View testID="wallet-quick-actions" style={styles.quickActions}>
        {quickActions.filter((action) => !action.hidden).map((action) => {
          // 이체 under a learning lock keeps the neutral look and its lock mark.
          const locked = action.testID === 'wallet-transfer' && transferGate.locked;
          return (
          <View key={action.testID} testID={`${action.testID}-item`} style={styles.quickActionItem}>
            <ActionPressable
              testID={action.testID}
              accessibilityRole="button"
              accessibilityLabel={locked ? `${action.label}, 학습 제한. ${transferGate.message}` : action.label}
              accessibilityState={{ disabled: action.disabled || locked }}
              disabled={action.disabled}
              style={styles.quickActionTarget}
              feedbackStyle={[styles.quickAction, styles.quickActionFeedback]}
              onPress={action.onPress}
            >
              <View ref={action.questTarget} collapsable={false} testID={`${action.testID}-guide-target`} style={styles.quickActionGroup}>
                <View
                  testID={`${action.testID}-surface`}
                  style={[styles.quickAction, { backgroundColor: locked ? semantic.raised : accent.wash }, (action.disabled || locked) && styles.quickActionDisabled]}
                  accessible={false}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  aria-hidden
                  pointerEvents="none"
                >
                  <QuestTargetHighlight active={!action.disabled && guide?.highlightedTarget === action.testID} radius={styles.quickAction.borderRadius} />
                  <Svg
                    style={styles.quickActionIcon}
                    width={24}
                    height={24}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke={locked ? semantic.secondary : accent.ink}
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    focusable={false}
                    aria-hidden
                  >
                    <Path d={action.iconPath} />
                  </Svg>
                  {locked ? <View style={{ position: 'absolute', right: 3, bottom: 3 }}><LearningLock /></View> : null}
                </View>
                <Text
                  testID={`${action.testID}-label`}
                  accessible={false}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  aria-hidden
                  style={[styles.quickActionLabel, (action.disabled || locked) && styles.quickActionDisabled]}
                >
                  {/* Inside the label: the measured guide group keeps its icon surface and label. */}
                  {locked ? (
                    <>{action.label}{'\n'}<Text testID="wallet-transfer-learning-caption" style={styles.quickActionCaption}>{QUEST_LOCK_CAPTION}</Text></>
                  ) : action.label}
                </Text>
              </View>
            </ActionPressable>
          </View>
          );
        })}
      </View>
      {!integrityFailure && blockMessage ? <Text testID={TEST_IDS.tradingAccount.capabilityNotice} style={styles.notice}>{blockMessage}</Text> : null}
      {!integrityFailure ? (
        <View testID="wallet-composition" style={styles.card}>
          <Text style={styles.title}>지갑 구성</Text>
          {walletsQuery.isLoading ? <SectionSkeleton lines={2} />
            : walletsQuery.isError && !walletsQuery.data ? (
              <ErrorState error={walletsQuery.error} title="현금 잔액을 불러오지 못했습니다." message="요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요." onRetry={() => void walletsQuery.refetch()} />
            ) : (
              WALLET_GROUPS.map(({ scope, currencies }) => (
                <View key={scope} testID={`wallet-group-${scope}`} style={styles.walletGroup}>
                  <Text testID={`wallet-group-${scope}-title`} style={styles.groupTitle}>{WALLET_SCOPE_LABELS[scope]}</Text>
                  {currencies.map((currency) => (
                    <View key={currency} testID={scope === 'securities' ? `wallet-cash-${currency}` : `wallet-cash-${scope}-${currency}`} style={styles.cashRow}>
                      <Text style={styles.cashLabel}>{currency}</Text>
                      <Text style={styles.cashValue}>{formatMoney(getWalletByIdentity(walletsQuery.data, scope, currency)?.balanceAmount ?? null, currency)}</Text>
                    </View>
                  ))}
                </View>
              ))
            )}
          <View style={styles.holdings}>
            <Text testID="wallet-holdings-title" style={styles.groupTitle}>보유종목</Text>
            {positions && positionsQuery.isError ? <ErrorState error={positionsQuery.error}
              title="보유종목을 새로 불러오지 못했습니다." message="이전 조회 내역입니다. 잠시 후 다시 시도해주세요."
              onRetry={() => void positionsQuery.refetch()} /> : null}
            {positionsQuery.isLoading ? <SectionSkeleton lines={3} />
              : positionsQuery.isError && !positions ? (
                <ErrorState error={positionsQuery.error} title="보유 종목을 불러오지 못했습니다." message="요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요." onRetry={() => void positionsQuery.refetch()} />
              ) : !positions ? <InlineEmptyState title="보유 종목을 확인할 수 없습니다." />
                : positions.length === 0 ? <InlineEmptyState plain title="보유 중인 종목이 없습니다." testID="wallet-holdings-empty" />
                  : positions.map((position, index) => (
                    <PositionAssetRow
                      key={position.positionId}
                      testID={`wallet-position-${position.assetId}`}
                      position={position}
                      last={index === positions.length - 1}
                      onPress={historyOnly ? undefined : () => rootNavigation.navigate('MainTabs', openInMarketTab('AssetDetail', { assetId: position.assetId, returnTab: 'WalletTab' }))}
                    />
                  ))}
            {positions ? positionsQuery.data?.valuationErrors?.map((failure, index) => (
              <AdminDiagnosticPanel key={index} diagnostic={failure.diagnostic} />
            )) : null}
          </View>
          <FuturesPositionsSection holdings={futures} testID="wallet-futures"
            onOpen={historyOnly ? undefined : position => rootNavigation.navigate('MainTabs', openInMarketTab('Futures', { accountId, instrumentId: position.instrumentId }))} />
        </View>
      ) : null}
    </ScrollView>
    <WalletFundingSheet testID="wallet" request={funding} visible={focused} onClose={closeFunding} onGoMarket={fundingToMarket} />
    </View>
  );
}

/**
 * The basis of a general/beginner 수익률, straight from the portfolio response:
 * investment PnL ÷ cumulative principal. Nothing is recomputed here, and a
 * season summary (initial-capital method, null funding fields) shows nothing.
 * Kept outside the shared Hero so Home stays free of a funding breakdown.
 */
function principalSummary(summary: TradingAccountPortfolioSummaryDto, showAdReward: boolean) {
  const { cumulativeExternalFundingKrw: principal, investmentPnlKrw: pnl } = summary;
  if (summary.returnRateMethod !== 'cumulative_principal' || principal === null || pnl === null) return null;
  const pnlAmount = Number(pnl);
  const pnlStyle = !Number.isFinite(pnlAmount) || pnlAmount === 0 ? undefined : pnlAmount > 0 ? styles.up : styles.down;
  return (
    <View testID="wallet-principal-summary" style={styles.principal}>
      <Text testID="wallet-cumulative-principal" style={styles.principalText}>
        누적 투자원금 {formatKrw(principal)}원
      </Text>
      {showAdReward && summary.initialFundingKrw !== null && summary.cumulativeAdRewardKrw !== null ? (
        <Text testID="wallet-principal-breakdown" style={styles.principalCaption}>
          {openingFundingLabel(summary)} {formatKrw(summary.initialFundingKrw)}원 · 광고 보상금 {formatKrw(summary.cumulativeAdRewardKrw)}원
        </Text>
      ) : null}
      <Text testID="wallet-investment-pnl" style={styles.principalText}>
        투자 손익 <Text style={pnlStyle}>{formatKrw(pnl)}원</Text>
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: semantic.screen },
  viewport: { flex: 1 },
  content: getHeaderScreenContentStyle(Platform.OS),
  // 지갑 구성: an open section on the canvas. Each group (and 보유종목, 포지션
  // under them) starts at a hairline, 14 above and below it.
  card: { minWidth: 0, marginTop: 12 },
  title: { fontSize: 18, fontWeight: '700', lineHeight: 27, color: semantic.text },
  walletGroup: { marginTop: 14, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: semantic.border },
  groupTitle: { fontSize: 15, fontWeight: '600', lineHeight: 23 },
  cashRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 12, rowGap: 4, paddingVertical: 10 },
  cashLabel: { fontSize: 14, lineHeight: 21, color: semantic.secondary },
  cashValue: { flexGrow: 1, flexShrink: 1, minWidth: 0, textAlign: 'right', fontSize: 16, lineHeight: 24, fontWeight: '600', fontVariant: ['tabular-nums'] },
  holdings: { marginTop: 14, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: semantic.border },
  notice: { fontSize: 13, lineHeight: 20, color: semantic.warning },
  principal: { gap: 4, minWidth: 0 },
  principalText: { fontSize: 14, lineHeight: 22, color: semantic.secondary },
  principalCaption: { fontSize: 13, lineHeight: 20, color: semantic.secondary },
  up: { color: financial.rise },
  down: { color: financial.fall },
  quickActions: { width: '100%', maxWidth: 440, alignSelf: 'center', flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 8 },
  quickActionItem: { flex: 1, minWidth: 0, alignItems: 'center', gap: 8 },
  quickActionTarget: { alignSelf: 'stretch', alignItems: 'center', gap: 8 },
  quickActionGroup: { alignSelf: 'center', alignItems: 'center', minWidth: 52, maxWidth: '100%', gap: 8 },
  // A circle; its wash (or the neutral tone under a learning lock) is set per appearance where it is drawn.
  quickAction: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  quickActionIcon: { position: 'relative' },
  quickActionFeedback: { top: 0, alignSelf: 'center', zIndex: 1 },
  quickActionDisabled: { opacity: 0.45 },
  quickActionLabel: { alignSelf: 'stretch', fontSize: 13, fontWeight: '600', lineHeight: 20, color: semantic.secondary, textAlign: 'center' },
  quickActionCaption: { alignSelf: 'stretch', fontSize: 11, lineHeight: 15, color: semantic.secondary, textAlign: 'center' },
});
