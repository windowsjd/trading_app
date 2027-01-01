import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  FlatList, KeyboardAvoidingView, Platform, Text, TextInput, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent,
} from '../../theme/native';
import { useSafeAreaInsets } from '../../theme/safeArea';
import { primaryGradient, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import type { FriendLeagueStackParamList } from '../../app/navigation/types';
import ActionPressable from '../../components/common/ActionPressable';
import ErrorState from '../../components/states/ErrorState';
import WhaleLoader from '../../components/states/WhaleLoader';
import { pickCommunityPhotos } from '../../features/community/photoPicker';
import { photoProblemText } from '../../features/community/photoRules';
import { deleteChatMessage } from '../../features/friendLeague/api';
import { CHAT_MAX_PHOTOS, chatRows, withDeleted, type ChatLog, type ChatMessage, type ChatRow } from '../../features/friendLeague/chat';
import { useLeagueOverview, useLeagueViewer, useRefreshLeagues } from '../../features/friendLeague/useFriendLeague';
import { otherSender } from '../../features/friendLeague/report';
import { useLeagueChat } from '../../features/friendLeague/useLeagueChat';
import { useAppActive } from '../../hooks/useAppActive';
import { useKeyboardCover } from '../../hooks/useKeyboardCover';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { ERROR_CODE } from '../../models/enums/errorCode';
import { getApiErrorCode } from '../../services/api/errorMapper';
import { copyText } from '../../utils/clipboard';
import { CHAT_SIDE, ChatRowView, type ChatRowActions } from './ChatRows';
import { ActionRows, LeagueConfirm, useLast, type LeagueAction } from './LeagueActions';
import { LEAGUE_COLORS } from './leagueColors';
import LeagueFrame from './LeagueFrame';
import LeagueIcon from './LeagueIcon';
import { INPUT_FONT_CAP } from './LeagueParts';
import LeagueSheet from './LeagueSheet';
import { useBlockMember } from './useBlockMember';
import { useChatComposer } from './useChatComposer';

/** Reading above this far from the newest message: a new one does not pull the list down. */
const NEAR_END = 60;
/** The rows on screen stay where they are when others are added at either end. */
const KEEP_VISIBLE = { minIndexForVisible: 0, autoscrollToTopThreshold: NEAR_END };
const NOTICE = { fontSize: 13, lineHeight: 19, color: semantic.warning } as const;

/** 07 the league's chat room. */
export default function LeagueChatScreen({ navigation, route }: NativeStackScreenProps<FriendLeagueStackParamList, 'LeagueChat'>) {
  const { leagueId, draft } = route.params;
  const viewer = useLeagueViewer();
  const { userId } = viewer;
  const active = [useIsFocused(), useAppActive()].every(Boolean);
  const client = useQueryClient();
  const { width } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const { mode, colors } = useAppearance();
  const cover = useKeyboardCover(true, bottom);
  const overview = useLeagueOverview(userId, leagueId, false);
  const refresh = useRefreshLeagues(userId);
  const [gone, setGone] = useState(false);
  const chat = useLeagueChat({
    userId, leagueId, active, onGone: useCallback(() => setGone(true), []), onChanged: useCallback(() => refresh(leagueId), [leagueId, refresh]),
  });
  const composer = useChatComposer(userId, leagueId, { initial: draft });
  const league = overview.data?.league;
  const missing = gone || [chat.query.error, overview.error].some((error) => getApiErrorCode(error) === ERROR_CODE.FRIEND_LEAGUE_NOT_FOUND);
  useEffect(() => { if (missing) refresh(); }, [missing, refresh]);

  const rows = useMemo(() => chatRows(chat.log, chat.outgoing, Date.now()).reverse(), [chat.log, chat.outgoing]);
  const list = useRef<React.ComponentRef<typeof FlatList<ChatRow>>>(null);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const above = useRef(false);
  const toEnd = (animated = true) => { list.current?.scrollToOffset({ offset: 0, animated }); setUnseen(false); };

  // A message that came while older ones were being read waits behind a button.
  const [unseen, setUnseen] = useState(false);
  const newest = chat.log?.messages.at(-1);
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (!newest) return;
    if (seen.current !== null && newest.seq > seen.current && above.current && !newest.sender?.isMe && newest.kind !== 'system') setUnseen(true);
    seen.current = newest.seq;
  }, [newest]);
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    above.current = event.nativeEvent.contentOffset.y > NEAR_END;
    if (!above.current && unseen) setUnseen(false);
  };

  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const addPhotos = () => composer.allow(() => {
    if (picking) return;
    setPicking(true);
    setProblem(null);
    pickCommunityPhotos(CHAT_MAX_PHOTOS).then(
      (photos) => { if (photos.length) navigation.navigate('LeaguePhotoSend', { leagueId, photos }); },
      (error: unknown) => setProblem(photoProblemText(error)),
    ).finally(() => setPicking(false));
  });

  const [menu, setMenu] = useState<ChatMessage | null>(null);
  const shownMenu = useLast(menu);
  const [deleting, setDeleting] = useState<ChatMessage | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  const remove = useMutation({
    mutationFn: (message: ChatMessage) => deleteChatMessage(leagueId, message.messageId),
    retry: false,
    onSuccess: (_, message) => {
      client.setQueryData<ChatLog>(QUERY_KEYS.friendLeague.chat(userId ?? '', leagueId), (log) => log && withDeleted(log, message.messageId));
      setDeleting(null);
    },
  });
  const blocking = useBlockMember(leagueId);
  const menuActions = (message: ChatMessage): LeagueAction[] => {
    const { body } = message;
    const person = otherSender(message);
    return [
      ...(body ? [{ key: 'copy', icon: 'copy' as const, label: '복사', onPress: () => { setMenu(null); setCopied(copyText(body)); } }] : []),
      ...(message.sender?.isMe ? [{ key: 'delete', icon: 'trash' as const, label: '삭제', danger: true,
        onPress: () => { setMenu(null); remove.reset(); setDeleting(message); } }] : []),
      ...(person ? [
        { key: 'report', icon: 'flag' as const, label: '신고하기', note: '운영팀이 확인해요',
          onPress: () => { setMenu(null); navigation.navigate('LeagueReport', { leagueId, target: { kind: 'message', message } }); } },
        { key: 'block', icon: 'block' as const, label: '차단하기', note: '이 사람의 메시지와 글이 나에게만 안 보여요',
          onPress: () => { setMenu(null); blocking.ask(person); } },
      ] : []),
    ];
  };
  const { retry, discard } = composer.sender;
  const allowRef = useRef(composer.allow);
  useEffect(() => { allowRef.current = composer.allow; });
  const actions = useMemo<ChatRowActions>(() => ({
    onMenu: setMenu,
    onPhotos: (message, index) => navigation.navigate('LeaguePhotos', { photos: message.photos, index }),
    onRetry: (item) => allowRef.current(() => retry(item)),
    onDiscard: discard,
  }), [discard, navigation, retry]);

  const frame = (children: React.ReactNode) => (
    <LeagueFrame testID="league-chat" title={league?.name ?? '리그 채팅'} note={league ? `${league.memberCount}명` : undefined}
      right={missing ? undefined : (
        <ActionPressable testID="league-chat-menu" accessibilityRole="button" accessibilityLabel="채팅방 설정" onPress={() => navigation.navigate('LeagueChatMenu', { leagueId })}
          style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
          <LeagueIcon name="more" size={22} strokeWidth={4} color={colors.text} />
        </ActionPressable>
      )}>{children}</LeagueFrame>
  );
  if (missing) {
    return frame(<ErrorState title="이 리그의 채팅을 볼 수 없어요." message="리그에서 나갔거나 리그가 끝났어요." error={chat.query.error ?? overview.error} actionLabel="돌아가기" onRetry={() => { if (navigation.canGoBack()) navigation.goBack(); }} />);
  }
  if (!chat.log) {
    if (viewer.failed || chat.query.isError) {
      return frame(<ErrorState title="채팅을 불러오지 못했어요." error={viewer.error ?? chat.query.error} onRetry={() => { viewer.retry(); void chat.query.refetch(); }} />);
    }
    return frame(<View style={{ flex: 1, justifyContent: 'center' }}><WhaleLoader size={32} accessibilityLabel="채팅을 불러오는 중" /></View>);
  }
  const notice = problem ?? composer.notice;
  return frame(
    <KeyboardAvoidingView style={{ flex: 1 }} enabled={Platform.OS === 'ios'} behavior="padding">
      <View style={{ flex: 1, paddingBottom: Platform.OS === 'ios' ? 0 : cover }}>
        <View style={{ flex: 1 }}>
          {rows.length ? (
            <FlatList ref={list} testID="league-chat-list" inverted keyboardShouldPersistTaps="handled" data={rows} keyExtractor={(row) => row.key}
              renderItem={({ item }) => <ChatRowView row={item} width={width} actions={actions} />}
              contentContainerStyle={{ paddingHorizontal: CHAT_SIDE, paddingVertical: 16 }}
              initialNumToRender={20} maxToRenderPerBatch={15} windowSize={11}
              maintainVisibleContentPosition={KEEP_VISIBLE} onScroll={onScroll} scrollEventThrottle={32}
              onEndReachedThreshold={0.8} onEndReached={() => { if (chat.older !== 'failed') void chat.loadOlder(); }}
              // The top of the room: an inverted list ends there.
              ListFooterComponent={chat.log.hasMore ? (chat.older === 'failed' ? (
                <ActionPressable testID="league-chat-older-retry" accessibilityRole="button" onPress={() => void chat.loadOlder()}
                  style={{ minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ fontSize: 13, lineHeight: 19, fontWeight: '700', color: semantic.secondaryActionForeground }}>이전 대화를 불러오지 못했어요. 다시 시도</Text>
                </ActionPressable>
              ) : <WhaleLoader size={22} accessibilityLabel="이전 대화를 불러오는 중" />) : null} />
          ) : (
            <View testID="league-chat-empty-room" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
              <Text style={{ textAlign: 'center', fontSize: 15, lineHeight: 23, color: semantic.secondary }}>아직 대화가 없어요.{'\n'}먼저 인사를 건네보세요.</Text>
            </View>
          )}
          {unseen || copied ? (
            <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 10, alignItems: 'center' }}>
              {unseen ? (
                <ActionPressable testID="league-chat-new" accessibilityRole="button" accessibilityLabel="새 메시지로 이동" onPress={() => toEnd()}
                  style={{ minHeight: 44, borderRadius: 22, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: semantic.inverse }}>
                  <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '700', color: semantic.onInverse }}>새 메시지</Text>
                  <LeagueIcon name="down" size={16} strokeWidth={2.4} color={colors.onInverse} />
                </ActionPressable>
              ) : (
                <View style={{ borderRadius: 18, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: semantic.inverse }}>
                  <Text accessibilityLiveRegion="polite" style={{ fontSize: 13, lineHeight: 20, color: semantic.onInverse }}>복사했어요</Text>
                </View>
              )}
            </View>
          ) : null}
        </View>

        <View style={{ borderTopWidth: 1, borderTopColor: semantic.border, backgroundColor: semantic.screen, paddingHorizontal: 12, paddingTop: 10,
          paddingBottom: cover > 0 ? 10 : Math.max(bottom, 10), gap: 6 }}>
          {notice ? <Text testID="league-chat-notice" accessibilityLiveRegion="polite" style={[NOTICE, { paddingHorizontal: 4 }]}>{notice}</Text> : null}
          {composer.restricted ? (
            <Text testID="league-chat-restricted" style={[NOTICE, { paddingHorizontal: 4, paddingVertical: 12, textAlign: 'center' }]}>{composer.restricted}</Text>
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
              <ActionPressable testID="league-chat-photo" feedback="button" accessibilityRole="button" accessibilityLabel="사진 보내기" accessibilityState={{ busy: picking }}
                onPress={addPhotos} style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: LEAGUE_COLORS[mode].bubble }}>
                {picking ? <WhaleLoader size={20} /> : <LeagueIcon name="plus" size={20} strokeWidth={2.4} color={colors.text} />}
              </ActionPressable>
              <TextInput ref={input} testID="league-chat-input" accessibilityLabel="채팅 메시지" value={composer.text} onChangeText={(value) => { setProblem(null); composer.change(value); }}
                // A browser's text area is two lines high unless told; the phone's grows from one.
                placeholder="메시지 보내기" multiline maxFontSizeMultiplier={INPUT_FONT_CAP} {...(Platform.OS === 'web' ? { rows: 1 } : {})}
                style={{ flex: 1, minWidth: 0, minHeight: 44, maxHeight: 120, borderWidth: 1, borderColor: LEAGUE_COLORS[mode].ahead, borderRadius: 22,
                  paddingHorizontal: 16, paddingTop: 11, paddingBottom: 11, fontSize: 15, lineHeight: 20, backgroundColor: semantic.surface }} />
              <ActionPressable testID="league-chat-send" feedback="button" accessibilityRole="button" accessibilityLabel="보내기"
                onPress={() => { if (composer.empty) input.current?.focus(); else composer.submit(() => toEnd(false)); }}
                style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: primaryGradient.colors[0] }}>
                <LeagueIcon name="send" size={20} strokeWidth={2.4} color="#ffffff" />
              </ActionPressable>
            </View>
          )}
        </View>
      </View>

      <LeagueSheet testID="league-message-sheet" visible={!!menu} title="메시지" onClose={() => setMenu(null)}>
        {shownMenu ? <ActionRows testID="league-message" actions={menuActions(shownMenu)} /> : null}
      </LeagueSheet>
      <LeagueConfirm testID="league-message-delete" visible={!!deleting} title="메시지를 삭제할까요?"
        message="모두에게 “삭제된 메시지예요.”로 보이고, 되돌릴 수 없어요." confirmLabel="삭제" busy={remove.isPending}
        error={remove.isError ? remove.error : undefined} onClose={() => setDeleting(null)} onConfirm={() => { if (deleting) remove.mutate(deleting); }} />
      {blocking.question}
      {composer.rulesSheet}
    </KeyboardAvoidingView>,
  );
}
