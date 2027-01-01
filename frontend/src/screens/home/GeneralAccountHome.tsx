import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { semantic } from '../../theme/tokens';
import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Platform } from '../../theme/native';
import { getScreenContentStyle } from '../../theme/screenLayout';
import { useQuery } from '@tanstack/react-query';

import { QUERY_KEYS } from '../../constants/queryKeys';
import { TEST_IDS } from '../../constants/testIds';
import {
  getTradingAccountPortfolio,
  getTradingAccountEquity,
  type TradingAccountDto,
} from '../../features/tradingAccount/api';
import {
  ACCOUNT_INTEGRITY_TITLE,
  findAccountIntegrityFailure,
} from '../../features/tradingAccount/accountIntegrityGate';
import { portfolioReadPolicy, portfolioFailureFacts } from '../../features/tradingAccount/portfolioReadPolicy';
import { usePortfolioFocusRecovery } from './usePortfolioFocusRecovery';
import { getPortfolioNotice } from '../../features/tradingAccount/portfolioMessage';

import ErrorState from '../../components/states/ErrorState';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';
import SectionSkeleton from '../../components/states/SectionSkeleton';
import HomeAssetTrend, { type HomeEquityRange } from './HomeAssetTrend';
import HomeAssetHero from './HomeAssetHero';
import HomeHoldings, { useHomeHoldings } from './HomeHoldings';
import HomeHotMarket, { type HomeHotMarketData } from './HomeHotMarket';
import HomeCommunityTicker, { type HomeCommunityHotData } from './HomeCommunityTicker';
import HomeAccountContext, { HomeTierBadge, HomeTierName, type HomeAccountContextData } from './HomeAccountContext';
import HomeGeneralSeason from './HomeGeneralSeason';
import HomeFriendLeague, { useHomeFriendLeague } from './HomeFriendLeague';
import type { AssetType } from '../../features/market/api';

/**
 * Home for a GENERAL account (작업 10 §A-6).
 *
 * Season mode's season, rank, tier and rewards never appear here. A general
 * account has its own season (2026-12-25): while one runs, its row (period,
 * rank, 시즌 수익률) and tier are drawn like a season account's, and without
 * one nothing about seasons is shown — nothing is missing. Beginner accounts
 * share this view and never have a season.
 *
 * The number at the top is the server's cumulative-principal return
 * (`returnRateMethod: cumulative_principal`): investment PnL over the opening
 * grant plus granted ad rewards. The headline just says 수익률; the daily-history
 * gate still requires the response's method to match the account's mode, and
 * nothing here recomputes the rate from wallet balances. The season's own
 * rate, measured from the season's baseline, is always called 시즌 수익률.
 */

type Props = {
  account: TradingAccountDto;
  onOpenAsset: (assetId: string) => void;
  onOpenMarket: (assetType: AssetType) => void;
  accountContext: HomeAccountContextData;
  hot: HomeHotMarketData;
  /** The HOT community card under the total assets (2026-11-07). */
  communityHot: HomeCommunityHotData;
  /** The general season's ranking, and the first entry's 이어가기 / 초기화. */
  onOpenRanking: () => void;
  onOpenEntry: () => void;
};

