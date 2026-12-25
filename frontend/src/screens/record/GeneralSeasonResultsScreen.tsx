import React from 'react';
import { StyleSheet, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import GeneralSeasonResultsView from './GeneralSeasonResultsView';

/** 지난 시즌 결과, opened from the general season's ranking. MY › 전적 shows the same list. */
export default function GeneralSeasonResultsScreen() {
  return <View style={styles.screen}><GeneralSeasonResultsView /></View>;
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: semantic.screen } });
