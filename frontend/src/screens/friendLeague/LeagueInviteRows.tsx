import React from 'react';
import { Text, View } from '../../theme/native';
import { brandAccent } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import ActionPressable from '../../components/common/ActionPressable';
import type { LeagueReceivedInvite } from '../../features/friendLeague/dto';
import LeagueIcon from './LeagueIcon';

/** App friends' invitations, over everything else of 친구 리그 until they are answered. */
export default function LeagueInviteRows({ invites, onOpen }: { invites: readonly LeagueReceivedInvite[]; onOpen: (inviteId: string) => void }) {
  const { mode } = useAppearance();
  const { ink, wash } = brandAccent[mode];
  if (!invites.length) return null;
  return (
    <View style={{ gap: 8, marginBottom: 12 }}>
      {invites.map(({ inviteId, inviterNickname, leagueName }) => (
        <ActionPressable key={inviteId} testID={`league-invite-${inviteId}`} accessibilityRole="button" accessibilityHint="초대를 확인해요" onPress={() => onOpen(inviteId)}
          style={{ minHeight: 56, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: wash }}>
          <Text style={{ flex: 1, minWidth: 0, fontSize: 15, lineHeight: 22, fontWeight: '700' }}>{inviterNickname}님이 {`'${leagueName}'`}에 초대했어요</Text>
          <LeagueIcon name="next" size={18} strokeWidth={2.2} color={ink} />
        </ActionPressable>
      ))}
    </View>
  );
}
