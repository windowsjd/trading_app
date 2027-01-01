import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Platform, ScrollView, Switch, Text, View } from '../../theme/native';
import { useSafeAreaInsets } from '../../theme/safeArea';
import { primaryGradient, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import { friendLeagueTab } from '../../app/navigation/friendLeagueEntry';
import type { FriendLeagueStackParamList, RootNavigationProp } from '../../app/navigation/types';
import ActionPressable from '../../components/common/ActionPressable';
import ErrorNotice from '../../components/states/ErrorNotice';
import ErrorState from '../../components/states/ErrorState';
import WhaleLoader from '../../components/states/WhaleLoader';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { changeLeagueAccount, getLeagueMembers, leaveLeague, setLeagueNotifications } from '../../features/friendLeague/api';
import type { LeagueMember, LeagueOverviewDto } from '../../features/friendLeague/dto';
import { ACCOUNT_TITLE, dayText } from '../../features/friendLeague/rules';
import { LEAGUE_STALE_MS, useLeagueAccounts, useLeagueOverview, useLeagueViewer, useRefreshLeagues } from '../../features/friendLeague/useFriendLeague';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import { LeagueConfirm } from './LeagueActions';
import LeagueAccountPicker from './LeagueAccountPicker';
import LeagueFrame from './LeagueFrame';
import LeagueIcon, { type LeagueIconName } from './LeagueIcon';
import { LeagueButton, PAGE, PersonRow, SectionTitle } from './LeagueParts';
import LeagueSheet from './LeagueSheet';
import { LEAGUE_COLORS } from './leagueColors';

const WARNING = { fontSize: 13, lineHeight: 19, color: semantic.warning } as const;

/** 08 채팅방 설정: this league's notifications, its members, what was shared, and the way out. */
export default function LeagueChatMenuScreen({ navigation, route }: NativeStackScreenProps<FriendLeagueStackParamList, 'LeagueChatMenu'>) {
  const { leagueId } = route.params;
  const { userId, failed, error, retry } = useLeagueViewer();
  const overview = useLeagueOverview(userId, leagueId, false);
  const refresh = useRefreshLeagues(userId);
  const client = useQueryClient();
  const { selectedAccount } = useTradingAccount();
  const { bottom } = useSafeAreaInsets();
  const { mode, colors } = useAppearance();
  const [leaving, setLeaving] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const { data } = overview;

  // Shown at once, taken back when the server refuses.
  const key = QUERY_KEYS.friendLeague.overview(userId ?? '', leagueId);
  const setSwitches = (card: Partial<LeagueOverviewDto['chat']>) => {
    const updatedAt = client.getQueryState(key)?.dataUpdatedAt;
    client.setQueryData<LeagueOverviewDto>(key, (now) => now && { ...now, chat: { ...now.chat, ...card } }, { updatedAt });
  };
  const notify = useMutation({
    mutationFn: (choice: { messages?: boolean; rank?: boolean }) => setLeagueNotifications(leagueId, choice),
    retry: false,
    onMutate: ({ messages, rank }) => setSwitches({ ...(messages === undefined ? {} : { notifyMessages: messages }), ...(rank === undefined ? {} : { notifyRank: rank }) }),
    onError: (_, { messages, rank }) => setSwitches({ ...(messages === undefined ? {} : { notifyMessages: !messages }), ...(rank === undefined ? {} : { notifyRank: !rank }) }),
  });
  const leave = useMutation({
    mutationFn: () => leaveLeague(leagueId),
    retry: false,
    onSuccess: () => {
      navigation.getParent<RootNavigationProp>()?.popTo('MainTabs', friendLeagueTab(selectedAccount?.mode === 'season'));
      client.removeQueries({ queryKey: QUERY_KEYS.friendLeague.chat(userId ?? '', leagueId) });
      client.removeQueries({ queryKey: QUERY_KEYS.friendLeague.league(userId ?? '', leagueId) });
      refresh();
    },
  });

  if (failed || (overview.isError && !data)) {
    return (
      <LeagueFrame testID="league-menu" title="채팅방 설정">
        <ErrorState title="채팅방 설정을 불러오지 못했어요." error={error ?? overview.error} onRetry={() => { retry(); void overview.refetch(); }} />
      </LeagueFrame>
    );
  }
  if (!data) {
    return (
      <LeagueFrame testID="league-menu" title="채팅방 설정">
        <View style={{ flex: 1, justifyContent: 'center' }}><WhaleLoader size={32} accessibilityLabel="채팅방 설정을 불러오는 중" /></View>
      </LeagueFrame>
    );
  }
  const { league, round, chat, me } = data;
  const row = (id: string, icon: LeagueIconName, label: string, onPress: () => void, note?: string) => (
    <ActionPressable testID={`league-menu-${id}`} accessibilityRole="button" accessibilityLabel={note ? `${label}, ${note}` : label} onPress={onPress}
      style={{ minHeight: 54, marginHorizontal: -PAGE, paddingHorizontal: PAGE, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      <LeagueIcon name={icon} size={22} color={colors.text} />
      <Text style={{ flex: 1, minWidth: 0, fontSize: 16, lineHeight: 24, fontWeight: '500' }}>{label}</Text>
      {note ? <Text style={{ fontSize: 15, lineHeight: 22, color: semantic.secondary }}>{note}</Text> : null}
      <LeagueIcon name="next" size={18} strokeWidth={2.2} color={colors.muted} />
    </ActionPressable>
  );
  const toggle = (id: 'messages' | 'rank', label: string, note: string, value: boolean) => (
    <View style={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 6 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: '700' }}>{label}</Text>
        <Text style={{ fontSize: 13, lineHeight: 19, color: semantic.secondary }}>{note}</Text>
      </View>
      <Switch testID={`league-menu-notify-${id}`} accessibilityLabel={`${label}, ${note}`} value={value} onValueChange={(on) => notify.mutate({ [id]: on })}
        trackColor={{ true: primaryGradient.colors[0], false: colors.muted }} thumbColor="#ffffff" ios_backgroundColor={colors.muted}
        // RN Web colors the switched-on knob through a prop of its own.
        {...(Platform.OS === 'web' ? { activeThumbColor: '#ffffff' } : {})} />
    </View>
  );
  return (
    <LeagueFrame testID="league-menu" title="채팅방 설정">
      <ScrollView contentContainerStyle={{ paddingHorizontal: PAGE, paddingTop: 20, paddingBottom: Math.max(bottom, 12) + 20 }}>
        <Text style={{ fontSize: 22, lineHeight: 32, fontWeight: '800' }}>{league.name}</Text>
        <Text testID="league-menu-summary" style={{ marginTop: 2, fontSize: 14, lineHeight: 20, color: semantic.secondary }}>
          {league.memberCount}명 · {round ? `2주 리그, ${dayText(round.endDate)} 마감` : '쉬고 있는 리그'}
        </Text>
        <SectionTitle quiet top={22}>알림</SectionTitle>
        {toggle('messages', '새 메시지', '친구가 메시지나 사진을 보내면', chat.notifyMessages)}
        {toggle('rank', '순위 변동', '누군가 나를 제치면', chat.notifyRank)}
        {notify.isError ? <ErrorNotice testID="league-menu-notify-error" error={notify.error} style={WARNING} /> : null}
        <View style={{ height: 8, marginVertical: 8, marginHorizontal: -PAGE, backgroundColor: LEAGUE_COLORS[mode].band }} />
        {me.canChangeAccount ? row('account', 'account', '겨룰 계좌', () => setChoosing(true)) : null}
        {row('members', 'members', '멤버 보기', () => navigation.navigate('LeagueMembers', { leagueId }), `${league.memberCount}명`)}
        {row('media', 'photo', '사진과 공유한 매매', () => navigation.navigate('LeagueMedia', { leagueId }))}
        {row('report', 'flag', '신고하기', () => setReporting(true))}
        <ActionPressable testID="league-menu-leave" accessibilityRole="button" accessibilityLabel="리그 나가기" onPress={() => { leave.reset(); setLeaving(true); }}
          style={{ minHeight: 54, marginHorizontal: -PAGE, paddingHorizontal: PAGE, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <LeagueIcon name="leave" size={22} color={colors.error} />
          <Text style={{ flex: 1, fontSize: 16, lineHeight: 24, fontWeight: '500', color: semantic.error }}>리그 나가기</Text>
        </ActionPressable>
        <Text style={{ marginTop: 8, fontSize: 13, lineHeight: 20, color: semantic.secondary }}>나가면 채팅을 볼 수 없고, 이번 리그에는 지금 성적으로 남아요.</Text>
      </ScrollView>
      <LeagueConfirm testID="league-leave" visible={leaving} title="리그에서 나갈까요?" confirmLabel="나가기" busy={leave.isPending} error={leave.isError ? leave.error : undefined}
        message={leaveMessage(league)} onClose={() => setLeaving(false)} onConfirm={() => leave.mutate()} />
      <AccountSheet visible={choosing} userId={userId} leagueId={leagueId} current={me.tradingAccountId} onClose={() => setChoosing(false)}
        onChanged={() => { setChoosing(false); refresh(leagueId); }} />
      <ReportWhomSheet visible={reporting} userId={userId} leagueId={leagueId} onClose={() => setReporting(false)}
        onChoose={(member) => { setReporting(false); navigation.navigate('LeagueReport', { leagueId, target: { kind: 'member', member } }); }} />
    </LeagueFrame>
  );
}

function leaveMessage(league: LeagueOverviewDto['league']): string {
  if (league.memberCount === 1) return '마지막 멤버라서 나가면 리그가 끝나요. 지난 결과는 계속 볼 수 있어요.';
  return `채팅을 볼 수 없고, 이번 리그에는 지금 성적으로 남아요.${league.isOwner ? ' 가장 먼저 참가한 멤버가 새 방장이 돼요.' : ''}`;
}

/** 신고하기 from here is about a member; a message is reported where it is. */
function ReportWhomSheet({ visible, userId, leagueId, onClose, onChoose }: {
  visible: boolean; userId: string | null; leagueId: string; onClose: () => void; onChoose: (member: LeagueMember) => void;
}) {
  const { colors } = useAppearance();
  const members = useQuery({
    queryKey: QUERY_KEYS.friendLeague.members(userId ?? '', leagueId), queryFn: ({ signal }) => getLeagueMembers(leagueId, signal),
    enabled: visible && !!userId, staleTime: LEAGUE_STALE_MS,
  });
  const others = members.data?.members.filter((member) => !member.isMe);
  return (
    <LeagueSheet testID="league-report-whom" visible={visible} title="누구를 신고할까요?" note="메시지나 사진은 채팅방에서 길게 눌러 신고할 수 있어요." onClose={onClose}>
      {others?.map((member) => (
        <ActionPressable key={member.memberId} testID={`league-report-whom-${member.memberId}`} accessibilityRole="button" accessibilityLabel={`${member.nickname} 신고하기`}
          onPress={() => onChoose(member)} style={{ borderRadius: 12, marginHorizontal: -8, paddingHorizontal: 8 }}>
          <PersonRow name={member.nickname} profileImageUrl={member.profileImageUrl}><LeagueIcon name="next" size={18} strokeWidth={2.2} color={colors.muted} /></PersonRow>
        </ActionPressable>
      )) ?? (members.isError ? <ErrorNotice error={members.error} style={WARNING} /> : <WhaleLoader size={28} accessibilityLabel="멤버를 불러오는 중" />)}
      {others?.length === 0 ? <Text style={{ paddingVertical: 16, fontSize: 15, lineHeight: 23, color: semantic.secondary }}>아직 다른 멤버가 없어요.</Text> : null}
    </LeagueSheet>
  );
}

/** 겨룰 계좌: only until the first trade of the round. */
function AccountSheet({ visible, userId, leagueId, current, onClose, onChanged }: {
  visible: boolean; userId: string | null; leagueId: string; current: string; onClose: () => void; onChanged: () => void;
}) {
  const accounts = useLeagueAccounts(visible ? userId : null);
  const [chosen, setChosen] = useState<string | null>(null);
  const value = chosen ?? current;
  const change = useMutation({
    mutationFn: (accountId: string) => changeLeagueAccount(leagueId, accountId), retry: false, onSuccess: () => { setChosen(null); onChanged(); },
  });
  const name = accounts.data?.accounts.find((option) => option.tradingAccountId === value)?.mode;
  return (
    <LeagueSheet testID="league-account-sheet" visible={visible} title="겨룰 계좌" note="이번 리그에서 첫 거래를 하기 전까지 바꿀 수 있어요." dismissible={!change.isPending}
      onClose={() => { setChosen(null); change.reset(); onClose(); }}
      footer={(
        <View style={{ gap: 8 }}>
          {change.isError ? <ErrorNotice testID="league-account-error" error={change.error} style={WARNING} /> : null}
          <LeagueButton testID="league-account-save" label={name && value !== current ? `${ACCOUNT_TITLE[name]}로 겨루기` : '바꾸기'}
            state={change.isPending ? 'loading' : value === current ? 'disabled' : 'enabled'} onPress={() => { if (!change.isPending && value !== current) change.mutate(value); }} />
        </View>
      )}>
      {accounts.data ? <LeagueAccountPicker data={accounts.data} value={value} disabled={change.isPending} onChange={(id) => { change.reset(); setChosen(id); }} />
        : accounts.isError ? <ErrorNotice error={accounts.error} style={WARNING} /> : <WhaleLoader size={28} accessibilityLabel="계좌를 불러오는 중" />}
    </LeagueSheet>
  );
}
