import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Text, View } from '../../theme/native';
import { brandAccent, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import { QUERY_KEYS } from '../../constants/queryKeys';
import ActionPressable from '../../components/common/ActionPressable';
import ErrorNotice from '../../components/states/ErrorNotice';
import WhaleLoader from '../../components/states/WhaleLoader';
import { getInviteLink, getLeagueFriends, inviteFriend } from '../../features/friendLeague/api';
import type { LeagueFriend, LeagueInviteState, LeagueOverviewDto } from '../../features/friendLeague/dto';
import { inviteLifeText, inviteText } from '../../features/friendLeague/rules';
import { copyText } from '../../utils/clipboard';
import { shareText } from '../../utils/shareText';
import { LEAGUE_COLORS } from './leagueColors';
import LeagueIcon from './LeagueIcon';
import { LeagueButton, PersonRow, RetryNotice, SectionTitle, SmallButton, TextLink } from './LeagueParts';
import LeagueSheet from './LeagueSheet';

const NOTE = { fontSize: 13, lineHeight: 20, color: semantic.secondary } as const;
const WARNING = { fontSize: 13, lineHeight: 19, color: semantic.warning } as const;
/** The code under them stays in reach; the rest opens on demand. */
const FRIENDS_AT_FIRST = 5;
const FRIENDS_MORE = 30;
const COPIED_MS = 2_000;

type League = Pick<LeagueOverviewDto['league'], 'leagueId' | 'name' | 'memberCount' | 'maxMembers'>;
type Props = { me: { id: string; nickname: string }; league: League };

/** 06 친구 초대: my link for any messenger, app friends to ask directly, and the code to read out. */
export default function LeagueInviteSheet({ visible, onClose, me, league }: Props & { visible: boolean; onClose: () => void }) {
  return (
    <LeagueSheet testID="league-invite-sheet" large title="친구 초대" note={`${league.name} · ${league.memberCount}명 참가 중, 최대 ${league.maxMembers}명`}
      visible={visible} onClose={onClose}>
      <InviteBody key={league.leagueId} me={me} league={league} />
    </LeagueSheet>
  );
}

function InviteBody({ me, league }: Props) {
  const { mode } = useAppearance();
  const { leagueId } = league;
  const full = league.memberCount >= league.maxMembers;
  const link = useQuery({ queryKey: QUERY_KEYS.friendLeague.inviteLink(me.id, leagueId), queryFn: () => getInviteLink(leagueId), enabled: !full, staleTime: 0, gcTime: 0 });
  const [unshared, setUnshared] = useState(false);
  const words = { nickname: me.nickname, leagueName: league.name };
  const [first, place, last] = inviteText(words);
  const send = async () => {
    if (!link.data) return;
    setUnshared(false);
    try { await shareText(inviteText({ ...words, url: link.data.url }).join('\n'), '친구 초대'); } catch { setUnshared(true); }
  };
  if (full) return <Text testID="league-invite-full" style={{ marginTop: 16, marginBottom: 12, fontSize: 15, lineHeight: 23 }}>정원이 가득 찼어요. 자리가 나면 초대할 수 있어요.</Text>;
  return (
    <>
      <View testID="league-invite-text" accessible style={{ marginTop: 16, marginBottom: 12, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 16, backgroundColor: LEAGUE_COLORS[mode].bubble }}>
        <Text style={{ fontSize: 14, lineHeight: 22 }}>{first}</Text>
        <Text style={{ fontSize: 14, lineHeight: 22, fontWeight: '500', color: brandAccent[mode].ink }}>{place}</Text>
        <Text style={{ fontSize: 14, lineHeight: 22 }}>{last}</Text>
      </View>
      {link.isError ? <RetryNotice testID="league-invite-link-error" error={link.error} busy={link.isFetching} onRetry={() => void link.refetch()} /> : null}
      <LeagueButton testID="league-invite-send" label="초대 링크 보내기" leadingIcon={<LeagueIcon name="share" size={20} color="#ffffff" />}
        state={link.data ? 'enabled' : link.isFetching ? 'loading' : 'disabled'} onPress={() => void send()} />
      {unshared ? <Text testID="league-invite-unshared" accessibilityLiveRegion="polite" style={[WARNING, { marginTop: 8 }]}>공유 창을 열지 못했어요. 아래 코드를 알려주세요.</Text> : null}
      <Friends userId={me.id} leagueId={leagueId} />
      <View style={{ marginTop: 12, borderTopWidth: 1, borderTopColor: semantic.border, paddingTop: 12 }}>
        <Code code={link.data?.code ?? null} failed={link.isError} />
        {link.data ? <Text testID="league-invite-life" style={[NOTE, { marginTop: 10 }]}>{inviteLifeText(link.data.expiresInSeconds)}</Text> : null}
      </View>
    </>
  );
}

function Code({ code, failed }: { code: string | null; failed: boolean }) {
  const { mode } = useAppearance();
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied === null) return undefined;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const label = copied === null ? '코드 복사' : copied ? '복사했어요' : '복사하지 못했어요';
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 }}>
      {/* The code is read out loud: it never breaks over two lines, the button goes under it instead. */}
      <View style={{ flexGrow: 1, maxWidth: '100%' }}>
        <Text style={{ fontSize: 13, lineHeight: 19, color: semantic.secondary }}>초대 코드</Text>
        <Text testID="league-invite-code" selectable accessibilityLabel={code ? [...code].join(' ') : undefined} style={{ fontSize: 18, lineHeight: 26, fontWeight: '700', letterSpacing: 3 }}>
          {code ?? (failed ? '-' : '······')}
        </Text>
      </View>
      <ActionPressable testID="league-invite-copy" accessibilityRole="button" accessibilityLabel={label} disabled={!code} accessibilityState={{ disabled: !code }}
        onPress={() => { if (code) setCopied(copyText(code)); }} style={{ minHeight: 44, borderRadius: 12, marginLeft: 'auto', marginRight: -4, paddingHorizontal: 4, justifyContent: 'center', opacity: code ? 1 : 0.45 }}>
        <Text accessibilityLiveRegion="polite" style={{ fontSize: 14, lineHeight: 20, fontWeight: '700', color: brandAccent[mode].ink }}>{label}</Text>
      </ActionPressable>
    </View>
  );
}

