import React, { useState } from 'react';
import { StyleSheet, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import type { RecordSeasonListScreenProps } from '../../app/navigation/types';
import SegmentedControl from '../../components/common/SegmentedControl';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import { useGeneralSeason, useGeneralSeasonResults } from '../../features/generalSeason/useGeneralSeason';
import GeneralSeasonResultsView from './GeneralSeasonResultsView';
import RecordSeasonListScreen from './RecordSeasonListScreen';

type RecordMode = 'season' | 'general';

/**
 * 전적. Season mode's records and the general account's settled seasons are
 * two lists, never one: the switch appears once the member has a general
 * season to look at, and opens on the selected account's own mode. Until then
 * the screen is season mode's records alone, as before.
 */
export default function RecordModesScreen(props: RecordSeasonListScreenProps) {
  const { selectedAccount } = useTradingAccount();
  const { league } = useGeneralSeason();
  const { data } = useGeneralSeasonResults();
  const [picked, setPicked] = useState<RecordMode | null>(null);
  if (!league && !data?.results.length && !data?.settling.length) return <RecordSeasonListScreen {...props} />;
  const mode = picked ?? (selectedAccount?.mode === 'general' ? 'general' : 'season');
  return (
    <View style={styles.screen}>
      <SegmentedControl testID="record-mode" accessibilityLabel="전적 구분" value={mode} onChange={setPicked} style={styles.modes}
        options={[
          { key: 'season', label: '시즌모드', testID: 'record-mode-season' },
          { key: 'general', label: '일반모드', testID: 'record-mode-general' },
        ]} />
      <View style={styles.list}>{mode === 'general' ? <GeneralSeasonResultsView /> : <RecordSeasonListScreen {...props} />}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: semantic.screen },
  modes: { marginHorizontal: 16, marginTop: 12 },
  list: { flex: 1 },
});
