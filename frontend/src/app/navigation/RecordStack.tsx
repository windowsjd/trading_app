import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Platform } from '../../theme/native';
import { useReducedMotion } from '../../theme/useReducedMotion';
import { stackTransition } from './transitionPolicy';
import { stackScreenLayout } from './stackScreenLayout';

import type { RecordStackParamList } from './types';
import RecordModesScreen from '../../screens/record/RecordModesScreen';
import RecordSeasonDetailScreen from '../../screens/record/RecordSeasonDetailScreen';
import RecordProfitAnalysisScreen from '../../screens/record/RecordProfitAnalysisScreen';

const Stack = createNativeStackNavigator<RecordStackParamList>();

export default function RecordStack() {
  const reducedMotion = useReducedMotion();
  return (
    <Stack.Navigator id="RecordStack" screenOptions={stackTransition(reducedMotion, Platform.OS)} screenLayout={stackScreenLayout}>
      <Stack.Screen
        name="RecordSeasonList"
        component={RecordModesScreen}
        options={{ title: '전적' }}
      />
      <Stack.Screen
        name="RecordSeasonDetail"
        component={RecordSeasonDetailScreen}
        options={{ title: '시즌 상세' }}
      />
      <Stack.Screen
        name="RecordProfitAnalysis"
        component={RecordProfitAnalysisScreen}
        options={{ title: '수익 분석' }}
      />
    </Stack.Navigator>
  );
}
