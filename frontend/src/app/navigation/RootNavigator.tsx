import React from 'react';
import SeasonAccountHistoryScreen from '../../screens/record/SeasonAccountHistoryScreen';
import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { useAppearance } from '../../theme/appearance';
import { useReducedMotion } from '../../theme/useReducedMotion';
import { chartTransition, rootTransition, stackTransition } from './transitionPolicy';
import { stackScreenLayout } from './stackScreenLayout';
import { Platform } from '../../theme/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import type { RootStackParamList } from './types';
import { rootNavigationRef } from './navigationRef';
import { questNavigationRouter } from '../../features/quest/questNavigationGuard';
import AssetChartScreen from '../../screens/asset/AssetChartScreen';
import FuturesChartScreen from '../../screens/futures/FuturesChartScreen';
import TradeHistoryScreen from '../../screens/history/TradeHistoryScreen';
import OrderFailureScreen from '../../screens/history/OrderFailureScreen';
import AuthStack from './AuthStack';
import MainTabs from './MainTabs';
import SplashScreen from '../../screens/auth/SplashScreen';
import ModeSelectionScreen from '../../screens/entry/ModeSelectionScreen';
import SeasonJoinScreen from '../../screens/season/SeasonJoinScreen';
import SeasonFinalResultScreen from '../../screens/season/SeasonFinalResultScreen';
import GeneralSeasonEntryScreen from '../../screens/season/GeneralSeasonEntryScreen';
import FriendLeagueNavigator from './FriendLeagueNavigator';
import ScreenErrorBoundary from '../../components/states/ScreenErrorBoundary';
import OrderFillNotifier from '../../features/order/OrderFillNotifier';
import FriendRequestNotifier from '../../features/friends/FriendRequestNotifier';
import PushNotificationsHost from '../../features/notifications/PushNotificationsHost';
import InviteLinkHost from '../../features/friendLeague/InviteLinkHost';
import AdMeasurementHost from '../../features/adMeasurement/AdMeasurementHost';
import AndroidExitConfirm from './AndroidExitConfirm';

const Stack = createNativeStackNavigator<RootStackParamList>();

// Root pushes keep the error boundary and gain the web push cue.
const pushedRootLayout = (props: Parameters<typeof stackScreenLayout>[0]) => (
  <ScreenErrorBoundary>{stackScreenLayout(props)}</ScreenErrorBoundary>
);

export default function RootNavigator() {
  const { mode, colors } = useAppearance();
  const reducedMotion = useReducedMotion();
  const navigationTheme = {
    ...(mode === 'dark' ? DarkTheme : DefaultTheme),
    colors: {
      ...(mode === 'dark' ? DarkTheme.colors : DefaultTheme.colors),
      primary: colors.text,
      background: colors.screen,
      card: colors.surface,
      text: colors.text,
      border: colors.border,
    },
  };
  return (
    <NavigationContainer ref={rootNavigationRef} theme={navigationTheme}>
      <Stack.Navigator
        id="RootStack"
        initialRouteName="Splash"
        // An active beginner quest holds pushes over the tabs (history, chart);
        // sign-in and account entry always pass.
        UNSTABLE_router={questNavigationRouter}
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.screen }, ...rootTransition(reducedMotion, Platform.OS) }}
        // Keep navigation and session/account providers alive during a render
        // failure. Retrying remounts only this root screen (MainTabs opens Home).
        screenLayout={({ children }) => (
          <ScreenErrorBoundary>{children}</ScreenErrorBoundary>
        )}
      >
        <Stack.Screen name="Splash" component={SplashScreen} />
        <Stack.Screen name="AuthStack" component={AuthStack} />
        <Stack.Screen name="ModeSelection" component={ModeSelectionScreen} />
        <Stack.Screen name="MainTabs" component={MainTabs} />
        <Stack.Screen name="TradeHistory" component={TradeHistoryScreen} layout={pushedRootLayout} options={{
          ...stackTransition(reducedMotion, Platform.OS),
          headerShown: true,
          title: '거래 내역',
          headerStyle: { backgroundColor: colors.surface },
          headerTintColor: colors.text,
        }} />
        <Stack.Screen name="OrderFailure" component={OrderFailureScreen} layout={pushedRootLayout} options={{
          ...stackTransition(reducedMotion, Platform.OS),
          headerShown: true,
          title: '주문 실패·만료',
          headerStyle: { backgroundColor: colors.surface },
          headerTintColor: colors.text,
        }} />
        <Stack.Screen name="SeasonAccountHistory" component={SeasonAccountHistoryScreen} options={{ headerShown: true, title: '지난 시즌 보유자산·지갑 기록' }} />
        <Stack.Screen name="SeasonJoin" component={SeasonJoinScreen} layout={pushedRootLayout} options={stackTransition(reducedMotion, Platform.OS)} />
        <Stack.Screen name="SeasonFinalResult" component={SeasonFinalResultScreen} layout={pushedRootLayout} options={{
          ...stackTransition(reducedMotion, Platform.OS),
          headerShown: true,
          title: '시즌최종결과',
          headerStyle: { backgroundColor: colors.surface },
          headerTintColor: colors.text,
        }} />
        <Stack.Screen name="GeneralSeasonEntry" component={GeneralSeasonEntryScreen} layout={pushedRootLayout} options={{
          ...stackTransition(reducedMotion, Platform.OS),
          // Its own steps have their own ✕ and back; it opens dark in either appearance.
          contentStyle: { backgroundColor: '#050d24' },
        }} />
        {/* Its screens draw their own header, under which their sheets open. */}
        <Stack.Screen name="FriendLeague" component={FriendLeagueNavigator} layout={pushedRootLayout} options={stackTransition(reducedMotion, Platform.OS)} />
        <Stack.Screen name="AssetChart" component={AssetChartScreen} options={chartTransition(reducedMotion, Platform.OS)} />
        <Stack.Screen name="FuturesChart" component={FuturesChartScreen} options={chartTransition(reducedMotion, Platform.OS)} />
      </Stack.Navigator>
      {/* Real-fill banner over every tab and pushed screen; it watches the
          signed-in user's accounts only and draws nothing otherwise. */}
      <OrderFillNotifier />
      {/* New friend requests while the app is in use (no push needed); the
          same top place as the fill banner, one at a time. */}
      <FriendRequestNotifier />
      {/* Push permission (first launch, before sign-in), device registration
          after sign-in, and tap routing. Draws nothing; no-op on web. */}
      <PushNotificationsHost />
      {/* 친구 리그 초대 링크 that open the app: 05, once someone is signed in. */}
      <InviteLinkHost />
      {/* Android: the Back that would leave the app asks first. Draws nothing. */}
      <AndroidExitConfirm />
      {/* 광고 성과 측정 (Meta): the device's choice applied at start, the one-time
          question after the splash and 설정's sheet, over every screen. Nothing
          reaches Meta without that consent (and on iOS 앱 추적 허용). */}
      <AdMeasurementHost />
    </NavigationContainer>
  );
}
