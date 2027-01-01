import React from 'react';
import { Text, View } from '../../theme/native';
import { brandAccent, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import ActionPressable from '../../components/common/ActionPressable';
import type { LeagueListDto } from '../../features/friendLeague/dto';
import { leagueMemberLine } from '../../features/friendLeague/rules';
import LeagueIcon, { type LeagueIconName } from './LeagueIcon';
import { CheckMark } from './LeagueParts';
import LeagueSheet from './LeagueSheet';

/** The leagues I am in (▾ beside the league's name), then 리그 만들기 and 초대 코드 입력. */
export default function LeagueSwitcherSheet({ visible, data, selectedId, onClose, onSelect, onCreate, onJoin, onResults }: {
  visible: boolean; data: LeagueListDto; selectedId: string; onClose: () => void;
  onSelect: (leagueId: string) => void; onCreate: () => void; onJoin: () => void; onResults: () => void;
}) {
  const { mode } = useAppearance();
  const full = data.leagues.length >= data.maxLeagues;
  return (
    <LeagueSheet testID="league-switcher" title="내 리그" visible={visible} onClose={onClose}>
      <View accessibilityRole="radiogroup" accessibilityLabel="내 리그" style={{ gap: 4 }}>
        {data.leagues.map((league) => {
          const selected = league.leagueId === selectedId;
          const line = `${leagueMemberLine(league)}${league.rank ? `, ${league.rank}위` : ''}`;
          return (
            <ActionPressable key={league.leagueId} testID={`league-switch-${league.leagueId}`} feedback="selection" accessibilityRole="radio"
              accessibilityLabel={`${league.name}, ${line}`} accessibilityState={{ checked: selected }} aria-checked={selected}
              onPress={() => onSelect(league.leagueId)}
              style={{ minHeight: 68, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12,
                backgroundColor: selected ? brandAccent[mode].wash : undefined }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: '700' }}>{league.name}</Text>
                <Text style={{ fontSize: 13, lineHeight: 19, color: semantic.secondary }}>{line}</Text>
              </View>
              <CheckMark on={selected} />
            </ActionPressable>
          );
        })}
      </View>
      <View style={{ height: 1, marginVertical: 8, backgroundColor: semantic.border }} />
      <Row icon="plus" label="리그 만들기" disabled={full} testID="league-switcher-create" onPress={onCreate} />
      <Row icon="code" label="초대 코드 입력" disabled={full} testID="league-switcher-join" onPress={onJoin} />
      {full ? <Text style={{ paddingHorizontal: 14, paddingTop: 2, fontSize: 13, lineHeight: 19, color: semantic.secondary }}>리그는 한 번에 {data.maxLeagues}개까지 참가할 수 있어요.</Text> : null}
      {data.hasFormerResults ? <Row icon="next" label="나간 리그의 지난 결과" testID="league-switcher-results" onPress={onResults} /> : null}
    </LeagueSheet>
  );
}

function Row({ icon, label, disabled = false, testID, onPress }: { icon: LeagueIconName; label: string; disabled?: boolean; testID: string; onPress: () => void }) {
  const { colors } = useAppearance();
  return (
    <ActionPressable testID={testID} accessibilityRole="button" accessibilityLabel={label} disabled={disabled} accessibilityState={{ disabled }} aria-disabled={disabled}
      onPress={onPress} style={{ minHeight: 52, borderRadius: 12, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: disabled ? 0.45 : 1 }}>
      <LeagueIcon name={icon} size={20} color={colors.secondary} />
      <Text style={{ flex: 1, fontSize: 16, lineHeight: 24, fontWeight: '500' }}>{label}</Text>
    </ActionPressable>
  );
}