function Friends({ userId, leagueId }: { userId: string; leagueId: string }) {
  const friends = useQuery({ queryKey: QUERY_KEYS.friendLeague.friends(userId, leagueId), queryFn: ({ signal }) => getLeagueFriends(leagueId, signal), staleTime: 0 });
  const [shown, setShown] = useState(FRIENDS_AT_FIRST);
  const all = friends.data ?? [];
  const rest = all.length - shown;
  return (
    <View testID="league-invite-friends">
      <SectionTitle quiet>앱 친구에게 바로 초대</SectionTitle>
      {friends.isPending ? <View style={{ minHeight: 56, justifyContent: 'center' }}><WhaleLoader size={24} accessibilityLabel="친구를 불러오는 중" /></View>
        : friends.isError && !friends.data ? <RetryNotice testID="league-invite-friends-error" error={friends.error} busy={friends.isFetching} onRetry={() => void friends.refetch()} />
          : all.length ? all.slice(0, shown).map((friend) => <Friend key={friend.userId} userId={userId} leagueId={leagueId} friend={friend} />)
            : <Text style={[NOTE, { paddingVertical: 8 }]}>초대할 수 있는 앱 친구가 없어요.</Text>}
      {rest > 0 ? <TextLink testID="league-invite-friends-more" label={`친구 ${rest}명 더 보기`} onPress={() => setShown((count) => count + FRIENDS_MORE)} /> : null}
    </View>
  );
}

const STATE_LABEL: Record<LeagueInviteState, string> = { none: '초대', invited: '초대함', member: '참가 중', removed: '내보낸 멤버' };

function Friend({ userId, leagueId, friend }: { userId: string; leagueId: string; friend: LeagueFriend }) {
  const client = useQueryClient();
  const invite = useMutation({
    mutationFn: () => inviteFriend(leagueId, friend.userId),
    retry: false,
    onSuccess: (state) => client.setQueryData<LeagueFriend[]>(QUERY_KEYS.friendLeague.friends(userId, leagueId),
      (friends) => friends?.map((one) => (one.userId === friend.userId ? { ...one, state } : one))),
  });
  const label = STATE_LABEL[friend.state];
  return (
    <View>
      <PersonRow testID={`league-friend-${friend.userId}`} name={friend.nickname} profileImageUrl={friend.profileImageUrl} size={36} minHeight={56}>
        <SmallButton testID={`league-friend-invite-${friend.userId}`} label={label} spoken={`${friend.nickname} ${label}`} done={friend.state !== 'none'} busy={invite.isPending}
          onPress={() => { if (!invite.isPending) invite.mutate(); }} />
      </PersonRow>
      {invite.isError ? <ErrorNotice testID={`league-friend-error-${friend.userId}`} error={invite.error} style={[WARNING, { marginBottom: 8 }]} /> : null}
    </View>
  );
}
