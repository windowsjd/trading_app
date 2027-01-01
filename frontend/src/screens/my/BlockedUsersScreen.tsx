import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FlatList, Text, View } from '../../theme/native';
import { useSafeAreaInsets } from '../../theme/safeArea';
import { semantic } from '../../theme/tokens';
import ErrorNotice from '../../components/states/ErrorNotice';
import ErrorState from '../../components/states/ErrorState';
import WhaleLoader from '../../components/states/WhaleLoader';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { getBlockedUsers, unblockUser, type BlockedUser } from '../../features/blocks/api';
import { refreshAfterBlock } from '../../features/blocks/refreshAfterBlock';
import { dayText } from '../../features/friendLeague/rules';
import { useLeagueViewer } from '../../features/friendLeague/useFriendLeague';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { PAGE, PersonRow, SmallButton } from '../friendLeague/LeagueParts';

const LINE = { fontSize: 14, lineHeight: 22 } as const;
const nameOf = (user: BlockedUser) => user.nickname ?? '익명 작성자';

/** 13 차단한 사용자 (MY › 설정): one list for the community and the league chats. An anonymous author is a day and nothing else. */
export default function BlockedUsersScreen() {
  const { userId, failed, error, retry } = useLeagueViewer();
  const { bottom } = useSafeAreaInsets();
  const client = useQueryClient();
  const key = QUERY_KEYS.blocks.list(userId ?? '');
  const blocks = useQuery({ queryKey: key, queryFn: ({ signal }) => getBlockedUsers(signal), enabled: !!userId, refetchOnMount: 'always' });
  const pull = usePullToRefresh([{ ...blocks, enabled: !!userId }]);
  const [ended, setEnded] = useState<BlockedUser | null>(null);
  const unblock = useMutation({
    mutationFn: (user: BlockedUser) => unblockUser(user.blockId),
    retry: false,
    onMutate: () => setEnded(null),
    onSuccess: (_, user) => {
      client.setQueryData<BlockedUser[]>(key, (now) => now?.filter((other) => other.blockId !== user.blockId));
      setEnded(user);
    },
    // Also when it was already ended elsewhere: the list says what is left.
    onSettled: () => refreshAfterBlock(client),
  });
  if (!blocks.data) {
    return failed || blocks.isError ? (
      <ErrorState title="차단한 사용자를 불러오지 못했어요." error={error ?? blocks.error} onRetry={() => { retry(); void blocks.refetch(); }} />
    ) : <View style={{ flex: 1, justifyContent: 'center', backgroundColor: semantic.screen }}><WhaleLoader size={32} accessibilityLabel="차단한 사용자를 불러오는 중" /></View>;
  }
  return (
    <FlatList testID="blocked-users-screen" style={{ flex: 1, backgroundColor: semantic.screen }} refreshControl={pull.refreshControl}
      contentContainerStyle={{ flexGrow: 1, paddingHorizontal: PAGE, paddingTop: 16, paddingBottom: Math.max(bottom, 12) + 12 }}
      data={blocks.data} keyExtractor={(user) => user.blockId}
      ListHeaderComponent={(
        <View style={{ marginBottom: 8, gap: 8 }}>
          <Text style={{ ...LINE, color: semantic.secondary }}>차단한 사람의 메시지, 사진, 글은 나에게 보이지 않아요. 상대에게는 알리지 않아요.</Text>
          {ended ? (
            <Text testID="blocked-users-ended" accessibilityLiveRegion="polite" style={{ ...LINE, fontWeight: '700' }}>
              {nameOf(ended)}{ended.kind === 'member' ? '님을 차단 해제했어요. 친구였다면 친구 요청을 다시 보내주세요.' : '를 차단 해제했어요.'}
            </Text>
          ) : null}
          {unblock.isError ? <ErrorNotice testID="blocked-users-error" error={unblock.error} style={{ ...LINE, color: semantic.warning }} /> : null}
        </View>
      )}
      renderItem={({ item }) => {
        const pending = unblock.isPending && unblock.variables.blockId === item.blockId;
        return (
          <View style={{ borderBottomWidth: 1, borderBottomColor: semantic.border }}>
            <PersonRow testID={`blocked-user-${item.blockId}`} minHeight={71} name={nameOf(item)} profileImageUrl={item.profileImageUrl} note={`${dayText(item.blockedOn)} 차단`}>
              <SmallButton testID={`blocked-user-unblock-${item.blockId}`} label="차단 해제" spoken={`${nameOf(item)}, ${dayText(item.blockedOn)} 차단, 차단 해제`}
                busy={pending} disabled={unblock.isPending && !pending} onPress={() => { if (!unblock.isPending) unblock.mutate(item); }} />
            </PersonRow>
          </View>
        );
      }}
      ListEmptyComponent={<Text testID="blocked-users-empty" style={{ paddingVertical: 48, textAlign: 'center', fontSize: 15, lineHeight: 23, color: semantic.secondary }}>차단한 사용자가 없어요.</Text>} />
  );
}
