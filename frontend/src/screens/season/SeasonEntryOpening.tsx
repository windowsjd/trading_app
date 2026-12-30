import React from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from '../../theme/native';
import WhaleLoader from '../../components/states/WhaleLoader';
import type { GeneralSeasonDto, GeneralSeasonPreviousDto, GeneralSeasonResultDto } from '../../features/generalSeason/api';
import { getRecordFinancialDisplay } from '../../features/record/financialDisplay';
import { FINAL_RANKING_NOT_QUALIFIED_LABEL } from '../../features/record/seasonFinalResult';
import { getSeasonLastDay, getShortSeasonPeriod } from '../../features/season/seasonPeriod';
import { formatFixedSignedPercent, formatKrwDecimal } from '../../utils/format';
import { getHomeTier } from '../home/tierPresentation';
import { COLUMN, DarkStage, EmblemArt, EntryButton, EntryHeader, STAGE, StageTitle, WhaleArt } from './entryStage';
import { fitTitle, withSubject } from './entryText';

/**
 * `result` (07): my final result of the season before; `untouched` (09): there
 * is nothing to choose between; `plain` (01): everyone else; `reading`: which
 * of the last two is not known yet, so neither's words are shown.
 */
export type OpeningKind = 'reading' | 'plain' | 'untouched' | 'result';

/** The opening of 새 시즌 참여. It confirms nothing: ✕ leaves, the button goes on. */
export default function SeasonEntryOpening({ kind, season, previous, onClose, onNext }: {
  kind: OpeningKind;
  season: GeneralSeasonDto;
  previous: GeneralSeasonPreviousDto | null;
  onClose: () => void;
  onNext: () => void;
}) {
  const period = getShortSeasonPeriod(season);
  const lastDay = getSeasonLastDay(season);
  const result = kind === 'result' ? previous?.result : null;
  return (
    <DarkStage testID="season-entry-opening" header={<EntryHeader kind="close" tone="stage" onPress={onClose} />}
      footer={kind === 'reading'
        ? <View testID="season-entry-reading" style={styles.reading}><WhaleLoader size={28} tone="onAction" /></View>
        : <EntryButton label={kind === 'untouched' ? '다음' : '시작 방법 선택하기'} onPress={onNext} />}>
      <View style={styles.season}>
        <StageTitle testID="season-entry-name" text={season.name} max={72} lineHeight={80 / 72} tracking={0.042} />
        {period ? <Text testID="season-entry-period" accessibilityLabel={period.spoken} style={styles.period}>{period.text}</Text> : null}
      </View>
      {result ? <PreviousResult result={result} /> : (
        <>
          <WhaleArt />
          <View style={styles.body}>
            {kind === 'reading' ? null : (
              <>
                <Text testID="season-entry-headline" style={styles.headline}>
                  {kind === 'untouched' ? `${withSubject(season.name)} 진행 중이에요.` : '새 시즌이 시작됐어요.'}
                </Text>
                <Text style={styles.text}>
                  {kind === 'untouched'
                    ? `${lastDay ? `${lastDay}까지 ` : ''}가상 투자 수익률로\n순위를 겨뤄요.`
                    : '시작 방법을 선택하면 순위에 포함되고,\n새로 거래할 수 있어요.'}
                </Text>
                {previous?.state === 'settling' ? (
                  <Text testID="season-entry-previous-settling" style={styles.settling}>
                    지난 시즌 결과는 집계 중이에요. 지금 시작해도 결과는 그대로 남아요.
                  </Text>
                ) : null}
              </>
            )}
          </View>
        </>
      )}
    </DarkStage>
  );
}

/** The season before, as settled: what the server has, and nothing in place of what it does not. */
function PreviousResult({ result }: { result: GeneralSeasonResultDto }) {
  const { width, fontScale } = useWindowDimensions();
  const inner = Math.min(width, COLUMN) - 48;
  // A stage of its own: the emblem's art is the same in both appearances.
  const tier = result.rank === null ? null : getHomeTier(result.tier, 'dark');
  const standing = tier ? `${tier.name} ${formatKrwDecimal(String(result.rank))}위`
    : result.finalQualified === false ? FINAL_RANKING_NOT_QUALIFIED_LABEL : null;
  const figures = [
    ['시즌 수익률', formatFixedSignedPercent(result.returnRate)],
    ['최종 자산', getRecordFinancialDisplay(result.totalAssetKrw, 'money', false).text],
  ].filter(([, value]) => value !== '-');
  return (
    <>
      <View style={styles.spacer} />
      {tier ? <EmblemArt tier={tier.id} /> : <WhaleArt capped />}
      <View testID="season-entry-previous" style={styles.result}>
        <Text style={styles.resultName}>{result.season.name} 최종 결과</Text>
        {standing ? <Text testID="season-entry-previous-rank" style={[styles.rank, fitTitle(standing, { width: inner, fontScale, max: 36, min: 18 })]}>{standing}</Text> : null}
        <View style={styles.figures}>
          {figures.map(([label, value]) => (
            <View key={label} accessible accessibilityLabel={`${label} ${value}`} style={styles.figure}>
              <Text style={styles.figureLabel}>{label}</Text>
              <Text style={[styles.figureValue, fitTitle(value, { width: inner / 2 - 8, fontScale, max: 21, min: 12, tracking: 0.014 })]}>{value}</Text>
            </View>
          ))}
        </View>
      </View>
      <View style={styles.spacer} />
    </>
  );
}

const styles = StyleSheet.create({
  season: { paddingTop: 12, paddingHorizontal: 24, gap: 6, alignItems: 'center' },
  period: { fontSize: 15, lineHeight: 22, fontWeight: '500', color: STAGE.sub, textAlign: 'center', fontVariant: ['tabular-nums'] },
  // The same height for either's words, so the whale stays where it is once they are known.
  body: { minHeight: 88, marginHorizontal: 24, marginBottom: 28, gap: 8 },
  headline: { fontSize: 24, lineHeight: 34, fontWeight: '700', color: STAGE.text, textAlign: 'center' },
  text: { fontSize: 15, lineHeight: 23, color: STAGE.sub, textAlign: 'center' },
  settling: { fontSize: 13, lineHeight: 19, color: STAGE.sub, textAlign: 'center' },
  reading: { minHeight: 54, alignItems: 'center', justifyContent: 'center' },
  spacer: { flexGrow: 1 },
  result: { paddingHorizontal: 24, paddingTop: 24, paddingBottom: 20, alignItems: 'center' },
  resultName: { fontSize: 16, lineHeight: 24, fontWeight: '500', color: STAGE.sub, textAlign: 'center' },
  rank: { marginTop: 2, lineHeight: 48, fontWeight: '900', color: STAGE.text, textAlign: 'center', fontVariant: ['tabular-nums'] },
  figures: { marginTop: 28, alignSelf: 'stretch', flexDirection: 'row', justifyContent: 'center' },
  figure: { flex: 1, minWidth: 0, gap: 4, alignItems: 'center' },
  figureLabel: { fontSize: 15, lineHeight: 22, color: STAGE.sub, textAlign: 'center' },
  figureValue: { lineHeight: 30, fontWeight: '700', color: STAGE.text, textAlign: 'center', fontVariant: ['tabular-nums'] },
});
