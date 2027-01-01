import React, { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Text, TextInput, View } from '../../theme/native';
import { brandAccent, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import ActionPressable from '../../components/common/ActionPressable';
import ErrorNotice from '../../components/states/ErrorNotice';
import { sendChatTrade } from '../../features/friendLeague/api';
import { CHAT_BODY_MAX, tradeTitle } from '../../features/friendLeague/chat';
import type { LeagueListItem } from '../../features/friendLeague/dto';
import { leagueMemberLine, rateDirection, rateText } from '../../features/friendLeague/rules';
import { chatTradeOf, sharedTradeKey } from '../../features/friendLeague/sharedTrade';
import type { CompletedTrade } from '../../features/tradingAccount/api';
import { createIdempotencyKey } from '../../utils/idempotency';
import { LEAGUE_COLORS } from './leagueColors';
import { CheckMark, LeagueButton } from './LeagueParts';
import LeagueSheet from './LeagueSheet';

const newRequestId = () => createIdempotencyKey('league_trade');

/**
 * 18 채팅방 선택: which room of the leagues this trade's account competes in
 * gets it, with a word of my own. What the room reads about the trade is the
 * server's: this sheet sends only which trade it is.
 */
export default function LeagueTradeSheet({ visible, trade, rooms, onClose, onSent }: {
  visible: boolean;
  trade: CompletedTrade;
  rooms: readonly LeagueListItem[];
  onClose: () => void;
  onSent: (leagueId: string) => void;
}) {
  const { mode } = useAppearance();
  const [chosen, setChosen] = useState<string | null>(null);
  const [words, setWords] = useState('');
  const room = rooms.length === 1 ? rooms[0].leagueId : rooms.find((league) => league.leagueId === chosen)?.leagueId ?? null;
  // Sent again unchanged (an answer that was lost), it is the same message; a changed draft or the next one is another.
  const [clientRequestId, setRequestId] = useState(newRequestId);
  const lock = useRef(false);
  const send = useMutation({
    mutationFn: (leagueId: string) => sendChatTrade(leagueId, { clientRequestId, tradeKey: sharedTradeKey(trade), body: words.trim() || undefined }),
    onSuccess: (_, leagueId) => { setRequestId(newRequestId()); setWords(''); setChosen(null); onSent(leagueId); },
    onSettled: () => { lock.current = false; },
  });
  const { reset } = send;
  const change = (apply: () => void) => { reset(); setRequestId(newRequestId()); apply(); };
  const submit = () => {
    if (!room || lock.current) return;
    lock.current = true;
    send.mutate(room);
  };
  const shown = chatTradeOf(trade);
  return (
    <LeagueSheet testID="league-trade" title="진행 중인 채팅방" visible={visible} dismissible={!send.isPending} onClose={() => { reset(); onClose(); }}
      footer={rooms.length ? (
        <View style={{ paddingHorizontal: 4, gap: 12 }}>
          <TextInput testID="league-trade-words" accessibilityLabel="함께 보낼 말, 선택" placeholder="함께 보낼 말 (선택)" value={words} maxLength={CHAT_BODY_MAX}
            onChangeText={(value) => change(() => setWords(value))} editable={!send.isPending} returnKeyType="done"
            style={{ minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: LEAGUE_COLORS[mode].ahead, backgroundColor: semantic.surface, paddingHorizontal: 16, fontSize: 15, color: semantic.text }} />
          {send.isError ? <ErrorNotice testID="league-trade-error" error={send.error} style={{ fontSize: 13, lineHeight: 19, color: semantic.warning }} /> : null}
          <LeagueButton testID="league-trade-send" label="보내기" state={send.isPending ? 'loading' : room && shown ? 'enabled' : 'disabled'} onPress={submit} />
        </View>
      ) : null}>
      {rooms.length ? (
        <>
          <View accessibilityRole="radiogroup" accessibilityLabel="채팅방" style={{ gap: 4, paddingTop: 4, paddingBottom: 16 }}>
            {rooms.map((league) => (
              <RoomRow key={league.leagueId} league={league} selected={league.leagueId === room} disabled={send.isPending}
                onPress={() => change(() => setChosen(league.leagueId))} />
            ))}
          </View>
          {shown ? <TradeBox title={tradeTitle(shown)} rate={shown.returnRate} /> : null}
        </>
      ) : (
        <Text testID="league-trade-none" style={{ paddingTop: 8, paddingBottom: 16, fontSize: 15, lineHeight: 23, color: semantic.secondary }}>이 계좌로 참가 중인 리그가 없어요.</Text>
      )}
    </LeagueSheet>
  );
}

function RoomRow({ league, selected, disabled, onPress }: { league: LeagueListItem; selected: boolean; disabled: boolean; onPress: () => void }) {
  const { mode } = useAppearance();
  const line = leagueMemberLine(league);
  return (
    <ActionPressable testID={`league-trade-room-${league.leagueId}`} feedback="selection" accessibilityRole="radio" accessibilityLabel={`${league.name}, ${line}`}
      accessibilityState={{ checked: selected, disabled }} aria-checked={selected} disabled={disabled} onPress={onPress}
      style={{ minHeight: 72, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12,
        backgroundColor: selected ? brandAccent[mode].wash : undefined }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: '700' }}>{league.name}</Text>
        <Text style={{ fontSize: 13, lineHeight: 19, color: semantic.secondary }}>{line}</Text>
      </View>
      <CheckMark on={selected} />
    </ActionPressable>
  );
}

function TradeBox({ title, rate }: { title: string; rate: string }) {
  const { mode, colors, financialColors } = useAppearance();
  const direction = rateDirection(rate);
  return (
    <View testID="league-trade-preview" accessible accessibilityLabel={`보낼 매매, ${title}, ${rateText(rate)}`}
      style={{ marginBottom: 6, borderWidth: 1, borderColor: LEAGUE_COLORS[mode].ahead, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12,
        flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', alignContent: 'center', columnGap: 12 }}>
      <View style={{ flex: 1, minWidth: 140 }}>
        <Text style={{ fontSize: 12, lineHeight: 18, color: semantic.secondary }}>보낼 매매</Text>
        <Text style={{ fontSize: 15, lineHeight: 24, fontWeight: '700' }}>{title}</Text>
      </View>
      <Text style={{ marginLeft: 'auto', fontSize: 20, lineHeight: 28, fontWeight: '800', fontVariant: ['tabular-nums'],
        color: direction === 'rise' ? financialColors.rise : direction === 'fall' ? financialColors.fall : colors.text }}>{rateText(rate)}</Text>
    </View>
  );
}
