import React, { useCallback, useEffect, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { AppState, ScrollView, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { useRootNavigation } from '../../app/navigation/navigationHooks';
import ErrorState from '../../components/states/ErrorState';
import SectionSkeleton from '../../components/states/SectionSkeleton';
import { useAppActive } from '../../hooks/useAppActive';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { markLeagueViewed } from '../../features/friendLeague/api';
import type { LeagueUnseenResult } from '../../features/friendLeague/dto';
import { hasWinnerScreen } from '../../features/friendLeague/result';
import { LEAGUE_STALE_MS, useLeagueList, useLeagueOverview, useLeagueViewer, useRefreshLeagues } from '../../features/friendLeague/useFriendLeague';
import { useLeagueCard } from '../../features/friendLeague/useLeagueChat';
import { useUnseenResult } from '../../features/friendLeague/useLeagueResult';
import { ERROR_CODE } from '../../models/enums/errorCode';
import { getApiErrorCode } from '../../services/api/errorMapper';
import LeagueEmpty from './LeagueEmpty';
import LeagueInviteRows from './LeagueInviteRows';
import LeagueInviteSheet from './LeagueInviteSheet';
import LeagueMain from './LeagueMain';
import LeagueSwitcherSheet from './LeagueSwitcherSheet';

/**
 * 리그 › 친구 리그 (01, 02, 03): the league last looked at, or the one the
 * route names, whichever account is selected. The server's stored standings
 * are shown as they are; nothing here values an account. `invite`: 친구 초대
 * (06) is open over that league — the route says so, right after the league
 * was made and when its button is pressed. A round that ended since the last
 * visit opens its winner screen (19) over this one, league by league.
 */
export default function FriendLeagueView({ leagueId, invite = false, onSelect }: {
  leagueId?: string; invite?: boolean; onSelect: (leagueId: string, invite?: boolean) => void;
}) {
  const viewer = useLeagueViewer();
  const { me, userId } = viewer;
  const focused = useIsFocused();
  const navigation = useRootNavigation();
  const list = useLeagueList(userId);
  const refresh = useRefreshLeagues(userId);
  const leagues = list.data?.leagues;
  const shown = leagues?.find((league) => league.leagueId === leagueId) ?? leagues?.[0] ?? null;
  const shownId = shown?.leagueId ?? null;
  const overview = useLeagueOverview(userId, shownId, focused);
  const [switching, setSwitching] = useState(false);
  const pull = usePullToRefresh([{ ...list, enabled: !!userId }, { ...overview, enabled: !!shownId }]);

  // Back on this screen or in the app: what is older than half a minute is read again.
  const { refetch: refetchList, dataUpdatedAt: listAt } = list;
  const { refetch: refetchOverview, dataUpdatedAt: overviewAt } = overview;
  useEffect(() => {
    if (!focused || !userId) return undefined;
    const look = () => {
      if (listAt && Date.now() - listAt > LEAGUE_STALE_MS) void refetchList({ cancelRefetch: false });
      if (shownId && overviewAt && Date.now() - overviewAt > LEAGUE_STALE_MS) void refetchOverview({ cancelRefetch: false });
    };
    look();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') look(); });
    return () => subscription.remove();
    // Only on arriving: a poll keeps the league on screen current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused, userId, shownId]);

  // The server remembers the league last looked at (its list and the home card open on it).
  const remembered = leagues?.[0]?.leagueId === shownId;
  useEffect(() => {
    if (!focused || !shownId || remembered) return;
    void markLeagueViewed(shownId).then(() => refresh(), () => undefined);
  }, [focused, shownId, remembered, refresh]);

  // New messages and standings arrive while the league is on screen.
  const appActive = useAppActive();
  const onChanged = useCallback(() => { if (shownId) refresh(shownId); }, [refresh, shownId]);
  const onGone = useCallback(() => refresh(), [refresh]);
  useLeagueCard({ userId, leagueId: shownId, active: focused && appActive, onChanged, onGone });

  const openUnseen = ({ leagueId: id, roundId, rankedCount }: LeagueUnseenResult) => navigation.navigate('FriendLeague', {
    screen: hasWinnerScreen(rankedCount) ? 'LeagueWinner' : 'LeagueResult', params: { leagueId: id, roundId },
  });
  useUnseenResult({ userId, results: list.data?.unseenResults ?? NO_RESULTS, active: focused && appActive && !switching && !invite, onOpen: openUnseen });

  // The league on screen is no longer mine (left on another phone, removed): the list decides what comes next.
  const gone = getApiErrorCode(overview.error) === ERROR_CODE.FRIEND_LEAGUE_NOT_FOUND;
  useEffect(() => { if (gone) refresh(); }, [gone, refresh]);

  const open = useCallback((screen: 'LeagueCreate' | 'LeagueJoin') => {
    setSwitching(false);
    navigation.navigate('FriendLeague', { screen });
  }, [navigation]);
  const openInvitation = (inviteId: string) => navigation.navigate('FriendLeague', { screen: 'LeagueJoin', params: { inviteId } });
  const openResults = useCallback((id?: string) => {
    setSwitching(false);
    navigation.navigate('FriendLeague', { screen: 'LeagueRounds', params: { leagueId: id } });
  }, [navigation]);

  if (viewer.failed || (list.isError && !list.data)) {
    return <ErrorState title="리그를 불러오지 못했어요." error={viewer.error ?? list.error} onRetry={() => { viewer.retry(); void refetchList(); }} />;
  }
  if (!list.data) return <LeagueLoading />;
  const invitations = <LeagueInviteRows invites={list.data.invites} onOpen={openInvitation} />;
  if (!shown) {
    return (
      <LeagueEmpty refreshControl={pull.refreshControl} formerResults={list.data.hasFormerResults}
        onCreate={() => open('LeagueCreate')} onJoin={() => open('LeagueJoin')} onResults={() => openResults()}>{invitations}</LeagueEmpty>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: semantic.screen }}>
      {overview.data ? (
        <LeagueMain userId={userId} data={overview.data} refreshControl={pull.refreshControl} onSwitch={() => setSwitching(true)} onInvite={() => onSelect(shown.leagueId, true)}
          onResults={() => openResults(shown.leagueId)} onChanged={onChanged}
          onChat={() => navigation.navigate('FriendLeague', { screen: 'LeagueChat', params: { leagueId: shown.leagueId } })}
          // Chosen from here on: what is being written stays, whatever the tab or the list would open on next.
          onWrite={() => { if (leagueId !== shown.leagueId) onSelect(shown.leagueId); }}>{invitations}</LeagueMain>
      ) : overview.isError && !gone ? (
        <ErrorState title="리그를 불러오지 못했어요." error={overview.error} onRetry={() => void refetchOverview()}
          secondaryAction={list.data.leagues.length > 1 ? { label: '다른 리그 보기', onPress: () => setSwitching(true), testID: 'league-error-switch' } : undefined} />
      ) : <LeagueLoading />}
      <LeagueSwitcherSheet visible={switching} data={list.data} selectedId={shown.leagueId} onClose={() => setSwitching(false)}
        onSelect={(id) => { setSwitching(false); if (id !== shown.leagueId) onSelect(id); }}
        onCreate={() => open('LeagueCreate')} onJoin={() => open('LeagueJoin')} onResults={() => openResults()} />
      {me && overview.data ? (
        <LeagueInviteSheet visible={invite && leagueId === shown.leagueId} me={me} league={overview.data.league} onClose={() => onSelect(shown.leagueId)} />
      ) : null}
    </View>
  );
}

const NO_RESULTS: readonly LeagueUnseenResult[] = [];

function LeagueLoading() {
  return (
    <ScrollView testID="league-loading" style={{ flex: 1, backgroundColor: semantic.screen }} contentContainerStyle={{ padding: 20, gap: 16 }}
      accessible accessibilityLabel="리그를 불러오는 중" accessibilityState={{ busy: true }}>
      <SectionSkeleton lines={3} height={24} />
      <SectionSkeleton lines={1} height={180} />
      <SectionSkeleton lines={4} height={32} />
    </ScrollView>
  );
}
