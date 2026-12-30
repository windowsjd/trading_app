import React from 'react';
import { FlatList, ScrollView, StyleSheet, Text, View, Platform } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { getScreenContentStyle } from '../../theme/screenLayout';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import type { GeneralSeasonDto, GeneralSeasonResultDto } from '../../features/generalSeason/api';
import { useGeneralSeasonResults } from '../../features/generalSeason/useGeneralSeason';
import { getRecordFinancialDisplay } from '../../features/record/financialDisplay';
import { FINAL_RANKING_NOT_QUALIFIED_LABEL } from '../../features/record/seasonFinalResult';
import { getSeasonPeriod } from '../../features/season/seasonPeriod';
import EmptyState from '../../components/states/EmptyState';
import ErrorState from '../../components/states/ErrorState';
import FullPageLoading from '../../components/states/FullPageLoading';
import StandingCard from '../ranking/StandingCard';

/**
 * 지난 시즌 결과 of the general account (2026-12-25), newest first: each
 * settled season's own final figures, which no later trade or reset changes.
 * A season I took part in that is still being settled says so above them —
 * never "no season has ended" — and takes its place in the list by itself.
 */
export default function GeneralSeasonResultsView() {
  const query = useGeneralSeasonResults();
  const refresh = usePullToRefresh([query]);
  if (!query.data) {
    return query.isError ? (
      <ErrorState error={query.error} title="지난 시즌 결과를 불러오지 못했습니다." message="잠시 후 다시 시도해주세요."
        onRetry={() => void query.refetch()} />
    ) : <FullPageLoading message="지난 시즌 결과를 불러오는 중입니다." />;
  }
  const { results, settling } = query.data;
  if (results.length === 0 && settling.length === 0) {
    return (
      <ScrollView testID="general-season-results-empty" refreshControl={refresh.refreshControl} style={styles.screen}
        contentContainerStyle={styles.content}>
        <EmptyState title="아직 끝난 시즌이 없습니다." message="시즌이 끝나고 결과가 확정되면 이곳에 표시됩니다." />
      </ScrollView>
    );
  }
  return (
    <FlatList testID="general-season-results" refreshControl={refresh.refreshControl} style={styles.screen}
      contentContainerStyle={styles.content} data={results} keyExtractor={(item) => item.entryId}
      ListHeaderComponent={settling.length ? (
        <>{settling.map((season) => <GeneralSeasonSettling key={season.id} season={season} />)}</>
      ) : null}
      renderItem={({ item }) => <GeneralSeasonResultCard result={item} />} />
  );
}

/** A finished season whose result is not final yet: its name, its period and that it is being worked out. */
function GeneralSeasonSettling({ season }: { season: GeneralSeasonDto }) {
  const id = `general-season-settling-${season.id}`;
  const period = getSeasonPeriod(season);
  return (
    <View testID={id} style={styles.settling}>
      <Text testID={`${id}-name`} style={styles.settlingName}>{season.name}</Text>
      {period ? <Text accessibilityLabel={period.spoken} style={styles.label}>{period.text}</Text> : null}
      <Text accessibilityLiveRegion="polite" style={styles.settlingText}>시즌 결과를 집계하고 있어요.</Text>
    </View>
  );
}

/** One settled season: its standing card with the period, then the baseline and the season's profit. */
export function GeneralSeasonResultCard({ result }: { result: GeneralSeasonResultDto }) {
  const id = `general-season-result-${result.season.id}`;
  const period = getSeasonPeriod(result.season);
  const baseline = getRecordFinancialDisplay(result.baselineKrw, 'money', false);
  const pnl = getRecordFinancialDisplay(result.pnlKrw);
  const notQualified = result.finalQualified === false;
  return (
    <View testID={id} style={styles.result}>
      <StandingCard testIDPrefix={id} tier={result.tier}
        rankLabel={result.rank && result.participantCount ? `최종 순위 · ${result.participantCount.toLocaleString('ko-KR')}명 중` : '최종 순위'}
        rank={result.rank} noRankText={notQualified ? FINAL_RANKING_NOT_QUALIFIED_LABEL : null}
        figures={{ returnRate: result.returnRate, totalAssetKrw: result.totalAssetKrw }}
        figureLabels={{ rate: '시즌 수익률', total: '최종 자산' }}
        header={(foreground) => (
          <View style={styles.heading}>
            <Text testID={`${id}-name`} style={[styles.name, foreground]}>{result.season.name}</Text>
            {period ? (
              <Text testID={`${id}-period`} accessibilityLabel={period.spoken} style={[styles.period, foreground]}>{period.text}</Text>
            ) : null}
          </View>
        )} />
      <Row id={`${id}-baseline`} label="시작 자산" value={baseline.text} />
      <Row id={`${id}-pnl`} label="시즌 손익" value={pnl.text} color={pnl.color} />
      {result.rank || notQualified ? null : <Text testID={`${id}-unranked`} style={styles.note}>순위 없이 마감한 시즌입니다.</Text>}
    </View>
  );
}

function Row({ id, label, value, color }: { id: string; label: string; value: string; color?: string }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={`${label} ${value}`}>
      <Text style={styles.label}>{label}</Text>
      <Text testID={id} style={[styles.value, color ? { color } : null]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: semantic.screen },
  content: { ...getScreenContentStyle(Platform.OS), padding: 16, paddingBottom: 32 },
  result: { marginBottom: 28, minWidth: 0 },
  heading: { gap: 2, minWidth: 0 },
  name: { minWidth: 0, fontSize: 18, lineHeight: 26, fontWeight: '700' },
  period: { fontSize: 13, lineHeight: 18, fontWeight: '600', fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12, paddingVertical: 4, paddingHorizontal: 2, minWidth: 0 },
  label: { fontSize: 14, lineHeight: 20, color: semantic.secondary },
  value: { flexShrink: 1, minWidth: 0, fontSize: 15, lineHeight: 22, fontWeight: '600', fontVariant: ['tabular-nums'] },
  settling: { gap: 2, marginBottom: 28, paddingVertical: 14, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: semantic.border, minWidth: 0 },
  settlingName: { minWidth: 0, fontSize: 16, lineHeight: 24, fontWeight: '700', color: semantic.text },
  settlingText: { fontSize: 14, lineHeight: 21, color: semantic.secondary },
  note: { paddingTop: 4, paddingHorizontal: 2, fontSize: 13, lineHeight: 19, color: semantic.secondary },
});
