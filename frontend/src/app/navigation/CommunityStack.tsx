import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Platform } from '../../theme/native';
import { useReducedMotion } from '../../theme/useReducedMotion';
import { stackTransition } from './transitionPolicy';
import { stackScreenLayout } from './stackScreenLayout';
import { returnToEntryTab } from './marketTabEntry';
import { postDetailId, postDetailOptions } from './communityPostEntry';
import { openLeagueSection } from './leagueSections';
import { useLeagueSections } from './useLeagueSections';

import type { CommunityStackParamList } from './types';
import LeagueSectionTabs from '../../components/navigation/LeagueSectionTabs';
import CommunityScreen from '../../screens/community/CommunityScreen';
import PostDetailScreen from '../../screens/community/PostDetailScreen';
import PostComposeScreen from '../../screens/community/PostComposeScreen';
import GeneralSeasonResultsScreen from '../../screens/record/GeneralSeasonResultsScreen';
import UserSeasonSummaryScreen from '../../screens/ranking/UserSeasonSummaryScreen';

const Stack = createNativeStackNavigator<CommunityStackParamList>();

/**
 * 리그 (초보·일반 모드), season or not: the header of season mode's
 * (RankingStack), 랭킹 | 친구 리그 | 커뮤니티 — a beginner account has no
 * 랭킹 (leagueSections). The post screens and 유저 시즌 요약 are the same
 * components and titles as in season mode's stack; 유저 시즌 요약 pops back
 * to the section it was opened from. A post Home's card opened (`returnTab`)
 * goes back to Home, its back button the arrow alone (2026-11-07 (3), as the
 * Market tab's cross-tab details). Past seasons are in MY › 전적.
 */
export default function CommunityStack() {
  const reducedMotion = useReducedMotion();
  const own = useLeagueSections();
  return (
    <Stack.Navigator id="CommunityStack" screenOptions={stackTransition(reducedMotion, Platform.OS)} screenLayout={stackScreenLayout}
      screenListeners={returnToEntryTab}>
      <Stack.Screen
        name="Community"
        component={CommunityScreen}
        options={({ route, navigation }) => ({
          title: '리그',
          headerTitle: () => null,
          headerLeft: () => (
            <LeagueSectionTabs sections={own.sections} section={openLeagueSection(route.params?.section, own)}
              onChange={(section) => navigation.setParams({ section })} />
          ),
        })}
      />
      <Stack.Screen name="PostDetail" component={PostDetailScreen} getId={postDetailId}
        options={({ route }) => postDetailOptions(route.params)} />
      {/* 글쓰기 takes the heavy theme font (bolder, same size); its left is the native back. */}
      <Stack.Screen name="PostCompose" component={PostComposeScreen}
        options={({ theme }) => ({ title: '글쓰기', headerTitleStyle: theme.fonts.heavy })} />
      <Stack.Screen
        name="UserSeasonSummary"
        component={UserSeasonSummaryScreen}
        options={{ title: '유저 시즌 요약' }}
      />
      <Stack.Screen name="GeneralSeasonResults" component={GeneralSeasonResultsScreen} options={{ title: '지난 시즌 결과' }} />
    </Stack.Navigator>
  );
}
