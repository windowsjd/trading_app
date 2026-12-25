import React from 'react';
import { StyleSheet, Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../../components/common/ActionPressable';
import RowChevron from '../../components/common/RowChevron';
import type { GeneralSeasonCurrentDto } from '../../features/generalSeason/api';
import { nextSeasonLine, SEASON_FIGURE_LABELS, standingNote, visibleNextSeason } from '../../features/generalSeason/rules';
import { getRecordFinancialDisplay } from '../../features/record/financialDisplay';
import { getSeasonPeriod } from '../../features/season/seasonPeriod';

const count = (value: number) => value.toLocaleString('ko-KR');

/**
 * The general season on the general home (2026-12-25), under the total
 * assets: the running season with its period, my rank and the 시즌 수익률
 * (never the account's own 수익률 above it), then the next season while it
 * is approved — a tap opens 이어가기 / 초기화. Open rows, no card; without a
 * season nothing is drawn and Home is as before.
 */
export default function HomeGeneralSeason({ current, onOpenRanking, onOpenChoice }: {
  current: GeneralSeasonCurrentDto | null;
  onOpenRanking: () => void;
  onOpenChoice: () => void;
}) {
  const running = current && (current.state === 'active' || current.state === 'settling') ? current.season : null;
  const next = visibleNextSeason(current);
  if (!running && !next) return null;
  const me = current?.me ?? null;
  const ranked = running && me?.state === 'ranked' && me.rank !== null ? me : null;
  const note = running ? standingNote(me) : null;
  const period = getSeasonPeriod(running);
  const rate = getRecordFinancialDisplay(ranked?.returnRate, 'rate');
  const nextLine = next ? nextSeasonLine(next) : '';
  return (
    <View testID="home-general-season" style={styles.section}>
      {running ? (
        <ActionPressable testID="home-general-season-current" accessibilityRole="button" onPress={onOpenRanking} style={styles.row}
          accessibilityLabel={[running.name, period?.spoken,
            ranked ? `${ranked.rank}위${ranked.participantCount ? `, 참가자 ${ranked.participantCount}명` : ''}` : null,
            ranked ? `${SEASON_FIGURE_LABELS.rate} ${rate.text}` : note, '랭킹 보기'].filter(Boolean).join(', ')}>
          <View style={styles.wrap}>
            <View style={styles.lead}>
              <Text testID="home-general-season-name" style={styles.title}>{running.name}</Text>
              {period ? <Text testID="home-general-season-period" style={styles.sub}>{period.text}</Text> : null}
              {note ? <Text testID="home-general-season-note" style={styles.sub}>{note}</Text> : null}
            </View>
            {ranked ? (
              <View style={styles.figures}>
                <Text testID="home-general-season-rank" style={styles.title}>
                  {count(ranked.rank)}위
                  {ranked.participantCount ? <Text style={styles.of}>{` / ${count(ranked.participantCount)}명`}</Text> : null}
                </Text>
                <Text testID="home-general-season-rate" style={styles.sub}>
                  {SEASON_FIGURE_LABELS.rate} <Text style={[styles.rate, { color: rate.color }]}>{rate.text}</Text>
                </Text>
              </View>
            ) : null}
          </View>
          <RowChevron />
        </ActionPressable>
      ) : null}
      {next?.choiceOpen ? (
        <ActionPressable testID="home-general-season-next" accessibilityRole="button" onPress={onOpenChoice}
          accessibilityLabel={`${next.season.name} 시작 방법, ${nextLine}, ${next.chosenAt ? '변경' : '선택'}`}
          style={[styles.row, !!running && styles.divided]}>
          <View style={styles.lead}>
            <Text style={styles.title}>{next.season.name} 시작 방법</Text>
            <Text testID="home-general-season-choice" style={styles.sub}>{nextLine}</Text>
          </View>
          <Text style={styles.action}>{next.chosenAt ? '변경' : '선택'}</Text>
          <RowChevron />
        </ActionPressable>
      ) : next ? (
        <View testID="home-general-season-next" style={[styles.row, !!running && styles.divided]} accessible
          accessibilityLabel={`${next.season.name}, ${nextLine}`}>
          <View style={styles.lead}>
            <Text style={styles.title}>{next.season.name}</Text>
            <Text style={styles.sub}>{nextLine}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: semantic.border, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, paddingVertical: 12, minWidth: 0 },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: semantic.border },
  // Name and period left, rank and rate right; on narrow screens or at large text the figures take their own line.
  wrap: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 4 },
  lead: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 },
  figures: { marginLeft: 'auto', maxWidth: '100%', alignItems: 'flex-end', gap: 2 },
  title: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: semantic.text, fontVariant: ['tabular-nums'] },
  sub: { fontSize: 13, lineHeight: 19, color: semantic.secondary, fontVariant: ['tabular-nums'] },
  of: { fontSize: 13, fontWeight: '500', color: semantic.secondary },
  rate: { fontWeight: '700' },
  action: { flexShrink: 0, fontSize: 14, lineHeight: 20, fontWeight: '600', color: semantic.secondaryActionForeground },
});
