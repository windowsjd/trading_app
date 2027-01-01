import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Platform } from '../../theme/native';
import { useReducedMotion } from '../../theme/useReducedMotion';
import { stackTransition } from './transitionPolicy';
import { stackScreenLayout } from './stackScreenLayout';
import { returnToEntryTab } from './marketTabEntry';
import { postDetailId, postDetailOptions } from './communityPostEntry';
import { leagueSections, openLeagueSection } from './leagueSections';

import type { RankingStackParamList } from './types';
import LeagueSectionTabs from '../../components/navigation/LeagueSectionTabs';
import LeagueScreen from '../../screens/ranking/LeagueScreen';
import UserSeasonSummaryScreen from '../../screens/ranking/UserSeasonSummaryScreen';
import PostDetailScreen from '../../screens/community/PostDetailScreen';
import PostComposeScreen from '../../screens/community/PostComposeScreen';

const Stack = createNativeStackNavigator<RankingStackParamList>();
const OWN = leagueSections('season', false);

/**
 * 리그 (season mode). The root's header shows the 랭킹 | 친구 리그 | 커뮤니티
 * text tabs at the left (both platforms) instead of a title; the section is a route param,
 * so a pushed post, composer or 유저 시즌 요약 returns to the same section, and
 * Home's community card opens `section: 'community'` directly — or, for a
 * post it shows, that post (back returns to Home, as in CommunityStack).
 */
export default function RankingStack() {
  const reducedMotion = useReducedMotion();
  return (
    <Stack.Navigator id="RankingStack" screenOptions={stackTransition(reducedMotion, Platform.OS)} screenLayout={stackScreenLayout}
      screenListeners={returnToEntryTab}>
      <Stack.Screen
        name="Ranking"
        component={LeagueScreen}
        options={({ route, navigation }) => ({
          title: '리그',
          headerTitle: () => null,
          headerLeft: () => (
            <LeagueSectionTabs sections={OWN.sections} section={openLeagueSection(route.params?.section, OWN)}
              onChange={(section) => navigation.setParams({ section })} />
          ),
        })}
      />
      <Stack.Screen
        name="UserSeasonSummary"
        component={UserSeasonSummaryScreen}
        options={{ title: '유저 시즌 요약' }}
      />
      <Stack.Screen name="PostDetail" component={PostDetailScreen} getId={postDetailId}
        options={({ route }) => postDetailOptions(route.params)} />
      <Stack.Screen name="PostCompose" component={PostComposeScreen}
        options={({ theme }) => ({ title: '글쓰기', headerTitleStyle: theme.fonts.heavy })} />
    </Stack.Navigator>
  );
}
