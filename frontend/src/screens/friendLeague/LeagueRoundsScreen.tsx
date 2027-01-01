import React from 'react';
import { useQuery } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { FlatList, Text, View } from '../../theme/native';
import { useSafeAreaInsets } from '../../theme/safeArea';
import { semantic } from '../../theme/tokens';
import type { FriendLeagueStackParamList } from '../../app/navigation/types';
import { QUERY_KEYS } from '../../constants/queryKeys';
import ActionPressable from '../../components/common/ActionPressable';
import RowChevron from '../../components/common/RowChevron';
import EmptyState from '../../components/states/EmptyState';
import ErrorState from '../../components/states/ErrorState';
import FullPageLoading from '../../components/states/FullPageLoading';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { getFormerRounds, getLeagueRounds } from '../../features/friendLeague/api';
import type { LeagueRoundItem } from '../../features/friendLeague/dto';
import { rateText, roundPeriod, winnersText } from '../../features/friendLeague/rules';
import { useLeagueViewer } from '../../features/friendLeague/useFriendLeague';
import LeagueFrame from './LeagueFrame';
import { PAGE } from './LeagueParts';

/** 지난 리그 결과: the finished rounds of one league, or (`leagueId` unset) of every league I took part in. */
export default function LeagueRoundsScreen({ route, navigation }: NativeStackScreenProps<FriendLeagueStackParamList, 'LeagueRounds'>) {
  const { leagueId } = route.params;
  const { userId, failed, error, retry } = useLeagueViewer();
  const { bottom } = useSafeAreaInsets();
  const rounds = useQuery({
    queryKey: QUERY_KEYS.friendLeague.rounds(userId ?? '', leagueId ?? 'all'),
    queryFn: ({ signal }) => (leagueId ? getLeagueRounds(leagueId, signal) : getFormerRounds(signal)),
    enabled: !!userId,
  });
  const { refreshControl } = usePullToRefresh([{ ...rounds, enabled: !!userId }]);
  return (
    <LeagueFrame testID="league-rounds" title="지난 리그 결과">
      {failed || (rounds.isError && !rounds.data) ? (
        <ErrorState title="지난 결과를 불러오지 못했어요." error={error ?? rounds.error} onRetry={() => { retry(); void rounds.refetch(); }} />
      ) : !rounds.data ? <FullPageLoading message="지난 결과를 불러오는 중이에요." /> : (
        <FlatList data={rounds.data.rounds} keyExtractor={(round) => round.roundId} refreshControl={refreshControl}
          contentContainerStyle={{ flexGrow: 1, paddingHorizontal: PAGE, paddingTop: 4, paddingBottom: bottom + 24 }}
          renderItem={({ item }) => <RoundRow round={item} named={!leagueId} onPress={() => navigation.navigate('LeagueResult', { leagueId: item.leagueId, roundId: item.roundId })} />}
          ListEmptyComponent={<EmptyState title="아직 끝난 리그가 없어요." message="2주가 지나면 이곳에서 결과를 볼 수 있어요." />} />
      )}
    </LeagueFrame>
  );
}

function RoundRow({ round, named, onPress }: { round: LeagueRoundItem; named: boolean; onPress: () => void }) {
  const mine = round.myRank ? `내 순위 ${round.myRank}위${round.myReturnRate ? `, ${rateText(round.myReturnRate)}` : ''}` : '나는 거래하지 않았어요';
  const winner = winnersText(round.winners);
  const title = `${named ? `${round.leagueName} · ` : ''}${roundPeriod(round)}`, outcome = winner ? `${winner} 우승` : '거래한 사람이 없었어요';
  return (
    <ActionPressable testID={`league-round-${round.roundId}`} accessibilityRole="button" accessibilityLabel={`${title}, ${outcome}, ${mine}`} accessibilityHint="결과 보기" onPress={onPress}
      style={{ minHeight: 84, marginHorizontal: -PAGE, paddingHorizontal: PAGE, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderBottomColor: semantic.border }}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ fontSize: 13, lineHeight: 19, color: semantic.secondary }}>{title}</Text>
        <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: '700' }}>{outcome}</Text>
        <Text style={{ fontSize: 14, lineHeight: 20, color: semantic.secondary }}>{mine}</Text>
      </View>
      <RowChevron />
    </ActionPressable>
  );
}
