import React from 'react';
import { StyleSheet, Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../../components/common/ActionPressable';
import RowChevron from '../../components/common/RowChevron';
import type { GeneralSeasonCurrentDto } from '../../features/generalSeason/api';
import { isSeasonEntryRequired, SEASON_FIGURE_LABELS, seasonStartText, standingNote, visibleNextSeason } from '../../features/generalSeason/rules';
import { getRecordFinancialDisplay } from '../../features/record/financialDisplay';
import { getSeasonPeriod } from '../../features/season/seasonPeriod';

const count = (value: number) => value.toLocaleString('ko-KR');

/**
 * The general season on the general home (2026-12-25), under the total
 * assets: the running season with its period, my rank and the 시즌 수익률
 * (never the account's own 수익률 above it). Until I chose how to start it
 * the row says so and opens that choice. The next season is only announced:
 * its name and start. Open rows, no card; without a season nothing is drawn
 * and Home is as before.
 */
export default function HomeGeneralSeason({ current, onOpenRanking, onOpenEntry }: {
  current: GeneralSeasonCurrentDto | null;
  onOpenRanking: () => void;
  onOpenEntry: () => void;
}) {
  const running = current && (current.state === 'active' || current.state === 'settling') ? current.season : null;
  const next = visibleNextSeason(current, Date.now());
  if (!running && !next) return null;
  const me = current?.me ?? null;
  const entryRequired = isSeasonEntryRequired(current);
  const ranked = running && me?.state === 'ranked' && me.rank !== null ? me : null;
  const note = running ? standingNote(me) : null;
  const period = getSeasonPeriod(running);
  const rate = getRecordFinancialDisplay(ranked?.returnRate, 'rate');
  const nextLine = next ? `${seasonStartText(next.season.startAt)} 시작` : '';
  return (
    <View testID="home-general-season" style={styles.section}>
      {running ? (
        <ActionPressable testID="home-general-season-current" accessibilityRole="button" onPress={entryRequired ? onOpenEntry : onOpenRanking} style={styles.row}
          accessibilityLabel={[running.name, period?.spoken,
            ranked ? `${ranked.rank}위${ranked.participantCount ? `, 참가자 ${ranked.participantCount}명` : ''}` : null,
            ranked ? `${SEASON_FIGURE_LABELS.rate} ${rate.text}` : note, entryRequired ? '참여 방법 선택하기' : '랭킹 보기'].filter(Boolean).join(', ')}>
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
          {entryRequired ? <Text testID="home-general-season-entry" style={styles.action}>선택하기</Text> : null}
          <RowChevron />
        </ActionPressable>
      ) : null}
      {next ? (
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
