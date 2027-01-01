import React, { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from '../../theme/native';
import { brandAccent, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import { friendLeagueTab } from '../../app/navigation/friendLeagueEntry';
import type { FriendLeagueStackParamList, RootNavigationProp } from '../../app/navigation/types';
import { QUERY_KEYS } from '../../constants/queryKeys';
import ErrorNotice from '../../components/states/ErrorNotice';
import ErrorState from '../../components/states/ErrorState';
import FullPageLoading from '../../components/states/FullPageLoading';
import WhaleLoader from '../../components/states/WhaleLoader';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import { declineLeagueInvite, joinLeague, previewLeagueInvite, type LeagueInvitation } from '../../features/friendLeague/api';
import { INVITE_CODE_LENGTH, initialAccount, inviteCode, inviteLine } from '../../features/friendLeague/rules';
import { useLeagueAccounts, useLeagueViewer, useRefreshLeagues } from '../../features/friendLeague/useFriendLeague';
import { ERROR_CODE } from '../../models/enums/errorCode';
import { getApiErrorCode } from '../../services/api/errorMapper';
import LeagueAccountPicker from './LeagueAccountPicker';
import LeagueFrame from './LeagueFrame';
import { Footer, LeagueButton, PAGE, SectionTitle } from './LeagueParts';

const NOTE = { fontSize: 13, lineHeight: 20, color: semantic.secondary } as const;
const WARNING = { fontSize: 13, lineHeight: 20, color: semantic.warning } as const;

/**
 * 05: a typed code, or — without the code field — the invitation a link or a
 * direct invite opened. Nothing joins by itself: the member picks an account
 * and presses 참가하기. A member of the league goes straight to it.
 */
export default function LeagueJoinScreen({ navigation, route }: NativeStackScreenProps<FriendLeagueStackParamList, 'LeagueJoin'>) {
  const { token, inviteId } = route.params ?? {};
  const typing = !token && !inviteId;
  const { mode } = useAppearance();
  const { selectedAccountId, selectedAccount } = useTradingAccount();
  const { userId, failed, error, retry } = useLeagueViewer();
  const refresh = useRefreshLeagues(userId);
  const accounts = useLeagueAccounts(userId);
  const [code, setCode] = useState('');
  const [account, setAccount] = useState<string | null>(null);

  const invitation: LeagueInvitation | null = inviteId ? { inviteId } : token ? { token } : code.length === INVITE_CODE_LENGTH ? { code } : null;
  const preview = useQuery({
    queryKey: QUERY_KEYS.friendLeague.invitation(userId ?? '', inviteId ?? token ?? code),
    queryFn: ({ signal }) => previewLeagueInvite(invitation, signal),
    enabled: !!userId && !!invitation,
    // Asked again each time (it may have ended), and never by itself: a wrong code counts.
    retry: false, staleTime: Infinity, gcTime: 0,
  });
  const found = invitation ? preview.data : undefined;
  const locked = found?.lockedTradingAccountId ?? null;
  const { data } = accounts;
  useEffect(() => { if (data) setAccount((chosen) => (locked ? initialAccount(data, null, locked) : chosen ?? initialAccount(data, selectedAccountId))); }, [data, selectedAccountId, locked]);

  const open = (leagueId?: string) =>
    navigation.getParent<RootNavigationProp>()?.popTo('MainTabs', friendLeagueTab(selectedAccount?.mode === 'season', { leagueId }));
  const join = useMutation({ mutationFn: joinLeague, retry: false, onSuccess: ({ leagueId }) => { refresh(leagueId); open(leagueId); } });
  const decline = useMutation({ mutationFn: declineLeagueInvite, retry: false, onSuccess: () => { refresh(); open(); } });
  const busy = join.isPending || decline.isPending;
  const memberOf = found?.isMember ? found.league.leagueId : null;
  useEffect(() => { if (memberOf) open(memberOf); /* eslint-disable-line react-hooks/exhaustive-deps */ }, [memberOf]);

  const title = typing ? '초대 코드 입력' : '초대 확인';
  const failure = failed ? error : !typing && preview.isError ? preview.error : accounts.isError && !data ? accounts.error : null;
  if (failure) {
    return (
      <LeagueFrame testID="league-join" title={title}>
        <ErrorState title={!typing && preview.isError ? '초대를 열지 못했어요.' : '정보를 불러오지 못했어요.'} error={failure}
          // An ended invitation stays ended; anything else may have changed (a place, a permission, the connection).
          onRetry={getApiErrorCode(failure) === ERROR_CODE.FRIEND_LEAGUE_INVITE_EXPIRED ? undefined
            : () => { if (failed) retry(); if (preview.isError) void preview.refetch(); if (accounts.isError) void accounts.refetch(); }} />
      </LeagueFrame>
    );
  }
  if (memberOf || (!typing && !found)) return <LeagueFrame testID="league-join" title={title}><FullPageLoading message="초대를 확인하고 있어요." /></LeagueFrame>;
  return (
    <LeagueFrame testID="league-join" title={title}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: PAGE, paddingBottom: 12 }}>
          {typing ? (
            <>
              <SectionTitle>친구에게 받은 코드</SectionTitle>
              <TextInput testID="league-join-code" accessibilityLabel="초대 코드 6자리" value={code} editable={!busy} autoCapitalize="characters" autoCorrect={false}
                autoComplete="off" autoFocus onChangeText={(typed) => { join.reset(); setCode(inviteCode(typed)); }}
                maxFontSizeMultiplier={1.3} style={{ minHeight: 60, borderWidth: 1, borderColor: semantic.border, borderRadius: 12, paddingHorizontal: 16,
                  backgroundColor: semantic.surface, fontSize: 26, fontWeight: '700', letterSpacing: 8, textAlign: 'center' }} />
              {preview.isError ? <View style={{ marginTop: 8 }}><ErrorNotice testID="league-join-code-error" error={preview.error} style={WARNING} /></View> : null}
              {invitation && preview.isFetching ? <View style={{ marginTop: 20 }}><WhaleLoader size={28} accessibilityLabel="초대를 확인하는 중" /></View> : null}
            </>
          ) : null}
          {found ? (
            <>
              <View testID="league-join-league" accessible accessibilityLabel={`${found.league.name}, ${inviteLine(found)}`}
                style={{ marginTop: typing ? 16 : 20, borderRadius: 16, backgroundColor: brandAccent[mode].wash, paddingVertical: 16, paddingHorizontal: 18, gap: 2 }}>
                <Text style={{ fontSize: 20, lineHeight: 30, fontWeight: '800' }}>{found.league.name}</Text>
                <Text style={{ fontSize: 14, lineHeight: 22, color: semantic.secondary }}>{inviteLine(found)}</Text>
              </View>
              <SectionTitle>겨룰 계좌</SectionTitle>
              {data ? <LeagueAccountPicker data={data} value={account} lockedId={locked} disabled={busy} onChange={(id) => { join.reset(); setAccount(id); }} />
                : <WhaleLoader size={28} accessibilityLabel="계좌를 불러오는 중" />}
              <Text style={[NOTE, { marginTop: 10 }]}>이번 리그가 끝날 때까지 바꿀 수 없어요.</Text>
            </>
          ) : null}
        </ScrollView>
        <Footer>
          {join.isError || decline.isError ? <ErrorNotice testID="league-join-error" error={join.error ?? decline.error} style={WARNING} />
            : <Text style={{ textAlign: 'center', fontSize: 14, lineHeight: 21, color: semantic.secondary }}>참가한 순간부터 수익률을 계산해요</Text>}
          <LeagueButton testID="league-join-submit" label="참가하기" state={join.isPending ? 'loading' : found && account && !busy ? 'enabled' : 'disabled'}
            onPress={() => { if (invitation && found && account && !busy) join.mutate({ invitation, tradingAccountId: account }); }} />
          {inviteId ? <LeagueButton testID="league-join-decline" quiet label="거절하기" state={decline.isPending ? 'loading' : busy ? 'disabled' : 'enabled'}
            onPress={() => { if (!busy) decline.mutate(inviteId); }} /> : null}
        </Footer>
      </KeyboardAvoidingView>
    </LeagueFrame>
  );
}
