import React, { useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { FlatList, Text, useWindowDimensions, View } from '../../theme/native';
import { useSafeAreaInsets } from '../../theme/safeArea';
import { semantic } from '../../theme/tokens';
import type { FriendLeagueStackParamList } from '../../app/navigation/types';
import ErrorState from '../../components/states/ErrorState';
import WhaleLoader from '../../components/states/WhaleLoader';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { getChatMedia } from '../../features/friendLeague/api';
import { mediaRows, type MediaRow } from '../../features/friendLeague/chat';
import { useLeagueViewer } from '../../features/friendLeague/useFriendLeague';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { ChatPhotoTile, TradeCard } from './ChatRows';
import LeagueFrame from './LeagueFrame';
import { PAGE } from './LeagueParts';

const PAGE_SIZE = 30;
const COLUMNS = 3;
const GAP = 4;

/** 사진과 공유한 매매: what the room shared in the last 60 days, the newest first. */
export default function LeagueMediaScreen({ navigation, route }: NativeStackScreenProps<FriendLeagueStackParamList, 'LeagueMedia'>) {
  const { leagueId } = route.params;
  const { userId, failed, error, retry } = useLeagueViewer();
  const { width } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const media = useInfiniteQuery({
    queryKey: QUERY_KEYS.friendLeague.media(userId ?? '', leagueId),
    queryFn: ({ pageParam, signal }) => getChatMedia(leagueId, { limit: PAGE_SIZE, ...(pageParam ? { before: pageParam } : {}) }, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.hasMore ? page.messages.at(-1)?.seq : undefined),
    enabled: !!userId,
  });
  const pull = usePullToRefresh([{ ...media, enabled: !!userId }]);
  const rows = useMemo(() => mediaRows(media.data?.pages.flatMap((page) => page.messages) ?? [], COLUMNS, Date.now()), [media.data]);
  const size = Math.floor((width - 2 * PAGE - (COLUMNS - 1) * GAP) / COLUMNS);
  const renderRow = ({ item }: { item: MediaRow }) => {
    if (item.kind === 'day') {
      return <Text accessibilityRole="header" style={{ marginTop: 18, marginBottom: 8, fontSize: 14, lineHeight: 20, fontWeight: '700', color: semantic.secondary }}>{item.label}</Text>;
    }
    if (item.kind === 'trade') {
      return (
        <View style={{ marginBottom: 10, gap: 4, alignItems: 'flex-start' }}>
          <Text numberOfLines={1} style={{ fontSize: 13, lineHeight: 18, fontWeight: '700' }}>{item.who}</Text>
          <TradeCard trade={item.trade} mine={item.mine} />
        </View>
      );
    }
    return (
      <View style={{ flexDirection: 'row', gap: GAP, marginBottom: GAP }}>
        {item.photos.map(({ message, index }) => (
          <ChatPhotoTile key={`${message.messageId}-${index}`} testID={`league-media-photo-${message.messageId}-${index}`} uri={message.photos[index].url} width={size} height={size}
            label={`${message.sender?.isMe ? '내' : `${message.sender?.nickname}님의`} 사진`} onPress={() => navigation.navigate('LeaguePhotos', { photos: message.photos, index })} />
        ))}
      </View>
    );
  };
  return (
    <LeagueFrame testID="league-media" title="사진과 공유한 매매">
      {media.data ? (
        <FlatList data={rows} keyExtractor={(row) => row.key} renderItem={renderRow} refreshControl={pull.refreshControl}
          contentContainerStyle={{ paddingHorizontal: PAGE, paddingBottom: Math.max(bottom, 12) + 12, flexGrow: 1 }}
          ListHeaderComponent={rows.length ? <Text style={{ marginTop: 16, fontSize: 13, lineHeight: 19, color: semantic.secondary }}>최근 60일 동안 올린 것만 볼 수 있어요.</Text> : null}
          ListEmptyComponent={(
            <View testID="league-media-empty" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
              <Text style={{ textAlign: 'center', fontSize: 15, lineHeight: 23, color: semantic.secondary }}>최근 60일 동안 올린{'\n'}사진이나 매매가 없어요.</Text>
            </View>
          )}
          onEndReachedThreshold={0.6} onEndReached={() => { if (media.hasNextPage && !media.isFetchingNextPage && !media.isError) void media.fetchNextPage(); }}
          ListFooterComponent={media.isFetchingNextPage ? <WhaleLoader size={22} accessibilityLabel="더 불러오는 중" /> : null} />
      ) : failed || media.isError ? (
        <ErrorState title="사진과 매매를 불러오지 못했어요." error={error ?? media.error} onRetry={() => { retry(); void media.refetch(); }} />
      ) : <View style={{ flex: 1, justifyContent: 'center' }}><WhaleLoader size={32} accessibilityLabel="사진과 매매를 불러오는 중" /></View>}
    </LeagueFrame>
  );
}
