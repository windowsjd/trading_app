import { semantic } from '../../theme/tokens';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { StyleSheet, SafeAreaView, View } from '../../theme/native';

import type { HomeScreenProps } from '../../app/navigation/types';
import { useRootNavigation } from '../../app/navigation/navigationHooks';
import { openInMarketTab } from '../../app/navigation/marketTabEntry';
import { QUERY_KEYS } from '../../constants/queryKeys';

import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import { useHomeAccountContext } from './HomeAccountContext';
import { useHomeHotMarket } from './HomeHotMarket';
import type { AssetType } from '../../features/market/api';
import AccountSetupPanel from '../../components/tradingAccount/AccountSetupPanel';
import GeneralAccountHome from './GeneralAccountHome';
import SeasonAccountHome from './SeasonAccountHome';
import GeneralRewardSheet from './GeneralRewardSheet';
import SeasonResetSheet from './SeasonResetSheet';
import { generalHomeAction, isSeasonEntryRequired } from '../../features/generalSeason/rules';
import { GENERAL_SEASON_STALE_MS } from '../../features/generalSeason/useGeneralSeason';
import { useSeasonEntryOffer } from '../../features/generalSeason/useSeasonEntryOffer';
import { HomeHeaderActions, HomeHeaderTitle } from './HomeHeader';
import { useHomeCommunityHot } from './HomeCommunityTicker';
import BannerAdSlot from '../../components/ads/BannerAdSlot';

import FullPageLoading from '../../components/states/FullPageLoading';
import ErrorState from '../../components/states/ErrorState';

type Props = HomeScreenProps;

/**
 * Home financial data belongs to the selected account (작업 11 §10).
 * Market discovery is shared across accounts.
 *
 * This screen used to be the season dashboard with an account switcher bolted
 * on top: it called `/home`, which resolves the CURRENT season's participant on
 * the server, and then displayed the answer under whichever account name the
 * switcher happened to show. The two agree only while the selected account is
 * the current season's. Select a settled season's account — which the selection
 * policy itself can do — and the screen showed one season's name over another
 * season's money.
 *
 * So the screen no longer asks "what is the current season?" at all. It asks
 * "which account is selected?" and hands off:
 *
 *   - no accounts  → the setup panel, which can open a general account;
 *   - general      → `GeneralAccountHome` (cumulative-principal return; its own
 *                    general season's row and tier while one runs, never season mode's);
 *   - season       → `SeasonAccountHome` (that season's rank, tier and return).
 *
 * Both branches read account-scoped endpoints only. The season branch names its
 * `seasonId` explicitly when it asks for a rank.
 */