export default function GeneralAccountHome({
  account,
  onOpenAsset,
  onOpenMarket,
  accountContext,
  hot,
  communityHot,
  onOpenRanking,
  onOpenEntry,
}: Props) {
  const accountId = account.id;
  const [trendExpanded, setTrendExpanded] = useState(false);
  const [equityRange, setEquityRange] = useState<HomeEquityRange>('30d');

  const portfolioQuery = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.portfolio(accountId),
    queryFn: () => getTradingAccountPortfolio(accountId),
    ...portfolioReadPolicy,
  });

  usePortfolioFocusRecovery(accountId);
  const holdings = useHomeHoldings(accountId);
  const positionsQuery = holdings.previewQuery;

  const friendLeague = useHomeFriendLeague();

  const equityQuery = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.portfolioEquity(accountId, equityRange, 'daily'),
    queryFn: () => getTradingAccountEquity(accountId, equityRange, 'daily'),
    enabled: trendExpanded,
  });
  const refresh = usePullToRefresh([
    portfolioQuery,
    positionsQuery,
    holdings.futures,
    { ...holdings.fullQuery, enabled: holdings.expanded },
    ...accountContext.refreshQueries,
    hot.refreshQuery,
    communityHot.refreshQuery,
    friendLeague.refreshQuery,
    { ...equityQuery, enabled: trendExpanded },
  ]);

  // Fail closed on structural errors in every account-scoped section.
  const integrityFailure = findAccountIntegrityFailure([
    { section: '전체 보유 종목', isError: holdings.fullQuery.isError, error: holdings.fullQuery.error, retry: () => void holdings.fullQuery.refetch() },
    {
      section: '자산 추이',
      isError: equityQuery.isError,
      error: equityQuery.error,
      retry: () => void equityQuery.refetch(),
    },
    {
      section: '총 자산',
      isError: portfolioQuery.isError,
      error: portfolioQuery.error,
      retry: () => void portfolioQuery.refetch(),
    },
    {
      section: '보유 종목',
      isError: positionsQuery.isError,
      error: positionsQuery.error,
      retry: () => void positionsQuery.refetch(),
    },
  ]);

  const withContext = (content: React.ReactNode) => (
    <ScrollView refreshControl={refresh.refreshControl} contentContainerStyle={styles.content}>
      <HomeAccountContext context={accountContext} />
      {content}
    </ScrollView>
  );

  if (integrityFailure) {
    return withContext(
      <View testID={TEST_IDS.tradingAccount.integrityError}>
        <ErrorState
          title={ACCOUNT_INTEGRITY_TITLE}
          message={integrityFailure.message}
          diagnosticError={integrityFailure.error}
          diagnosticRuntime={integrityFailure.error === portfolioQuery.error ? portfolioFailureFacts(portfolioQuery.error) : undefined}
          onRetry={integrityFailure.retry}
        />
      </View>
    );
  }

  if (portfolioQuery.isLoading) {
    return withContext(<SectionSkeleton lines={6} />);
  }

  if (!portfolioQuery.data) {
    return withContext(
      <ErrorState
        title="포트폴리오 정보를 불러오지 못했습니다."
        message="잠시 후 다시 시도해주세요."
        diagnosticError={portfolioQuery.error}
        diagnosticRuntime={portfolioFailureFacts(portfolioQuery.error)}
        onRetry={() => void portfolioQuery.refetch()}
      />
    );
  }

  const portfolio = portfolioQuery.data;
  const summary = portfolio.summary;
  const portfolioNotice = getPortfolioNotice(portfolio);

  return (
    <ScrollView
      refreshControl={refresh.refreshControl}
      testID={TEST_IDS.tradingAccount.generalSummary}
      contentContainerStyle={styles.content}
    >
      <HomeAccountContext context={accountContext} />
      {/* Section-level gaps arrive INSIDE a success envelope and stay
          section-level notices — they are not the same thing as damage. */}
      {portfolioNotice ? (
        <View style={styles.warningBox}>
          <Text style={styles.warningTitle}>{portfolioNotice.title}</Text>
          <Text style={styles.warningText}>{portfolioNotice.message}</Text>
          {portfolio.sectionErrors.map((failure, index) => (
            <AdminDiagnosticPanel key={index} diagnostic={failure.diagnostic} />
          ))}
        </View>
      ) : null}

      <View style={styles.assetOverview}>
        <HomeAssetHero
          compactTop
          compactBottom
          accountId={accountId}
          initialCapitalKrw={account.initialCapitalKrw}
          summary={summary}
          unavailableMessage={portfolioNotice?.message}
          aside={accountContext.hasSeason ? <HomeTierBadge context={accountContext} /> : undefined}
        />

        <HomeAssetTrend
          expanded={trendExpanded}
          onToggle={() => setTrendExpanded((value) => !value)}
          range={equityRange}
          onRangeChange={setEquityRange}
          equity={equityQuery.data}
          loading={equityQuery.isLoading}
          failed={equityQuery.isError}
          error={equityQuery.error}
          general
          adsClosed={accountContext.general.current?.adFundingClosed}
          trailing={accountContext.hasSeason ? <HomeTierName context={accountContext} /> : undefined}
        />
      </View>
      <HomeGeneralSeason current={accountContext.general.current} onOpenRanking={onOpenRanking} onOpenEntry={onOpenEntry} />
      <HomeFriendLeague data={friendLeague.data} />
      <HomeCommunityTicker hot={communityHot} season={false} />
      <HomeHoldings holdings={holdings} onOpenAsset={onOpenAsset} />
      <HomeHotMarket hot={hot} onOpenAsset={onOpenAsset} onOpenMarket={onOpenMarket} />

    </ScrollView>
  );
}

const styles = StyleSheet.create({
  assetOverview: { gap: 8, minWidth: 0 },
  content: { ...getScreenContentStyle(Platform.OS), padding: 16, gap: 16, paddingBottom: 32 },
  warningBox: {
    borderRadius: 12,
    padding: 12,
    backgroundColor: semantic.warningSurface,
    gap: 4,
  },
  warningTitle: { fontSize: 14, fontWeight: '700', color: semantic.warning },
  warningText: { fontSize: 13, color: semantic.warning, lineHeight: 19 },
});
