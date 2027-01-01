import React, { useEffect, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { friendLeagueTab } from '../../app/navigation/friendLeagueEntry';
import type { FriendLeagueStackParamList, RootNavigationProp } from '../../app/navigation/types';
import ErrorNotice from '../../components/states/ErrorNotice';
import ErrorState from '../../components/states/ErrorState';
import WhaleLoader from '../../components/states/WhaleLoader';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import { createLeague, type LeagueDraft } from '../../features/friendLeague/api';
import { dayText, firstRoundEnd, initialAccount, isLeagueName, LEAGUE_NAME_MAX, leagueNameLength } from '../../features/friendLeague/rules';
import { useLeagueAccounts, useLeagueViewer, useRefreshLeagues } from '../../features/friendLeague/useFriendLeague';
import { createIdempotencyKey } from '../../utils/idempotency';
import LeagueAccountPicker from './LeagueAccountPicker';
import LeagueFrame from './LeagueFrame';
import { Footer, LeagueButton, PAGE, SectionTitle } from './LeagueParts';

const NOTE = { fontSize: 13, lineHeight: 20, color: semantic.secondary } as const;
const WARNING = { fontSize: 13, lineHeight: 20, color: semantic.warning } as const;

/** 04 리그 만들기: a name and the account to compete with; it starts now, ends on the fourteenth day, and 친구 초대 opens over it. */
export default function LeagueCreateScreen({ navigation }: NativeStackScreenProps<FriendLeagueStackParamList, 'LeagueCreate'>) {
  const { selectedAccountId, selectedAccount } = useTradingAccount();
  const { userId, failed, error, retry } = useLeagueViewer();
  const accounts = useLeagueAccounts(userId);
  const refresh = useRefreshLeagues(userId);
  const [name, setName] = useState('');
  const [account, setAccount] = useState<string | null>(null);
  const { data } = accounts;
  useEffect(() => { if (data) setAccount((chosen) => chosen ?? initialAccount(data, selectedAccountId)); }, [data, selectedAccountId]);

  const typed = name.trim().replace(/\s+/g, ' ');
  // One request id per draft: sending the same one again returns the league already made.
  const draft = useMemo<LeagueDraft | null>(
    () => (account && isLeagueName(typed) ? { name: typed, tradingAccountId: account, clientRequestId: createIdempotencyKey('friend_league') } : null),
    [account, typed],
  );
  const create = useMutation({
    mutationFn: createLeague,
    retry: false,
    onSuccess: ({ leagueId }) => {
      refresh(leagueId);
      navigation.getParent<RootNavigationProp>()?.popTo('MainTabs', friendLeagueTab(selectedAccount?.mode === 'season', { leagueId, invite: true }));
    },
  });
  const { reset } = create;
  const edit = <T,>(set: (value: T) => void) => (value: T) => { reset(); set(value); };
  const tooLong = leagueNameLength(name) > LEAGUE_NAME_MAX;

  if (failed || (accounts.isError && !data)) {
    return (
      <LeagueFrame testID="league-create" title="리그 만들기">
        <ErrorState title="계좌를 불러오지 못했어요." error={error ?? accounts.error} onRetry={() => { retry(); void accounts.refetch(); }} />
      </LeagueFrame>
    );
  }
  return (
    <LeagueFrame testID="league-create" title="리그 만들기">
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: PAGE, paddingBottom: 12 }}>
          <SectionTitle>리그 이름</SectionTitle>
          <TextInput testID="league-create-name" accessibilityLabel="리그 이름" value={name} onChangeText={edit(setName)} editable={!create.isPending}
            placeholder="친구들이 알아볼 이름" returnKeyType="done"
            style={{ minHeight: 54, borderWidth: 1, borderColor: tooLong ? semantic.warning : semantic.border, borderRadius: 12, paddingHorizontal: 16,
              backgroundColor: semantic.surface, fontSize: 16, fontWeight: '500' }} />
          {tooLong ? <Text accessibilityLiveRegion="polite" style={[WARNING, { marginTop: 6 }]}>이름은 {LEAGUE_NAME_MAX}자까지 쓸 수 있어요.</Text> : null}

          <SectionTitle>겨룰 계좌</SectionTitle>
          {data ? <LeagueAccountPicker data={data} value={account} disabled={create.isPending} onChange={edit(setAccount)} />
            : <WhaleLoader size={28} accessibilityLabel="계좌를 불러오는 중" />}
          <Text style={[NOTE, { marginTop: 10 }]}>이번 리그가 끝날 때까지 바꿀 수 없어요.</Text>

          <SectionTitle>기간</SectionTitle>
          <Text testID="league-create-period" style={{ fontSize: 16, lineHeight: 24, fontWeight: '500' }}>오늘부터 {dayText(firstRoundEnd(Date.now()))}까지, 2주</Text>
          <Text style={[NOTE, { marginTop: 4 }]}>끝나면 같은 멤버로 다음 리그가 바로 시작돼요.</Text>
        </ScrollView>
        <Footer>
          {create.isError ? <ErrorNotice testID="league-create-error" error={create.error} style={WARNING} /> : null}
          <LeagueButton testID="league-create-submit" label="만들고 친구 초대하기" state={create.isPending ? 'loading' : draft ? 'enabled' : 'disabled'}
            onPress={() => { if (draft && !create.isPending) create.mutate(draft); }} />
        </Footer>
      </KeyboardAvoidingView>
    </LeagueFrame>
  );
}
