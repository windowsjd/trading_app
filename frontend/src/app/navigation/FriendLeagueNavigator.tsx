import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Platform } from '../../theme/native';
import { useAppearance } from '../../theme/appearance';
import { useReducedMotion } from '../../theme/useReducedMotion';
import { ScreenSheetHost } from '../../components/common/ScreenSheetHost';
import LeagueChatMenuScreen from '../../screens/friendLeague/LeagueChatMenuScreen';
import LeagueChatScreen from '../../screens/friendLeague/LeagueChatScreen';
import LeagueCreateScreen from '../../screens/friendLeague/LeagueCreateScreen';
import LeagueJoinScreen from '../../screens/friendLeague/LeagueJoinScreen';
import LeagueMediaScreen from '../../screens/friendLeague/LeagueMediaScreen';
import LeagueMembersScreen from '../../screens/friendLeague/LeagueMembersScreen';
import LeaguePhotoSendScreen from '../../screens/friendLeague/LeaguePhotoSendScreen';
import LeaguePhotosScreen from '../../screens/friendLeague/LeaguePhotosScreen';
import LeagueReportScreen from '../../screens/friendLeague/LeagueReportScreen';
import LeagueResultScreen from '../../screens/friendLeague/LeagueResultScreen';
import LeagueRoundsScreen from '../../screens/friendLeague/LeagueRoundsScreen';
import LeagueWinnerScreen from '../../screens/friendLeague/LeagueWinnerScreen';
import { stackScreenLayout } from './stackScreenLayout';
import { stackTransition } from './transitionPolicy';
import type { FriendLeagueStackParamList } from './types';

const Stack = createNativeStackNavigator<FriendLeagueStackParamList>();

/**
 * 친구 리그's screens over the tabs: one root route with its own stack, so the
 * tab bar is out of the way of a chat and Back closes them one by one to the
 * 리그 tab they were opened from. Each screen draws its header itself
 * (LeagueFrame); a sheet opened here covers it.
 */
export default function FriendLeagueNavigator() {
  const reducedMotion = useReducedMotion();
  const { colors } = useAppearance();
  return (
    <ScreenSheetHost>
      <Stack.Navigator id="FriendLeagueStack" screenLayout={stackScreenLayout}
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.screen }, ...stackTransition(reducedMotion, Platform.OS) }}>
        <Stack.Screen name="LeagueCreate" component={LeagueCreateScreen} />
        {/* Another invitation is another screen: a link opened over a typed code keeps nothing of it. */}
        <Stack.Screen name="LeagueJoin" component={LeagueJoinScreen} getId={({ params }) => params?.inviteId ?? params?.token ?? 'code'} />
        <Stack.Screen name="LeagueRounds" component={LeagueRoundsScreen} />
        {/* One screen per finished round: the result of another league opens over the one on screen. */}
        <Stack.Screen name="LeagueWinner" component={LeagueWinnerScreen} getId={({ params }) => params.roundId} />
        <Stack.Screen name="LeagueResult" component={LeagueResultScreen} getId={({ params }) => params.roundId} />
        {/* One room per league: a notification of another league opens its own over this one. */}
        <Stack.Screen name="LeagueChat" component={LeagueChatScreen} getId={({ params }) => params.leagueId} />
        <Stack.Screen name="LeagueChatMenu" component={LeagueChatMenuScreen} />
        <Stack.Screen name="LeagueMembers" component={LeagueMembersScreen} />
        <Stack.Screen name="LeagueMedia" component={LeagueMediaScreen} />
        <Stack.Screen name="LeaguePhotoSend" component={LeaguePhotoSendScreen} />
        <Stack.Screen name="LeaguePhotos" component={LeaguePhotosScreen} />
        <Stack.Screen name="LeagueReport" component={LeagueReportScreen} />
      </Stack.Navigator>
    </ScreenSheetHost>
  );
}
