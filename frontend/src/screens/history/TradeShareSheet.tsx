import React, { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ScrollView, Text, View } from '../../theme/native';
import { primaryGradient, semantic } from '../../theme/tokens';
import { useRootNavigation } from '../../app/navigation/navigationHooks';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import { SheetPortal } from '../../components/common/ScreenSheetHost';
import SegmentedControl from '../../components/common/SegmentedControl';
import ActionPressable from '../../components/common/ActionPressable';
import CTAButton from '../../components/common/CTAButton';
import ErrorNotice from '../../components/states/ErrorNotice';
import { ShareCardAction, ShareCardPreview, ShareCardStatus, useShareCard } from '../../components/share/ShareCardSheet';
import TradeShareCard from '../../components/share/TradeShareCard';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { useLeagueList, useLeagueViewer } from '../../features/friendLeague/useFriendLeague';
import { getMe } from '../../features/me/api';
import type { CompletedTrade } from '../../features/tradingAccount/api';
import {
  canShareReturnRate,
  describeShareCard,
  getTradeShareCard,
  resolveShareMetric,
  type ShareMetric,
} from '../../features/share/tradeShareDisplay';
import LeagueIcon from '../friendLeague/LeagueIcon';
import { SheetHeader } from '../friendLeague/LeagueSheet';
import LeagueTradeSheet from '../friendLeague/LeagueTradeSheet';

/**
 * 수익 공유: the card of one trade, its 수익금액/수익률 choice, and where it goes.
 * 친구 리그 채팅방에 공유 (shown to members of a league) sends the trade itself:
 * 18 takes this sheet's place, and the room that got it opens. 공유하기 and
 * 이미지 저장 work on the picture alone (ShareCardSheet).
 */
export default function TradeShareSheet({ accountId, trade, onClose, onSent = onClose }: {
  accountId: string;
  /** Open while set. */
  trade: CompletedTrade | null;
  onClose: () => void;
  /** Sent to a league chat: the owner closes everything it still shows; that room opens. */
  onSent?: () => void;
}) {
  const navigation = useRootNavigation();
  const [busy, setBusy] = useState(false);
  const key = trade && `${accountId}:${trade.key}`;
  const [choice, setChoice] = useState<{ key: string; metric: ShareMetric } | null>(null);
  const [choosing, setChoosing] = useState<string | null>(null);
  const { userId } = useLeagueViewer(!!trade);
  const leagues = useLeagueList(trade ? userId : null).data?.leagues ?? [];
  // 18 keeps its trade through its closing motion.
  const last = useRef(trade);
  if (trade) last.current = trade;
  const toChat = key !== null && choosing === key;
  return (
    <>
      <SheetPortal>
        <InlineBottomSheet testID="trade-share-sheet" visible={!!trade && !toChat} dismissible={!busy} onClose={onClose}>
          <SheetHeader testID="trade-share-sheet" title="수익 공유" dismissible={!busy} onClose={onClose} />
          <ScrollView testID="trade-share-scroll" style={styles.scroll} contentContainerStyle={styles.content}>
            {trade && key ? (
              <ShareBody key={key} trade={trade} requested={choice?.key === key ? choice.metric : 'amount'} onRequest={(metric) => setChoice({ key, metric })}
                onChat={leagues.length ? () => setChoosing(key) : undefined} onBusyChange={setBusy} />
            ) : null}
          </ScrollView>
        </InlineBottomSheet>
      </SheetPortal>
      {last.current ? (
        <LeagueTradeSheet key={`${accountId}:${last.current.key}`} visible={toChat} trade={last.current}
          rooms={leagues.filter((league) => league.tradingAccountId === accountId)} onClose={() => setChoosing(null)}
          onSent={(leagueId) => {
            setChoosing(null);
            onSent();
            navigation.navigate('FriendLeague', { screen: 'LeagueChat', params: { leagueId }, pop: true });
          }} />
      ) : null}
    </>
  );
}

