import React from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from '../../theme/native';
import { formatManwon } from '../../features/adRewards/rewardFlow';
import type { GeneralSeasonDto } from '../../features/generalSeason/api';
import { TIER_RATIOS } from '../../features/generalSeason/tierRatios';
import { getRecordFinancialDisplay } from '../../features/record/financialDisplay';
import { getSeasonLastDay } from '../../features/season/seasonPeriod';
import { formatFixedSignedPercent } from '../../utils/format';
import { getHomeTier } from '../home/tierPresentation';
import { COLUMN, DarkStage, DiamondCard, EntryActions, EntryButton, EntryHeader, FittedEmblem, STAGE, StageTitle, useArrivalGuard, type EntryAnswer } from './entryStage';
import { fitTitle } from './entryText';

/**
 * 10: what an account that holds only its starting balance begins with, and how
 * tiers are divided. 참여하기 sends 이어가기 — the one entry request there is.
 */
export default function SeasonEntryStart({ season, target, working, answer, onBack, onEnter, onRecheck }: {
  season: GeneralSeasonDto;
  target: string;
  working: boolean;
  answer: EntryAnswer;
  onBack: () => void;
  onEnter: () => void;
  onRecheck: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const settledHere = useArrivalGuard();
  const lastDay = getSeasonLastDay(season);
  const start = getRecordFinancialDisplay(target, 'money', false).text;
  const inner = Math.min(width, COLUMN) - 40;
  // Six side by side while the longest name (Platinum) still fits its column.
  const perRow = [6, 3, 2].find((count) => inner / count / Math.max(fontScale, 1) >= TIER_COLUMN) ?? 1;
  return (
    <DarkStage testID="season-entry-start" contentStyle={styles.content}
      header={<EntryHeader kind="back" tone="stage" disabled={working} onPress={onBack} />}
      footer={(
        <>
          <Text style={styles.free}>시즌 중 한 번은 자산을 무료로 초기화할 수 있어요.</Text>
          <EntryActions answer={answer} warningStyle={styles.warning} onRecheck={onRecheck}>
            <EntryButton label={`${season.name} 참여하기`} loading={working} onPress={() => { if (settledHere()) onEnter(); }} />
          </EntryActions>
        </>
      )}>
      <StageTitle text={`${formatManwon(target)}으로\n시작해요`} max={32} min={16} lineHeight={44 / 32} tracking={0.031} inset={20} />
      <DiamondCard style={styles.card}>
        <View accessible accessibilityLabel={`시작 자산 ${start}, 실제 돈이 아닌 가상 자산이에요.`} style={styles.amount}>
          <Text style={styles.label}>시작 자산</Text>
          <Text testID="season-entry-target" style={[styles.figure, fitTitle(start, { width: inner - 48, fontScale, max: 40, min: 16, tracking: 0.03 })]}>{start}</Text>
          <Text style={styles.label}>실제 돈이 아닌 가상 자산이에요.</Text>
        </View>
        <View style={styles.rows}>
          <Row label="시즌 수익률" value={formatFixedSignedPercent('0')} />
          {lastDay ? <Row label="시즌 기간" value={`${lastDay}까지`} /> : null}
        </View>
      </DiamondCard>
      <View style={styles.tiers}>
        <Text accessibilityRole="header" style={styles.tiersTitle}>순위에 따라 티어가 정해져요</Text>
        <View testID="season-entry-tiers" style={styles.grid}>
          {TIER_RATIOS.map(({ tier, topPercent }) => {
            const shown = getHomeTier(tier, 'dark');
            const share = topPercent === null ? '그 외' : `상위 ${topPercent}%`;
            return shown ? (
              <View key={tier} accessible accessibilityLabel={`${shown.name}, ${share}`} style={[styles.tier, { width: `${100 / perRow}%` }]}>
                <FittedEmblem tier={shown.id} width={52} height={48} />
                <Text style={styles.tierName}>{shown.name}</Text>
                <Text style={styles.tierShare}>{share}</Text>
              </View>
            ) : null;
          })}
        </View>
      </View>
    </DarkStage>
  );
}
const TIER_COLUMN = 51;

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View accessible accessibilityLabel={`${label} ${value}`} style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: 24, paddingHorizontal: 20, paddingBottom: 20, gap: 28 },
  card: { padding: 24, gap: 18 },
  amount: { gap: 2 },
  label: { fontSize: 14, lineHeight: 21, color: STAGE.cardSub },
  figure: { lineHeight: 52, fontWeight: '900', color: STAGE.text, fontVariant: ['tabular-nums'] },
  rows: { borderTopWidth: 1, borderTopColor: 'rgba(255, 255, 255, 0.3)', paddingTop: 16, gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: 12 },
  value: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: STAGE.text, fontVariant: ['tabular-nums'] },
  tiers: { gap: 14 },
  tiersTitle: { fontSize: 17, lineHeight: 25, fontWeight: '700', color: STAGE.text, textAlign: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 },
  tier: { alignItems: 'center' },
  tierName: { marginTop: 6, fontSize: 12, lineHeight: 18, fontWeight: '700', color: STAGE.text, textAlign: 'center' },
  tierShare: { fontSize: 12, lineHeight: 18, letterSpacing: -0.3, color: STAGE.sub, textAlign: 'center' },
  free: { paddingTop: 8, marginBottom: 4, fontSize: 14, lineHeight: 21, color: STAGE.sub, textAlign: 'center' },
  warning: { fontSize: 14, lineHeight: 21, color: STAGE.warning, textAlign: 'center' },
});
