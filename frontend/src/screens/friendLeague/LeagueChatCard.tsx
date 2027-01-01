import React, { useRef, useState } from 'react';
import { Text, TextInput, View } from '../../theme/native';
import { brandAccent, primaryGradient, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import ActionPressable from '../../components/common/ActionPressable';
import ProfileAvatar from '../../components/common/ProfileAvatar';
import { clockText, messageSummary, type ChatCard, type ChatMessage } from '../../features/friendLeague/chat';
import { useOutgoing } from '../../features/friendLeague/useLeagueChat';
import LeagueIcon from './LeagueIcon';
import { LEAGUE_COLORS } from './leagueColors';
import { INPUT_FONT_CAP } from './LeagueParts';
import { useChatComposer } from './useChatComposer';

const unreadText = (unread: number) => (unread > 99 ? '99+' : String(unread));

/**
 * 리그 채팅 on the league screen: how many are unread, the last two messages
 * and an input that sends right here. The upper part opens the room.
 */
export default function LeagueChatCard({ userId, leagueId, card, onOpen, onFocus, onBlur }: {
  userId: string | null; leagueId: string; card: ChatCard; onOpen: () => void;
  /** The input took the keyboard: the screen keeps this view above it. */
  onFocus: (input: View | null) => void; onBlur: () => void;
}) {
  const { mode, colors } = useAppearance();
  const { ink } = brandAccent[mode];
  const box = useRef<View>(null);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  // The writing rules are read only once someone starts to write.
  const [writing, setWriting] = useState(false);
  const composer = useChatComposer(userId, leagueId, { ready: writing });
  const outgoing = useOutgoing(userId, leagueId);
  const failed = outgoing.filter((item) => item.state === 'failed').length;
  const muted = !card.notifyMessages;
  const label = ['리그 채팅 열기', card.unread ? `읽지 않은 메시지 ${unreadText(card.unread)}개` : null, muted ? '알림 꺼짐' : null,
    ...card.messages.map((message) => `${message.sender?.isMe ? '나' : message.sender?.nickname}, ${messageSummary(message)}`)].filter(Boolean).join(', ');
  return (
    <View testID="league-chat-card" style={{ marginTop: 16, marginBottom: 4, borderRadius: 16, backgroundColor: LEAGUE_COLORS[mode].wash }}>
      <ActionPressable testID="league-chat-open" accessibilityRole="button" accessibilityLabel={label} onPress={onOpen}
        style={{ borderRadius: 16, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6, gap: 8, backgroundColor: LEAGUE_COLORS[mode].wash }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7 }}>
          <LeagueIcon name="chat" size={22} color={ink} />
          <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: '700' }}>리그 채팅</Text>
          {card.unread ? (
            <View testID="league-chat-unread" style={{ minWidth: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', backgroundColor: semantic.alert }}>
              <Text maxFontSizeMultiplier={1.4} style={{ fontSize: 12, lineHeight: 20, fontWeight: '700', color: semantic.onAlert }}>{unreadText(card.unread)}</Text>
            </View>
          ) : null}
          <View style={{ flex: 1 }} />
          {muted ? (
            <View testID="league-chat-muted" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <LeagueIcon name="muted" size={16} color={colors.secondary} />
              <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: '500', color: semantic.secondary }}>알림 꺼짐</Text>
            </View>
          ) : null}
          <LeagueIcon name="next" size={18} strokeWidth={2.4} color={colors.secondary} />
        </View>
        {card.messages.map((message, index) => (
          <LastMessage key={message.messageId} message={message} unread={!message.sender?.isMe && card.unread >= card.messages.length - index} />
        ))}
        {card.messages.length ? null : (
          <Text testID="league-chat-empty" style={{ fontSize: 14, lineHeight: 22, color: semantic.secondary }}>아직 대화가 없어요. 먼저 인사를 건네보세요.</Text>
        )}
      </ActionPressable>
      <View style={{ paddingHorizontal: 16, paddingTop: 6, paddingBottom: 16, gap: 6 }}>
        {composer.restricted ? <Text testID="league-chat-restricted" style={NOTICE}>{composer.restricted}</Text> : (
          <View ref={box} collapsable={false} style={{ minHeight: 44, borderRadius: 22, paddingLeft: 16, paddingRight: 6, flexDirection: 'row', alignItems: 'center',
            gap: 8, backgroundColor: semantic.surface }}>
            <TextInput ref={input} testID="league-chat-input" accessibilityLabel="채팅 메시지" value={composer.text} onChangeText={composer.change}
              onFocus={() => { setWriting(true); onFocus(box.current); }} onBlur={onBlur}
              placeholder="메시지 보내기" maxFontSizeMultiplier={INPUT_FONT_CAP} returnKeyType="send" submitBehavior="submit" onSubmitEditing={() => composer.submit()}
              style={{ flex: 1, minWidth: 0, minHeight: 44, paddingVertical: 0, fontSize: 14, backgroundColor: 'transparent' }} />
            <ActionPressable testID="league-chat-send" feedback="button" accessibilityRole="button" accessibilityLabel="보내기" hitSlop={6}
              onPress={() => { if (composer.empty) input.current?.focus(); else composer.submit(); }}
              style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: primaryGradient.colors[0] }}>
              <LeagueIcon name="send" size={18} strokeWidth={2.4} color="#ffffff" />
            </ActionPressable>
          </View>
        )}
        {composer.notice ? <Text testID="league-chat-notice" accessibilityLiveRegion="polite" style={NOTICE}>{composer.notice}</Text> : null}
        {failed ? (
          <ActionPressable testID="league-chat-failed" accessibilityRole="button" onPress={onOpen} style={{ minHeight: 44, borderRadius: 12, justifyContent: 'center' }}>
            <Text style={NOTICE}>메시지 {failed}개를 보내지 못했어요. 채팅방에서 다시 보낼 수 있어요.</Text>
          </ActionPressable>
        ) : null}
      </View>
      {composer.rulesSheet}
    </View>
  );
}

const NOTICE = { fontSize: 13, lineHeight: 19, color: semantic.warning } as const;

function LastMessage({ message, unread }: { message: ChatMessage; unread: boolean }) {
  const weight = unread ? '700' : '400';
  return (
    <View testID={`league-chat-last-${message.messageId}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <ProfileAvatar size={28} profileImageUrl={message.sender?.profileImageUrl} />
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 14, lineHeight: 28, fontWeight: weight }}>
        <Text style={{ fontWeight: '700' }}>{message.sender?.isMe ? '나' : message.sender?.nickname}</Text>{'\u00a0 '}{messageSummary(message).replace(/\s+/g, ' ')}
      </Text>
      <Text style={{ fontSize: 11, lineHeight: 16, color: semantic.secondary }}>{clockText(message.sentAt)}</Text>
    </View>
  );
}
