import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ScrollView, Text, View } from '../../theme/native';
import { useSafeAreaInsets } from '../../theme/safeArea';
import { semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import type { FriendLeagueStackParamList } from '../../app/navigation/types';
import ActionPressable from '../../components/common/ActionPressable';
import ErrorNotice from '../../components/states/ErrorNotice';
import ErrorState from '../../components/states/ErrorState';
import WhaleLoader from '../../components/states/WhaleLoader';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { unblockUser } from '../../features/blocks/api';
import { refreshAfterBlock } from '../../features/blocks/refreshAfterBlock';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { allowLeagueMember, getLeagueMembers, makeLeagueOwner, removeLeagueMember } from '../../features/friendLeague/api';
import type { LeagueMember, RemovedLeagueMember } from '../../features/friendLeague/dto';
import { ACCOUNT_TITLE, dayText } from '../../features/friendLeague/rules';
import { LEAGUE_STALE_MS, useLeagueViewer, useRefreshLeagues } from '../../features/friendLeague/useFriendLeague';
import { ActionRows, LeagueConfirm, useLast, type LeagueAction } from './LeagueActions';
import LeagueFrame from './LeagueFrame';
import LeagueIcon from './LeagueIcon';
import { PAGE, PersonRow, Pill, SmallButton } from './LeagueParts';
import LeagueSheet from './LeagueSheet';
import { useBlockMember } from './useBlockMember';

type Question = { kind: 'remove' | 'owner'; member: LeagueMember };

/** 10 멤버: who is here, what can be done with one, and (for the owner) whom they removed. */
export default function LeagueMembersScreen({ navigation, route }: NativeStackScreenProps<FriendLeagueStackParamList, 'LeagueMembers'>) {
  const { leagueId } = route.params;
  const { userId, failed, error, retry } = useLeagueViewer();
  const { bottom } = useSafeAreaInsets();
  const { colors } = useAppearance();
  const client = useQueryClient();
  const refresh = useRefreshLeagues(userId);
  const members = useQuery({
    queryKey: QUERY_KEYS.friendLeague.members(userId ?? '', leagueId), queryFn: ({ signal }) => getLeagueMembers(leagueId, signal),
    enabled: !!userId, staleTime: LEAGUE_STALE_MS, refetchOnMount: 'always',
  });
  const pull = usePullToRefresh([{ ...members, enabled: !!userId }]);
  const [target, setTarget] = useState<LeagueMember | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [removedOpen, setRemovedOpen] = useState(false);
  const [shownTarget, shownQuestion] = [useLast(target), useLast(question)];
  const { data } = members;

  const settle = () => { refresh(leagueId); void client.invalidateQueries({ queryKey: QUERY_KEYS.friendLeague.members(userId ?? '', leagueId) }); };
  const decide = useMutation({
    mutationFn: ({ kind, member }: Question) => (kind === 'remove' ? removeLeagueMember : makeLeagueOwner)(leagueId, member.memberId),
    retry: false,
    onSuccess: () => { setQuestion(null); settle(); },
  });
  const allow = useMutation({ mutationFn: (member: RemovedLeagueMember) => allowLeagueMember(leagueId, member.memberId), retry: false, onSuccess: settle });
  const ask = (kind: Question['kind'], member: LeagueMember) => { setTarget(null); decide.reset(); setQuestion({ kind, member }); };
  const blocking = useBlockMember(leagueId);
  const unblock = useMutation({
    mutationFn: unblockUser, retry: false,
    onSuccess: () => { setTarget(null); refreshAfterBlock(client); },
  });
  const open = (member: LeagueMember) => { unblock.reset(); setTarget(member); };
  const actionsFor = (member: LeagueMember): LeagueAction[] => {
    const { blockId } = member;
    return [
      { key: 'report', icon: 'flag', label: '신고하기', note: '운영팀이 확인해요',
        onPress: () => { setTarget(null); navigation.navigate('LeagueReport', { leagueId, target: { kind: 'member', member } }); } },
      blockId
        ? { key: 'unblock', icon: 'block', label: '차단 해제', note: '이 사람의 메시지와 글이 다시 보여요', onPress: () => { if (!unblock.isPending) unblock.mutate(blockId); } }
        : { key: 'block', icon: 'block', label: '차단하기', note: '이 사람의 메시지와 글이 나에게만 안 보여요', onPress: () => { setTarget(null); blocking.ask(member); } },
      ...(data?.isOwner ? [
        { key: 'owner', icon: 'crown', label: '방장 넘기기', note: '이 사람이 새 방장이 돼요', onPress: () => ask('owner', member) },
        { key: 'remove', icon: 'leave', label: '리그에서 내보내기', note: '방장만 할 수 있어요', danger: true, onPress: () => ask('remove', member) },
      ] satisfies LeagueAction[] : []),
    ];
  };

  return (
    <LeagueFrame testID="league-members" title={data ? `멤버 ${data.members.length}명` : '멤버'}>
      {data ? (
        <ScrollView refreshControl={pull.refreshControl} contentContainerStyle={{ paddingHorizontal: PAGE, paddingTop: 8, paddingBottom: Math.max(bottom, 12) + 12 }}>
          {data.members.map((member) => (
            <PersonRow key={member.memberId} testID={`league-member-${member.memberId}`} name={member.nickname} profileImageUrl={member.profileImageUrl}
              note={`${ACCOUNT_TITLE[member.accountMode]}${member.blockId ? ' · 차단함' : ''}`} pills={<>{member.isMe ? <Pill label="나" tone="dark" /> : null}{member.isOwner ? <Pill label="방장" tone="brand" /> : null}</>}>
              {!member.isMe ? (
                <ActionPressable testID={`league-member-more-${member.memberId}`} accessibilityRole="button" accessibilityLabel={`${member.nickname} 더보기`} onPress={() => open(member)}
                  style={{ width: 44, height: 44, marginRight: -12, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
                  <LeagueIcon name="more" size={20} strokeWidth={4} color={colors.secondary} />
                </ActionPressable>
              ) : null}
            </PersonRow>
          ))}
          {data.removed.length ? (
            <ActionPressable testID="league-removed-open" accessibilityRole="button" accessibilityLabel={`내보낸 사람 ${data.removed.length}명`} onPress={() => { allow.reset(); setRemovedOpen(true); }}
              style={{ marginTop: 8, minHeight: 56, borderTopWidth: 1, borderTopColor: semantic.border, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={{ flex: 1, fontSize: 15, lineHeight: 22, fontWeight: '500' }}>내보낸 사람</Text>
              <Text style={{ fontSize: 14, lineHeight: 20, color: semantic.secondary }}>{data.removed.length}명</Text>
              <LeagueIcon name="next" size={18} strokeWidth={2.2} color={colors.muted} />
            </ActionPressable>
          ) : null}
        </ScrollView>
      ) : failed || members.isError ? (
        <ErrorState title="멤버를 불러오지 못했어요." error={error ?? members.error} onRetry={() => { retry(); void members.refetch(); }} />
      ) : <View style={{ flex: 1, justifyContent: 'center' }}><WhaleLoader size={32} accessibilityLabel="멤버를 불러오는 중" /></View>}

      <LeagueSheet testID="league-member-sheet" visible={!!target} title={shownTarget?.nickname ?? ''} onClose={() => setTarget(null)}>
        {shownTarget ? <ActionRows testID="league-member-action" actions={actionsFor(shownTarget)} /> : null}
        {unblock.isError ? <ErrorNotice testID="league-member-error" error={unblock.error} style={{ fontSize: 13, lineHeight: 19, color: semantic.warning }} /> : null}
      </LeagueSheet>
      <LeagueConfirm testID="league-member-confirm" visible={!!question} danger={shownQuestion?.kind === 'remove'} busy={decide.isPending} error={decide.isError ? decide.error : undefined}
        title={shownQuestion ? `${shownQuestion.member.nickname}님${shownQuestion.kind === 'remove' ? '을 내보낼까요?' : '에게 방장을 넘길까요?'}` : ''}
        message={shownQuestion?.kind === 'remove' ? '이번 리그 성적이 삭제되고, 방장이 내보냈다고 모두에게 표시돼요.' : '멤버를 내보내고 리그를 다시 시작하는 일은 새 방장만 할 수 있어요.'}
        confirmLabel={shownQuestion?.kind === 'remove' ? '내보내기' : '방장 넘기기'} onClose={() => setQuestion(null)} onConfirm={() => { if (question) decide.mutate(question); }} />
      {blocking.question}
      <LeagueSheet testID="league-removed-sheet" visible={removedOpen && !!data?.removed.length} title="내보낸 사람" note="다시 받기를 누르면 초대로 다시 참가할 수 있어요." onClose={() => setRemovedOpen(false)}>
        {data?.removed.map((member) => (
          <PersonRow key={member.memberId} testID={`league-removed-${member.memberId}`} name={member.nickname} profileImageUrl={member.profileImageUrl}
            note={member.removedOn ? `${dayText(member.removedOn)}에 내보냄` : undefined}>
            <SmallButton testID={`league-removed-allow-${member.memberId}`} label="다시 받기" spoken={`${member.nickname} 다시 받기`}
              busy={allow.isPending && allow.variables.memberId === member.memberId} disabled={allow.isPending} onPress={() => { if (!allow.isPending) allow.mutate(member); }} />
          </PersonRow>
        ))}
        {allow.isError ? <ErrorNotice testID="league-removed-error" error={allow.error} style={{ fontSize: 13, lineHeight: 19, color: semantic.warning }} /> : null}
      </LeagueSheet>
    </LeagueFrame>
  );
}