export default function HomeScreen({ navigation }: Props) {
  const rootNavigation = useRootNavigation();
  const {
    selectedAccount,
    capabilities,
    isLoading: accountsLoading,
    isError: accountsError,
    error: accountsFailure,
    isEmpty: noAccounts,
    refetchAccounts,
  } = useTradingAccount();
  const accountContext = useHomeAccountContext(selectedAccount);
  const hot = useHomeHotMarket(!!selectedAccount);
  const communityHot = useHomeCommunityHot(!!selectedAccount);
  const queryClient = useQueryClient();
  const focused = useIsFocused();
  const wasFocusedRef = useRef(focused);
  // 보상 (2026-10-20): general accounts only — never season or beginner. Once the
  // first general season has started it is 초기화, the season's one free reset.
  const rewardAccount = selectedAccount?.mode === 'general' ? selectedAccount : null;
  const rewardAccountId = rewardAccount?.id ?? null;
  const generalRefetch = accountContext.general.query.refetch;
  const generalIsError = accountContext.general.query.isError;
  useEffect(() => {
    const entered = !wasFocusedRef.current && focused;
    wasFocusedRef.current = focused;
    if (!entered || !rewardAccountId) return;
    const state = queryClient.getQueryState(QUERY_KEYS.tradingAccount.generalSeason.current(rewardAccountId));
    if (!state || state.fetchStatus === 'fetching') return;
    const stale = state.isInvalidated || generalIsError ||
      (state.dataUpdatedAt > 0 && Date.now() - state.dataUpdatedAt >= GENERAL_SEASON_STALE_MS);
    if (stale) void generalRefetch({ cancelRefetch: false });
  }, [focused, rewardAccountId, queryClient, generalIsError, generalRefetch]);
  const [rewardOpen, setRewardOpen] = useState(false);
  const generalSeason = accountContext.general.current;
  const action = generalHomeAction({ current: generalSeason, failed: accountContext.general.query.isError });
  // A sheet belongs to what opened it: 보상 never turns into 초기화 under the member's finger.
  const [openedAction, setOpenedAction] = useState(action);
  // Header (2026-11-07): the mode title at the left (it opens the account
  // sheet) and the mode's buttons at the right — 퀘스트 (beginner), 가이드 +
  // 보상 or 초기화 (general), none (season). Without a usable account (none, loading,
  // a failed read) only the 홈 title stays. Keyed by account: a switch
  // remounts the title control like the body.
  const headerAccount = !accountsLoading && !accountsError && selectedAccount ? selectedAccount : null;
  const headerAccountId = headerAccount?.id ?? null;
  const headerMode = headerAccount ? (headerAccount.mode === 'beginner' || headerAccount.mode === 'general' ? headerAccount.mode : 'season') : null;
  useLayoutEffect(() => {
    navigation.setOptions(headerMode && headerAccountId ? {
      headerTitle: () => null,
      headerLeft: () => <HomeHeaderTitle key={headerAccountId} mode={headerMode} action={action} />,
      headerRight: headerMode === 'season' ? undefined : () => (
        <HomeHeaderActions mode={headerMode} action={action}
          onReward={rewardAccountId && action ? () => { setOpenedAction(action); setRewardOpen(true); } : undefined} />
      ),
    } : { headerTitle: undefined, headerLeft: undefined, headerRight: undefined });
  }, [action, headerAccountId, headerMode, navigation, rewardAccountId]);
  // A sheet never stays over another tab, and belongs to one account.
  useEffect(() => { if (!focused) setRewardOpen(false); }, [focused]);
  useEffect(() => { setRewardOpen(false); }, [rewardAccountId]);
  // 새 시즌 참여: offered once each time general mode is entered, over Home
  // with nothing open on it; the season row opens it again after that.
  const openSeasonEntry = () => rootNavigation.navigate('GeneralSeasonEntry');
  useSeasonEntryOffer({
    accountId: rewardAccountId,
    seasonId: isSeasonEntryRequired(generalSeason) ? generalSeason?.season?.id ?? null : null,
    focused, busy: rewardOpen, open: openSeasonEntry,
  });
  // Mounted whatever Home shows below (a failed accounts re-read keeps the
  // selection), so an attempt in flight or awaiting its re-check survives.
  // In a season only the sheet that was already open stays, to show its ad's result.
  const rewardSheet = rewardAccount ? (
    <>
      {action === 'reward' || (rewardOpen && openedAction === 'reward') ? (
        <GeneralRewardSheet
          key={rewardAccount.id}
          visible={rewardOpen && openedAction === 'reward' && focused}
          account={rewardAccount}
          onClose={() => setRewardOpen(false)}
        />
      ) : null}
      {action === 'reset' || (rewardOpen && openedAction === 'reset') ? (
        <SeasonResetSheet
          key={`reset:${rewardAccount.id}`}
          visible={rewardOpen && openedAction === 'reset' && focused}
          accountId={rewardAccount.id}
          current={generalSeason}
          onClose={() => setRewardOpen(false)}
        />
      ) : null}
    </>
  ) : null;

  if (accountsLoading) {
    return <FullPageLoading message="홈 정보를 불러오는 중입니다." />;
  }

  if (accountsError) {
    // "We could not read your accounts" is not "you have none": offering the
    // setup panel here would invite a second account on a network blip.
    return (
      <>
        <ErrorState
          error={accountsFailure}
          title="계정 정보를 불러오지 못했습니다."
          message="네트워크 상태를 확인한 뒤 다시 시도해주세요."
          onRetry={() => void refetchAccounts()}
        />
        {rewardSheet}
      </>
    );
  }

  if (noAccounts || !selectedAccount) {
    return (
      <AccountSetupPanel
        message="투자 계정을 열면 잔고와 수익률을 확인할 수 있습니다. 일반 투자 계정은 시즌과 무관하게 유지되고, 시즌이 열리면 별도로 참가할 수 있습니다."
        onOpened={() => navigation.navigate('Home')}
        seasonAction={{
          label: '시즌 참가 화면으로 이동',
          onPress: () => rootNavigation.navigate('SeasonJoin'),
        }}
      />
    );
  }

  const openAsset = (assetId: string) =>
    rootNavigation.navigate('MainTabs', openInMarketTab('AssetDetail', { assetId, returnTab: 'HomeTab' }));

  // `pop`: back to a Market list already open under a detail or order screen, never a second one on top.
  const openMarket = (assetType: AssetType) =>
    rootNavigation.navigate('MainTabs', {
      screen: 'MarketTab', params: { screen: 'Market', params: { assetType }, pop: true },
    });

  // The general season's ranking: 리그's first section, whatever it last showed.
  const openGeneralRanking = () =>
    rootNavigation.navigate('MainTabs', {
      screen: 'CommunityTab', params: { screen: 'Community', params: { section: 'ranking' }, pop: true },
    });

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.body}>
        {selectedAccount.mode !== 'season' ? (
          <GeneralAccountHome
            key={selectedAccount.id}
            account={selectedAccount}
            onOpenAsset={openAsset}
            accountContext={accountContext}
            hot={hot}
            communityHot={communityHot}
            onOpenMarket={openMarket}
            onOpenRanking={openGeneralRanking}
            onOpenEntry={openSeasonEntry}
          />
        ) : (
          <SeasonAccountHome
            key={selectedAccount.id}
            account={selectedAccount}
            capabilities={capabilities}
            accountContext={accountContext}
            hot={hot}
            communityHot={communityHot}
            onOpenMarket={openMarket}
            onOpenFinalResult={(seasonId) =>
              rootNavigation.navigate('SeasonFinalResult', { seasonId })
            }
            onOpenAsset={openAsset}
          />
        )}
      </View>
      {/* The banner (2026-11-07): Home's last band, right above the tab bar, for
          every mode. It sits below the body, never over it; the body's scroll
          content ends with HOME_CONTENT_STYLE's bottom padding, so HOT's last
          row and button scroll clear of the banner's top edge. */}
      <BannerAdSlot testID="home-banner-ad" />
      {rewardSheet}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  // One flat canvas in both appearances: Home's sections are open lists
  // separated by space and hairlines, not cards over a tinted canvas.
  container: { flex: 1, backgroundColor: semantic.screen },
  body: { flex: 1 },
});
