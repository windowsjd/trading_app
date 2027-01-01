import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import ProfileAvatar from '../../components/common/ProfileAvatar';
import Svg, { Circle, Path } from 'react-native-svg';
import { useAppearance } from '../../theme/appearance';
import { semantic } from '../../theme/tokens';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from '../../theme/native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import type { MyStackParamList } from '../../app/navigation/types';
import { QUERY_KEYS } from '../../constants/queryKeys';
import {
  changeFriendship,
  getFriends,
  type FriendAction,
  type FriendUser,
} from '../../features/friends/api';
import { refreshFriendship } from '../../features/friends/cache';
import { blockedRequestMessage } from '../../features/friends/friendAction';
import { getApiErrorCode } from '../../services/api/errorMapper';
import ActionPressable from '../../components/common/ActionPressable';
import InlineEmptyState from '../../components/states/InlineEmptyState';
import AdminDiagnosticPanel from '../../components/states/AdminDiagnosticPanel';

type Props = NativeStackScreenProps<MyStackParamList, 'Friends'>;
const tabs = [
  { key: 'list', label: '친구 목록' },
  { key: 'requests', label: '받은 요청' },
  { key: 'search', label: '친구 찾기' },
] as const;
export default function FriendsScreen({ navigation, route }: Props) {
  const { colors } = useAppearance();
  const requestedTab = route?.params?.tab;
  const pushAt = route?.params?.pushAt;
  const [tab, setTab] = useState<'list' | 'requests' | 'search'>(requestedTab ?? 'list');
  // A friend-request push opens 받은 요청 even when this screen is already
  // open (`pushAt` changes per tap).
  useEffect(() => {
    if (requestedTab) setTab(requestedTab);
  }, [requestedTab, pushAt]);
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const client = useQueryClient();
  const query = useInfiniteQuery({
    queryKey:
      tab === 'list'
        ? QUERY_KEYS.friends.list
        : tab === 'requests'
          ? QUERY_KEYS.friends.requests
          : QUERY_KEYS.friends.search(search),
    queryFn: ({ pageParam, signal }) =>
      getFriends(tab, search, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => page.pagination.nextOffset ?? undefined,
    enabled: tab !== 'search' || search.length > 0,
  });
  const refresh = usePullToRefresh([{ ...query, enabled: tab !== 'search' || search.length > 0 }]);

  const { refetch } = query;
  useFocusEffect(
    useCallback(() => {
      if (tab !== 'search' || search) void refetch();
    }, [refetch, search, tab]),
  );
  const mutation = useMutation({
    mutationFn: changeFriendship,
    onSuccess: async (_data, change) => refreshFriendship(client, change),
    onError: async (error, change) => {
      await refreshFriendship(client, change);
      const code = getApiErrorCode(error);
      Alert.alert(
        '친구 관계 확인',
        blockedRequestMessage(code) ?? (code === 'FRIENDSHIP_EXISTS'
          ? '이미 친구이거나 대기 중인 요청이 있습니다.'
          : code === 'USER_NOT_FOUND'
            ? '현재 요청할 수 없는 사용자입니다.'
            : '관계가 변경되었거나 요청을 처리하지 못했습니다. 다시 확인해주세요.'),
      );
    },
  });
  const rows = [
    ...new Map(
      query.data?.pages
        .flatMap((page) => page.users)
        .map((user) => [user.userId, user]),
    ).values(),
  ];
  const act = (action: FriendAction['action'], user: FriendUser) => {
    if (action === 'remove')
      Alert.alert('친구 삭제', `${user.nickname}님을 친구에서 삭제할까요?`, [
        { text: '취소', style: 'cancel' },
        {
          text: '삭제',
          style: 'destructive',
          onPress: () => mutation.mutate({ action, user }),
        },
      ]);
    else mutation.mutate({ action, user });
  };
  const submitSearch = () => {
    if (input.trim()) { mutation.reset(); setSearch(input.trim()); }
  };
  return (
    <FlatList
      refreshControl={refresh.refreshControl}
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={rows}
      keyExtractor={(user) => user.userId}
      ListHeaderComponent={
        <View style={[styles.header, styles.headerCard]}>
          <View style={styles.actions}>
            {tabs.map((item) => (
              <ActionPressable
                key={item.key}
                accessibilityRole="tab"
                accessibilityLabel={item.label}
                accessibilityState={{ selected: tab === item.key }}
                aria-selected={tab === item.key}
                style={[styles.button, tab === item.key && styles.selected]}
                onPress={() => { mutation.reset(); setTab(item.key); }}
              >
                <Text style={[styles.buttonText, styles.tabText, tab === item.key && styles.selectedText]}>{item.label}</Text>
              </ActionPressable>
            ))}
          </View>
          {tab === 'search' ? (
            <View style={styles.searchField}>
              <TextInput
                accessibilityLabel="친구 닉네임"
                placeholder="닉네임으로 검색"
                maxLength={30}
                value={input}
                onChangeText={setInput}
                onSubmitEditing={submitSearch}
                returnKeyType="search"
                style={styles.input}
              />
              <ActionPressable
                accessibilityRole="button"
                accessibilityLabel="친구 검색"
                style={styles.searchButton}
                disabled={!input.trim()}
                onPress={submitSearch}
              >
                <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke={colors.secondary}
                  strokeWidth={2} strokeLinecap="round" focusable={false} aria-hidden>
                  <Circle cx={10} cy={10} r={6} />
                  <Path d="m15 15 5 5" />
                </Svg>
              </ActionPressable>
            </View>
          ) : null}
          {mutation.isError ? <AdminDiagnosticPanel error={mutation.error} /> : null}
          {query.isError ? <AdminDiagnosticPanel error={query.error} /> : null}
          {query.isError ? (
            <ActionPressable
              style={styles.button}
              onPress={() => void refetch()}
            >
              <Text>목록을 불러오지 못했습니다. 다시 시도</Text>
            </ActionPressable>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        query.isError || (tab === 'search' && !search) ? null : (
          <InlineEmptyState
            title={
              query.isLoading
                ? '불러오는 중입니다.'
                : tab === 'list'
                  ? '아직 친구가 없습니다.'
                  : tab === 'requests'
                    ? '받은 친구 요청이 없습니다.'
                    : '검색 결과가 없습니다.'
            }
            message={
              tab === 'list'
                ? '친구 찾기에서 닉네임으로 요청을 보내세요.'
                : '요청을 수락하면 서로의 공개된 현재 시즌 포트폴리오를 볼 수 있습니다.'
            }
          />
        )
      }
      renderItem={({ item }) => (
        <View style={styles.card}>
          <ActionPressable
            disabled={item.relationship !== 'friend' || item.active === false}
            onPress={() =>
              navigation.navigate('UserSeasonSummary', { userId: item.userId })
            }
            style={styles.profile}
          >
            <ProfileAvatar profileImageUrl={item.profileImageUrl} size={40} />
            <Text style={styles.nickname}>{item.nickname}</Text>
          </ActionPressable>
          {item.active === false ? (
            <Text style={styles.helper}>현재 이용할 수 없는 사용자입니다.</Text>
          ) : null}
          <View style={styles.actions}>
            {item.relationship === 'none' ? (
              <FriendButton
                label="친구 요청"
                disabled={mutation.isPending}
                onPress={() => act('request', item)}
              />
            ) : null}
            {item.relationship === 'sent' ? (
              <Text>요청 보냄 · 수락 대기 중</Text>
            ) : null}
            {item.relationship === 'received' ? (
              <>
                <FriendButton
                  label="수락"
                  disabled={mutation.isPending}
                  onPress={() => act('accept', item)}
                />
                <FriendButton
                  label="거절"
                  disabled={mutation.isPending}
                  onPress={() => act('reject', item)}
                />
              </>
            ) : null}
            {/* 친구 목록 itself says they are friends; only the (confirmed) removal is offered. */}
            {item.relationship === 'friend' ? (
              <FriendButton
                label="친구 삭제"
                tone="danger"
                disabled={mutation.isPending}
                onPress={() => act('remove', item)}
              />
            ) : null}
          </View>
        </View>
      )}
      ListFooterComponent={
        query.hasNextPage ? (
          <FriendButton
            label={query.isFetchingNextPage ? '불러오는 중...' : '더 보기'}
            disabled={query.isFetchingNextPage}
            onPress={() => void query.fetchNextPage()}
          />
        ) : null
      }
    />
  );
}
/** `danger`: a destructive action (친구 삭제) in the error colors; every other action keeps the plain button. */
function FriendButton({
  label,
  disabled,
  onPress,
  tone = 'plain',
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
  tone?: 'plain' | 'danger';
}) {
  const danger = tone === 'danger';
  return (
    <ActionPressable
      accessibilityRole="button"
      style={[styles.button, danger && styles.dangerButton]}
      disabled={disabled}
      onPress={onPress}
    >
      <Text style={[styles.buttonText, danger && styles.dangerText]}>{label}</Text>
    </ActionPressable>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: semantic.screen },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  header: {
    backgroundColor: semantic.surface, gap: 12 },
  headerCard: { padding: 12, borderRadius: 14 },
  card: {
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: semantic.border,
    borderRadius: 14,
    backgroundColor: semantic.surface,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  button: {
    padding: 12,
    borderWidth: 1,
    borderColor: semantic.border,
    borderRadius: 12,
    backgroundColor: semantic.raised,
    flexShrink: 1,
  },
  selected: { backgroundColor: semantic.secondaryActionSurface, borderColor: semantic.secondaryActionSurface },
  selectedText: { color: semantic.secondaryActionForeground },
  buttonText: { fontSize: 15, flexShrink: 1 },
  // 친구 목록 · 받은 요청 · 친구 찾기: a little stronger than the action labels.
  tabText: { fontWeight: '600' },
  // Error text on its own surface: 8.9:1 light, 6.2:1 dark.
  dangerButton: { backgroundColor: semantic.errorSurface, borderColor: semantic.errorSurface },
  dangerText: { color: semantic.error, fontWeight: '600' },
  nickname: { fontSize: 18, fontWeight: '700', flex: 1, minWidth: 0 },
  helper: { fontSize: 14, color: semantic.secondary, flexShrink: 1 },
  searchField: {
    backgroundColor: semantic.input,
    borderWidth: 1,
    borderColor: semantic.border,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  searchButton: { minWidth: 44, minHeight: 44, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  input: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 14,
    paddingLeft: 14,
    paddingRight: 8,
    fontSize: 16,
  },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
