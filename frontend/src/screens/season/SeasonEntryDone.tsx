import React from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from '../../theme/native';
import { getRecordFinancialDisplay } from '../../features/record/financialDisplay';
import { COLUMN, DarkStage, DiamondCard, EntryButton, STAGE, StageTitle } from './entryStage';
import { fitTitle } from './entryText';

/** What this member's season stands on, as the server confirmed it. */
export type SeasonStart = { baselineKrw: string | null | undefined; rate: string };

/** 06, and every other end of the screen: what is true now, and the way out. */
export default function SeasonEntryDone({ testID, title, start, note, onClose }: {
  testID: string;
  title: string;
  start?: SeasonStart;
  note?: string | null;
  onClose: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const inner = Math.min(width, COLUMN) - 88;
  const baseline = getRecordFinancialDisplay(start?.baselineKrw, 'money', false).text;
  return (
    <DarkStage testID={testID} contentStyle={styles.content} footer={<EntryButton testID="season-entry-close" label="확인" onPress={onClose} />}>
      <StageTitle text={title} max={34} min={20} lineHeight={46 / 34} tracking={0.029} inset={20} />
      {start ? (
        <DiamondCard style={styles.card}>
          <View accessible accessibilityLabel={`시즌 수익률 ${start.rate}`} style={styles.rate}>
            <Text style={styles.label}>시즌 수익률</Text>
            <Text testID="season-entry-rate" style={[styles.figure, fitTitle(start.rate, { width: inner, fontScale, max: 60, min: 20, tracking: 0.033 })]}>{start.rate}</Text>
          </View>
          <View testID="season-entry-baseline" accessible accessibilityLabel={`시작 자산 ${baseline}`} style={styles.row}>
            <Text style={styles.label}>시작 자산</Text>
            <Text style={styles.value}>{baseline}</Text>
          </View>
        </DiamondCard>
      ) : null}
      {note ? <Text testID="season-entry-done-note" style={styles.note}>{note}</Text> : null}
    </DarkStage>
  );
}

const styles = StyleSheet.create({
  content: { justifyContent: 'center', paddingVertical: 24, paddingHorizontal: 20, gap: 32 },
  card: { paddingVertical: 28, paddingHorizontal: 24, gap: 24 },
  rate: { gap: 4 },
  label: { fontSize: 14, lineHeight: 21, color: STAGE.cardSub },
  figure: { lineHeight: 68, fontWeight: '900', color: STAGE.text, fontVariant: ['tabular-nums'] },
  row: {
    borderTopWidth: 1, borderTopColor: 'rgba(255, 255, 255, 0.3)', paddingTop: 18,
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: 12,
  },
  value: { fontSize: 19, lineHeight: 27, fontWeight: '700', color: STAGE.text, fontVariant: ['tabular-nums'] },
  note: { fontSize: 15, lineHeight: 22, color: STAGE.sub, textAlign: 'center' },
});
