import React from 'react';
import { Text, useWindowDimensions, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import type { LeagueListItem } from '../../features/friendLeague/dto';
import { daysLeftText, rateDirection, rateText } from '../../features/friendLeague/rules';

/**
 * 23: between the words and the buttons of a reset's last question. The
 * leagues this account competes in go on from the return they have now.
 * `leagues` undefined (still being read, or it failed): one sentence that is
 * true either way. It only informs; the reset never waits for it.
 */
export default function LeagueResetNotice({ leagues }: { leagues: LeagueListItem[] | undefined }) {
  const { financialColors } = useAppearance();
  const { fontScale } = useWindowDimensions();
  if (!leagues) {
    return (
      <Text testID="league-reset-unknown" style={{ fontSize: 14, lineHeight: 21, color: semantic.error }}>
        참가 중인 친구 리그가 있다면 수익률은 초기화되지 않아요.
      </Text>
    );
  }
  if (!leagues.length) return null;
  return (
    <View testID="league-reset-notice" style={{ borderRadius: 14, padding: 16, minWidth: 0, backgroundColor: semantic.errorSurface }}>
      <Text accessibilityRole="header" style={{ fontSize: 15, lineHeight: 22, fontWeight: '700', color: semantic.error }}>친구 리그 수익률은 초기화되지 않아요</Text>
      <Text style={{ marginTop: 4, marginBottom: 8, fontSize: 14, lineHeight: 21 }}>이 계좌로 참가 중인 리그는 지금 수익률에서 그대로 이어져요.</Text>
      {leagues.map((league) => {
        const place = [league.daysLeft === null ? '곧 시작' : daysLeftText(league.daysLeft), league.rank === null ? '거래 전' : `${league.rank}위`].join(', ');
        const rate = league.returnRate === null ? null : rateText(league.returnRate);
        const direction = rateDirection(league.returnRate);
        return (
          <View key={league.leagueId} testID={`league-reset-${league.leagueId}`} accessible accessibilityLabel={`${league.name}, ${place}${rate ? `, 수익률 ${rate}` : ''}`}
            style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, paddingVertical: 8, minWidth: 0 }}>
            {/* The figure keeps its line; at large text it takes the next one. */}
            <View style={{ flex: 1, minWidth: Math.round(110 * Math.max(1, fontScale)) }}>
              <Text style={{ fontSize: 15, lineHeight: 22, fontWeight: '700' }}>{league.name}</Text>
              <Text style={{ fontSize: 13, lineHeight: 19, color: semantic.secondary }}>{place}</Text>
            </View>
            {rate ? (
              <Text style={{ marginLeft: 'auto', fontSize: 16, lineHeight: 23, fontWeight: '700', fontVariant: ['tabular-nums'],
                color: direction === 'rise' ? financialColors.rise : direction === 'fall' ? financialColors.fall : semantic.text }}>{rate}</Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
