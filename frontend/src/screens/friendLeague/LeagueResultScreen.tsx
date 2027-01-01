import React, { useCallback, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ScrollView, Text, View } from '../../theme/native';
import { primaryGradient, semantic } from '../../theme/tokens';
import { friendLeagueTab } from '../../app/navigation/friendLeagueEntry';
import type { FriendLeagueStackParamList, RootNavigationProp } from '../../app/navigation/types';
import ErrorNotice from '../../components/states/ErrorNotice';
import ErrorState from '../../components/states/ErrorState';
import FullPageLoading from '../../components/states/FullPageLoading';
import { restartLeague } from '../../features/friendLeague/api';
import type { LeagueResultDto } from '../../features/friendLeague/dto';
import { resultLines } from '../../features/friendLeague/result';
import { roundPeriod, standingRates } from '../../features/friendLeague/rules';
import { useLeagueViewer, useRefreshLeagues } from '../../features/friendLeague/useFriendLeague';
import { useLeagueResult, useMarkResultSeen } from '../../features/friendLeague/useLeagueResult';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import LeagueFrame from './LeagueFrame';
import LeagueGraph from './LeagueGraph';
import LeagueIcon from './LeagueIcon';
import { Footer, Headline, LeagueButton, PAGE } from './LeagueParts';
import LeagueResultShareSheet from './LeagueResultShareSheet';
import LeagueStandings from './LeagueStandings';

type Props = NativeStackScreenProps<FriendLeagueStackParamList, 'LeagueResult'>;

/** 20 내 결과와 전체 순위 of one finished round: after its winner screen, or from 지난 리그 결과. */
export default function LeagueResultScreen({ route, navigation }: Props) {
  const { leagueId, roundId } = route.params;
  const { userId, failed, error, retry } = useLeagueViewer();
  const { selectedAccount } = useTradingAccount();
  const result = useLeagueResult(userId, { leagueId, roundId });
  const { data } = result;
  useMarkResultSeen(userId, data);
  const refresh = useRefreshLeagues(userId);
  const season = selectedAccount?.mode === 'season';
  const openLeague = useCallback(() => {
    refresh(leagueId);
    navigation.getParent<RootNavigationProp>()?.popTo('MainTabs', friendLeagueTab(season, { leagueId }));
  }, [leagueId, navigation, refresh, season]);
  return (
    <LeagueFrame testID="league-result" title={data ? `${data.league.name} 결과` : '리그 결과'} close plain>
      {data ? <Result data={data} onLeague={openLeague} onClose={() => navigation.goBack()} onRefused={() => refresh(leagueId)} />
        : failed || result.isError ? <ErrorState title="리그 결과를 불러오지 못했어요." error={error ?? result.error} onRetry={() => { retry(); void result.refetch(); }} />
          : <FullPageLoading message="리그 결과를 불러오는 중이에요." />}
    </LeagueFrame>
  );
}

function Result({ data, onLeague, onClose, onRefused }: {
  data: LeagueResultDto; onLeague: () => void; onClose: () => void;
  /** The league is not what this screen knew (restarted on another phone, owned by someone else): read it again. */
  onRefused: () => void;
}) {
  const { league, round, standings, graph, large } = data;
  const rates = useMemo(() => standingRates(standings), [standings]);
  const [sharing, setSharing] = useState(false);
  const restart = useMutation({ mutationFn: () => restartLeague(league.leagueId), retry: false, onSuccess: onLeague, onError: onRefused });
  const shareable = round.rankedCount > 0;
  const next = !league.isMember || league.status === 'closed' ? 'close' : league.status === 'active' ? 'league' : league.isOwner ? 'restart' : 'close';
  return (
    <>
      <ScrollView testID="league-result-scroll" nestedScrollEnabled style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: PAGE, paddingTop: 8, paddingBottom: 16 }}>
        <Headline testID="league-result-title" lines={resultLines(data)} />
        {graph ? <View style={{ marginTop: 18 }}><LeagueGraph graph={graph} standings={standings} rates={rates} large={large} finished /></View>
          // The graph carries the round's dates; without one they are said here.
          : <Text testID="league-result-period" style={{ marginTop: 6, fontSize: 14, lineHeight: 20, color: semantic.secondary }}>{roundPeriod(round)}</Text>}
        <View style={{ marginTop: large ? 0 : 12 }}><LeagueStandings standings={standings} rates={rates} large={large} finished /></View>
      </ScrollView>
      <Footer>
        {restart.isError ? <ErrorNotice testID="league-result-restart-error" error={restart.error} style={{ fontSize: 13, lineHeight: 19, color: semantic.warning }} /> : null}
        {shareable ? (
          <LeagueButton testID="league-result-share-button" label="결과 공유하기" leadingIcon={<LeagueIcon name="share" size={20} color={primaryGradient.foreground} />} onPress={() => setSharing(true)} />
        ) : null}
        {next === 'league' ? <LeagueButton testID="league-result-league" label="새로 시작한 리그 보기" quiet={shareable} onPress={onLeague} />
          : next === 'restart' ? <LeagueButton testID="league-result-restart" label="리그 다시 시작하기" quiet={shareable} state={restart.isPending ? 'loading' : 'enabled'} onPress={() => { if (!restart.isPending) restart.mutate(); }} />
            : <LeagueButton testID="league-result-done" label="닫기" quiet={shareable} onPress={onClose} />}
      </Footer>
      <LeagueResultShareSheet visible={sharing} data={data} onClose={() => setSharing(false)} />
    </>
  );
}
