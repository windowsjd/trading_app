import React from 'react';
import { mainTabHeaderTitle } from '../../components/navigation/MainTabHeaderTitle';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Platform } from '../../theme/native';
import { useReducedMotion } from '../../theme/useReducedMotion';
import { stackTransition } from './transitionPolicy';
import { stackScreenLayout } from './stackScreenLayout';

import RecordStack from './RecordStack';
import type { MyStackParamList } from './types';
import OverallScreen from '../../screens/my/OverallScreen';
import NoticesScreen from '../../screens/my/NoticesScreen';
import InquiryScreen from '../../screens/my/InquiryScreen';
import InquiryAnswerScreen from '../../screens/my/InquiryAnswerScreen';
import FriendsScreen from '../../screens/friends/FriendsScreen';
import UserSeasonSummaryScreen from '../../screens/ranking/UserSeasonSummaryScreen';
import MyScreen from '../../screens/my/MyScreen';
import RewardScreen from '../../screens/reward/RewardScreen';
import MyBadgesScreen from '../../screens/my/MyBadgesScreen';
import SettingsScreen from '../../screens/my/SettingsScreen';
import BlockedUsersScreen from '../../screens/my/BlockedUsersScreen';
import LegalDocumentScreen from '../../screens/auth/LegalDocumentScreen';
import MembershipDeletionScreen from '../../screens/my/MembershipDeletionScreen';
import AdminConsoleScreen from '../../screens/admin/AdminConsoleScreen';
import AdminNoticesScreen from '../../screens/admin/AdminNoticesScreen';
import AdminNoticeEditorScreen from '../../screens/admin/AdminNoticeEditorScreen';
import AdminReportsScreen from '../../screens/admin/AdminReportsScreen';
import AdminReportScreen from '../../screens/admin/AdminReportScreen';
import AdminChatReportScreen from '../../screens/admin/AdminChatReportScreen';

const Stack = createNativeStackNavigator<MyStackParamList>();

export default function MyStack() {
  const reducedMotion = useReducedMotion();
  return (
    <Stack.Navigator id="MyStack" initialRouteName="Overall" screenOptions={stackTransition(reducedMotion, Platform.OS)} screenLayout={stackScreenLayout}>
      <Stack.Screen
        name="Overall"
        component={OverallScreen}
        options={{ title: 'MY', headerTitle: mainTabHeaderTitle('profile') }}
      />
      <Stack.Screen name="Record" component={RecordStack} options={{ headerShown: false }} />
      <Stack.Screen
        name="Friends"
        component={FriendsScreen}
        options={{ title: '친구' }}
      />
      <Stack.Screen
        name="Notices"
        component={NoticesScreen}
        options={{ title: '공지사항' }}
      />
      <Stack.Screen
        name="Inquiry"
        component={InquiryScreen}
        options={{ title: '문의하기' }}
      />
      <Stack.Screen
        name="InquiryAnswer"
        component={InquiryAnswerScreen}
        options={{ title: '문의 답변' }}
      />
      <Stack.Screen
        name="UserSeasonSummary"
        component={UserSeasonSummaryScreen}
        options={{ title: '시즌 포트폴리오' }}
      />
      <Stack.Screen name="My" component={MyScreen} options={{ title: 'MY' }} />
      <Stack.Screen
        name="Badges"
        component={MyBadgesScreen}
        options={{ title: '내 뱃지' }}
      />
      <Stack.Screen
        name="Reward"
        component={RewardScreen}
        // The reward payout ledger; season results live on 내 뱃지 (Badges).
        options={{ title: '보상 지급 내역' }}
      />
      <Stack.Screen
        name="Settings"
        component={SettingsScreen}
        options={{ title: '설정' }}
      />
      <Stack.Screen name="BlockedUsers" component={BlockedUsersScreen} options={{ title: '차단한 사용자' }} />
      <Stack.Screen name="LegalDocument" component={LegalDocumentScreen}
        options={({ route }) => ({ title: route.params.document === 'privacy' ? '개인정보처리방침' : '이용약관' })} />
      <Stack.Screen
        name="MembershipDeletion"
        component={MembershipDeletionScreen}
        options={{ title: '회원탈퇴' }}
      />
      <Stack.Screen name="AdminConsole" component={AdminConsoleScreen} options={{ title: '관리자 전용 콘솔' }} />
      <Stack.Screen name="AdminNotices" component={AdminNoticesScreen} options={{ title: '공지사항 관리' }} />
      <Stack.Screen name="AdminNoticeEditor" component={AdminNoticeEditorScreen} options={{ title: '공지 작성' }} />
      <Stack.Screen name="AdminReports" component={AdminReportsScreen} options={{ title: '신고내역 관리' }} />
      <Stack.Screen name="AdminReport" component={AdminReportScreen} options={{ title: '신고 상세' }} />
      <Stack.Screen name="AdminChatReport" component={AdminChatReportScreen} options={{ title: '채팅 신고 상세' }} />
    </Stack.Navigator>
  );
}