function ShareBody({ trade, requested, onRequest, onChat, onBusyChange }: {
  trade: CompletedTrade; requested: ShareMetric; onRequest: (metric: ShareMetric) => void;
  /** Absent: in no league (or not known yet). */
  onChat?: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const me = useQuery({ queryKey: QUERY_KEYS.me, queryFn: getMe, staleTime: 60_000 });
  const metric = resolveShareMetric(trade, requested);
  const card = useMemo(() => getTradeShareCard(trade, metric), [trade, metric]);
  const profile = me.data ?? null;
  // Exactly what is on screen: a changed figure, nickname or photo is a new image.
  const contentKey = JSON.stringify([trade.key, metric, profile?.id, profile?.nickname, profile?.profileImageUrl]);
  const shared = useShareCard({ contentKey, complete: !!profile, onBusyChange });
  const { running } = shared;
  const rateAvailable = canShareReturnRate(trade);

  if (me.isPending)
    return <Text testID="trade-share-profile-loading" style={styles.helper}>프로필을 불러오고 있어요.</Text>;
  if (!profile)
    return (
      <View style={styles.body}>
        <ErrorNotice testID="trade-share-profile-error" error={me.error} message="프로필을 불러오지 못해 카드를 만들 수 없어요." style={styles.error} />
        <ActionPressable testID="trade-share-profile-retry" accessibilityRole="button" style={styles.retry} onPress={() => void me.refetch()}>
          <Text style={styles.retryText}>다시 시도</Text>
        </ActionPressable>
      </View>
    );

  return (
    <View style={styles.body} testID="trade-share-body">
      <ShareCardPreview card={shared} testID="trade-share-preview" label={describeShareCard(card, profile.nickname)}>
        {(props) => <TradeShareCard key={profile.id} {...props} card={card} nickname={profile.nickname} profileImageUrl={profile.profileImageUrl} />}
      </ShareCardPreview>
      <SegmentedControl testID="trade-share-metric" accessibilityLabel="공유할 값" value={metric}
        onChange={(next) => { if (!running) { onRequest(next); shared.clearStatus(); } }}
        options={[
          { key: 'amount', label: '수익금액', testID: 'trade-share-metric-amount', disabled: !!running },
          { key: 'rate', label: '수익률', testID: 'trade-share-metric-rate', disabled: !!running || !rateAvailable },
        ]} />
      {rateAvailable ? null : (
        <Text testID="trade-share-rate-unavailable" style={styles.helper}>
          이 거래는 수익률을 계산할 기준 금액이 없어 수익금액만 공유할 수 있어요.
        </Text>
      )}
      <View style={styles.actions}>
        {onChat ? (
          <CTAButton testID="trade-share-chat" label="친구 리그 채팅방에 공유" leadingIcon={<LeagueIcon name="chat" size={20} color={primaryGradient.foreground} />}
            state={!rateAvailable || running ? 'disabled' : 'enabled'} style={styles.chat} onPress={onChat} />
        ) : null}
        {onChat && !rateAvailable ? (
          <Text testID="trade-share-chat-unavailable" style={styles.helper}>수익률이 없는 거래는 채팅방에 공유할 수 없어요.</Text>
        ) : null}
        <ShareCardAction card={shared} action="share" testID="trade-share-open" />
        <ShareCardAction card={shared} action="save" testID="trade-share-save" />
      </View>
      <ShareCardStatus card={shared} testID="trade-share" />
      <Text testID="trade-share-footnote" style={styles.footnote}>
        {onChat ? '채팅방에는 거래 기록이 전송돼요. 공유하기와 이미지 저장은 이 기기에서만 이미지를 만들어요.'
          : '이미지는 이 기기에서만 만들어지고, 게시와 전송은 선택한 앱에서 직접 완료해요.'}
      </Text>
    </View>
  );
}

// Plain objects: harnesses load sheets with minimal native mocks. Labels wrap
// at large font sizes instead of clipping.
const styles = {
  scroll: { flexGrow: 0 },
  content: { paddingTop: 4, paddingBottom: 8 },
  body: { gap: 14, minWidth: 0 },
  actions: { gap: 8 },
  chat: { borderRadius: 12, minHeight: 50 },
  helper: { fontSize: 13, lineHeight: 20, color: semantic.secondary },
  error: { fontSize: 13, lineHeight: 20, color: semantic.error },
  footnote: { fontSize: 12, lineHeight: 18, color: semantic.secondary },
  retry: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 10, backgroundColor: semantic.raised },
  retryText: { fontSize: 14, lineHeight: 21, fontWeight: '700', color: semantic.text },
} as const;
