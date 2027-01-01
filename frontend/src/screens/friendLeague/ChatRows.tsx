import React, { useState } from 'react';
import { Image, Pressable, Text, View } from '../../theme/native';
import { primaryGradient, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import ActionPressable from '../../components/common/ActionPressable';
import ProfileAvatar from '../../components/common/ProfileAvatar';
import ErrorNotice from '../../components/states/ErrorNotice';
import {
  clockText, messageSpoken, messageSummary, photoTiles, tradeTitle, type ChatMessage, type ChatRow, type ChatTrade, type Outgoing,
} from '../../features/friendLeague/chat';
import { otherSender } from '../../features/friendLeague/report';
import { rateDirection, rateText } from '../../features/friendLeague/rules';
import { LEAGUE_COLORS } from './leagueColors';

const AVATAR = 36;
const AVATAR_GAP = 10;
const PHOTO_WIDTH = 200;
export const CHAT_SIDE = 16;
const CLOCK = { fontSize: 11, lineHeight: 16, color: semantic.secondary, flexShrink: 0 } as const;
/** The corner toward the sender is small. */
const corners = (mine: boolean) => ({ borderRadius: 16, ...(mine ? { borderTopRightRadius: 4 } : { borderTopLeftRadius: 4 }) });
/** How wide a bubble may grow: the clock stays beside it at every width and text size. */
export const bubbleWidth = (width: number) => Math.round((Math.min(width, 640) - 2 * CHAT_SIDE - AVATAR - AVATAR_GAP) * 0.72);

export type ChatRowActions = {
  /** Long press, or the screen reader's action: copy, delete, report. */
  onMenu: (message: ChatMessage) => void;
  onPhotos: (message: ChatMessage, index: number) => void;
  onRetry: (item: Outgoing) => void;
  onDiscard: (item: Outgoing) => void;
};

/** One line of the room, top to bottom. `width`: the window's. */
export const ChatRowView = React.memo(function ChatRowView({ row, width, actions }: { row: ChatRow; width: number; actions: ChatRowActions }) {
  if (row.kind === 'day') {
    return <Text accessibilityRole="header" style={{ marginTop: 20, textAlign: 'center', fontSize: 12, lineHeight: 18, color: semantic.secondary }}>{row.label}</Text>;
  }
  if (row.kind === 'system') return <SystemLine text={row.text} />;
  if (row.kind === 'outgoing') return <OutgoingRow item={row.item} first={row.first} width={width} actions={actions} />;
  return row.message.sender?.isMe
    ? <MyMessage row={row} width={width} actions={actions} /> : <OtherMessage row={row} width={width} actions={actions} />;
});

/** 민수가 mic를 제치고 1위가 됐어요, between two rules. */
function SystemLine({ text }: { text: string }) {
  const { mode } = useAppearance();
  const rule = { flex: 1, minWidth: 8, height: 1, backgroundColor: LEAGUE_COLORS[mode].outline } as const;
  return (
    <View style={{ marginTop: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={rule} />
      <Text style={{ flexShrink: 1, textAlign: 'center', fontSize: 13, lineHeight: 20, fontWeight: '700', color: semantic.secondary }}>{text}</Text>
      <View style={rule} />
    </View>
  );
}

type MessageRowProps = { row: Extract<ChatRow, { kind: 'message' }>; width: number; actions: ChatRowActions };

function MyMessage({ row, width, actions }: MessageRowProps) {
  return (
    <View style={{ marginTop: row.first ? 16 : 6, flexDirection: 'row', justifyContent: 'flex-end' }}>
      <Content message={row.message} clock={row.clock} mine width={width} actions={actions} />
    </View>
  );
}

function OtherMessage({ row, width, actions }: MessageRowProps) {
  const { message } = row;
  return (
    <View style={{ marginTop: row.first ? 16 : 5, flexDirection: 'row', gap: AVATAR_GAP }}>
      {row.first ? <ProfileAvatar size={AVATAR} profileImageUrl={message.sender?.profileImageUrl} /> : <View style={{ width: AVATAR }} />}
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        {row.first && message.sender ? (
          <Text numberOfLines={1} style={{ fontSize: 13, lineHeight: 18, fontWeight: '700' }}>{message.sender.nickname}</Text>
        ) : null}
        <View style={{ flexDirection: 'row' }}>
          <Content message={message} clock={row.clock} mine={false} width={width} actions={actions} />
        </View>
      </View>
    </View>
  );
}

/** The time, right beside the bubble, card or photo it is given. */
function Beside({ clock, mine, children }: { clock: string | null; mine: boolean; children: React.ReactNode }) {
  const time = clock ? <Text style={CLOCK}>{clock}</Text> : null;
  return (
    <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}>
      {mine ? time : null}
      <View style={{ flexShrink: 1, alignItems: mine ? 'flex-end' : 'flex-start' }}>{children}</View>
      {mine ? null : time}
    </View>
  );
}

type ContentProps = { message: ChatMessage; clock: string | null; mine: boolean; width: number; actions: ChatRowActions };

function Content({ message, clock, mine, width, actions }: ContentProps) {
  const { mode } = useAppearance();
  const open = message.state === 'shown';
  const max = bubbleWidth(width);
  // Nothing can be done with a photo or a trade whose sender's account is gone.
  const menu = open && (message.body || message.sender?.isMe || otherSender(message)) ? () => actions.onMenu(message) : undefined;
  const label = `${messageSpoken(message)}${menu ? ', 길게 눌러 메뉴 열기' : ''}`;
  if (!open) {
    return (
      <Beside clock={clock} mine={mine}>
        <View testID={`chat-message-${message.messageId}`} accessible accessibilityLabel={label}
          style={{ ...corners(mine), maxWidth: max, borderWidth: 1, borderColor: LEAGUE_COLORS[mode].outline, paddingHorizontal: 13, paddingVertical: 8 }}>
          <Text style={{ fontSize: 14, lineHeight: 22, color: semantic.secondary }}>{messageSummary(message)}</Text>
        </View>
      </Beside>
    );
  }
  // Words below a card or photos are the last piece, and the time stands beside the last one.
  const pieces = React.Children.toArray([
    message.photos.length ? (
      <PhotoBlock key="photos" photos={message.photos.map(({ url, ...size }) => ({ uri: url, ...size }))} mine={mine} width={Math.min(PHOTO_WIDTH, max)}
        onPress={(index) => actions.onPhotos(message, index)} onLongPress={menu} />
    ) : message.kind === 'photo' ? <Bubble key="photos" mine={mine} max={max} text="사진을 불러올 수 없어요." /> : null,
    message.trade ? <TradeCard key="trade" trade={message.trade} mine={mine} /> : null,
    message.body ? <Bubble key="body" mine={mine} max={max} text={message.body} /> : null,
  ]);
  const last = pieces.pop();
  return (
    <Pressable testID={`chat-message-${message.messageId}`} accessible={!message.photos.length} accessibilityLabel={label}
      accessibilityActions={menu && [{ name: 'longpress', label: '메뉴 열기' }]} onAccessibilityAction={menu}
      delayLongPress={350} onLongPress={menu} style={{ flexShrink: 1, alignItems: mine ? 'flex-end' : 'flex-start', gap: 5 }}>
      {pieces}
      <Beside clock={clock} mine={mine}>{last}</Beside>
    </Pressable>
  );
}

function Bubble({ text, mine, max, faded = false }: { text: string; mine: boolean; max: number; faded?: boolean }) {
  const { mode } = useAppearance();
  return (
    <View style={{ ...corners(mine), maxWidth: max, paddingHorizontal: 13, paddingVertical: 9, opacity: faded ? 0.6 : 1,
      backgroundColor: mine ? primaryGradient.colors[0] : LEAGUE_COLORS[mode].bubble }}>
      <Text style={{ fontSize: 15, lineHeight: 22, color: mine ? '#ffffff' : semantic.text }}>{text}</Text>
    </View>
  );
}

/** What was traded and its return: never an amount, a price or a quantity. */
export function TradeCard({ trade, mine }: { trade: ChatTrade; mine: boolean }) {
  const { mode, financialColors, colors } = useAppearance();
  const direction = rateDirection(trade.returnRate);
  return (
    <View style={{ ...corners(mine), minWidth: 210, maxWidth: 260, borderWidth: 1, borderColor: LEAGUE_COLORS[mode].ahead, paddingHorizontal: 14, paddingVertical: 12 }}>
      <Text style={{ fontSize: 12, lineHeight: 18, color: semantic.secondary }}>{mine ? '내 매매 공유' : '매매 공유'}</Text>
      <View style={{ marginTop: 2, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: 10 }}>
        <Text style={{ flexShrink: 1, fontSize: 15, lineHeight: 24, fontWeight: '700' }}>{tradeTitle(trade)}</Text>
        <Text style={{ fontSize: 18, lineHeight: 26, fontWeight: '800', fontVariant: ['tabular-nums'],
          color: direction === 'rise' ? financialColors.rise : direction === 'fall' ? financialColors.fall : colors.text }}>{rateText(trade.returnRate)}</Text>
      </View>
    </View>
  );
}

function PhotoBlock({ photos, mine, width, faded = false, onPress, onLongPress }: {
  photos: readonly { uri: string; width: number; height: number }[]; mine: boolean; width: number; faded?: boolean;
  onPress?: (index: number) => void; onLongPress?: () => void;
}) {
  const tiles = photoTiles(photos, width);
  return (
    <View style={{ ...corners(mine), width, flexDirection: 'row', flexWrap: 'wrap', gap: 3, overflow: 'hidden', opacity: faded ? 0.6 : 1 }}>
      {photos.map((photo, index) => (
        <ChatPhotoTile key={`${photo.uri}-${index}`} uri={photo.uri} {...tiles[index]} label={photos.length > 1 ? `사진 ${index + 1}/${photos.length}` : '사진'}
          onPress={onPress && (() => onPress(index))} onLongPress={onLongPress} />
      ))}
    </View>
  );
}

/** One photo, cropped to its tile; what cannot be loaded says so. */
export function ChatPhotoTile({ uri, width, height, label, testID, onPress, onLongPress }: {
  uri: string; width: number; height: number; label: string; testID?: string; onPress?: () => void; onLongPress?: () => void;
}) {
  const { mode } = useAppearance();
  const [failed, setFailed] = useState(false);
  return (
    <ActionPressable testID={testID} accessibilityRole="imagebutton" accessibilityLabel={failed ? `${label}, 불러오지 못했어요` : `${label} 크게 보기`} disabled={!onPress}
      delayLongPress={350} onPress={onPress} onLongPress={onLongPress}
      style={{ width, height, alignItems: 'center', justifyContent: 'center', backgroundColor: LEAGUE_COLORS[mode].bubble }}>
      {failed ? <Text style={{ paddingHorizontal: 6, textAlign: 'center', fontSize: 12, lineHeight: 17, color: semantic.secondary }}>사진을 불러오지 못했어요</Text>
        : <Image source={{ uri }} resizeMode="cover" onError={() => setFailed(true)} style={{ width, height }} />}
    </ActionPressable>
  );
}

/** My message before the room has it: on its way, or failed with both ways out. */
function OutgoingRow({ item, first, width, actions }: { item: Outgoing; first: boolean; width: number; actions: ChatRowActions }) {
  const failed = item.state === 'failed';
  const max = bubbleWidth(width);
  return (
    <View testID={`chat-outgoing-${item.state}`} style={{ marginTop: first ? 16 : 6, alignItems: 'flex-end', gap: 2 }}>
      <View accessible accessibilityLabel={`나, ${messageSummary({ ...item, kind: 'text', photos: item.photos.map(({ uri, ...size }) => ({ url: uri, ...size })), trade: null, state: 'shown' })}, ${failed ? '보내지 못했어요' : '보내는 중'}`}
        style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'flex-end', gap: 6 }}>
        <Text style={CLOCK}>{failed ? clockText(item.at) : '보내는 중'}</Text>
        {item.photos.length ? <PhotoBlock photos={item.photos} mine width={Math.min(PHOTO_WIDTH, max)} faded /> : <Bubble mine max={max} text={item.body ?? ''} faded />}
      </View>
      {failed ? (
        <>
          <ErrorNotice error={item.error} style={{ marginTop: 4, textAlign: 'right', fontSize: 13, lineHeight: 19, color: semantic.warning }} />
          <View style={{ flexDirection: 'row' }}>
            <SmallAction testID="chat-outgoing-discard" label="삭제" onPress={() => actions.onDiscard(item)} />
            <SmallAction testID="chat-outgoing-retry" label="다시 보내기" strong onPress={() => actions.onRetry(item)} />
          </View>
        </>
      ) : null}
    </View>
  );
}

function SmallAction({ label, strong = false, onPress, testID }: { label: string; strong?: boolean; onPress: () => void; testID: string }) {
  return (
    <ActionPressable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={{ minHeight: 44, minWidth: 44, borderRadius: 12, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '700', color: strong ? semantic.secondaryActionForeground : semantic.secondary }}>{label}</Text>
    </ActionPressable>
  );
}
