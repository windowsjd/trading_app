import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { MyStackParamList } from '../../app/navigation/types';
import { Image, ScrollView, Text, View } from '../../theme/native';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { formatKstDateTime } from '../../utils/format';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { getApiErrorInfo } from '../../services/api/errorMapper';
import {
  CHAT_MESSAGE_STATE, CHAT_REPORT_TARGET, getChatReport, removeReportedMessage, settleChatReport, type ChatReportDetail,
} from '../../features/admin/chatReportAdminApi';
import { REPORT_TEXT_ERASED } from '../../features/admin/reportAdminApi';
import { tradeText } from '../../features/friendLeague/chat';
import CTAButton from '../../components/common/CTAButton';
import ErrorNotice from '../../components/states/ErrorNotice';
import WhaleLoader from '../../components/states/WhaleLoader';
import { AccountManageSheet } from '../community/CommunitySheets';
import { useCommunityBootstrap } from '../community/useCommunityWrite';
import { LeagueConfirm, useLast } from '../friendLeague/LeagueActions';
import { AdminReportGate, ChatReportChips, Fact, REPORT_READ_OPTIONS, reportStyles as styles, useReportRevalidation, type ReportAccess } from './AdminReportParts';

type Props = NativeStackScreenProps<MyStackParamList, 'AdminChatReport'>;
type Step = 'remove' | 'settle';
const STEPS = {
  remove: { title: '메시지를 삭제할까요?', message: '채팅방의 모든 멤버에게 “삭제된 메시지예요.”로 보이고, 되돌릴 수 없습니다. 신고는 처리 전으로 남습니다.', confirm: '삭제', run: removeReportedMessage },
  settle: { title: '처리 완료로 바꿀까요?', message: '같은 메시지의 다른 신고도 함께 처리되고, 되돌릴 수 없습니다. 삭제된 메시지의 사진 파일은 이때 지워집니다.', confirm: '처리 완료', run: settleChatReport },
} as const;

/** 신고내역 관리 › 채팅 › one report: the copy kept when it was filed, deleting the message, and settling it. */
export default function AdminChatReportScreen({ navigation, route }: Props) {
  return <AdminReportGate>{(access) => <ReportDetail access={access} navigation={navigation} reportId={route.params.reportId} />}</AdminReportGate>;
}

function ReportDetail({ access: { userId, onReadError }, navigation, reportId }: { access: ReportAccess; navigation: Props['navigation']; reportId: string }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: QUERY_KEYS.adminReports.chatDetail(userId, reportId),
    queryFn: ({ signal }) => getChatReport(reportId, signal),
    ...REPORT_READ_OPTIONS,
  });
  useReportRevalidation(navigation, query, onReadError);
  const refresh = usePullToRefresh([query]);
  const reasons = useCommunityBootstrap(userId).data?.reasons ?? [];
  const [step, setStep] = useState<Step | null>(null);
  const [managing, setManaging] = useState(false);
  const shown = useLast(step);
  const act = useMutation({
    mutationFn: (chosen: Step) => STEPS[chosen].run(reportId),
    retry: false,
    onSuccess: () => { setStep(null); void client.invalidateQueries({ queryKey: QUERY_KEYS.adminReports.all }); },
    onError: onReadError,
  });
  const ask = (chosen: Step) => { act.reset(); setStep(chosen); };
  const { data, error } = query;
  const missing = getApiErrorInfo(error).status === 404;
  const member = data?.member ?? null;
  return (
    <>
      <ScrollView testID="admin-chat-report-screen" style={styles.screen} contentContainerStyle={styles.content} refreshControl={refresh.refreshControl}>
        {data && !missing ? (
          <>
            <ReportBody detail={data} />
            <View testID="admin-chat-report-actions" style={styles.section}>
              {data.report.resolvedAt === null ? <CTAButton testID="admin-chat-report-settle" label="처리 완료" onPress={() => ask('settle')} /> : null}
              {data.report.messageState === 'active' ? <CTAButton testID="admin-chat-report-remove" variant="neutral" label="메시지 삭제" onPress={() => ask('remove')} /> : null}
              {member ? <CTAButton testID="admin-chat-report-account" variant="neutral" label={`${member.nickname} 계정 관리`} onPress={() => setManaging(true)} /> : null}
            </View>
          </>
        ) : query.isError ? (
          <View style={styles.section}>
            <ErrorNotice testID="admin-chat-report-error" error={error} style={styles.error} message={missing ? '신고 내역을 찾을 수 없습니다.' : '신고 내역을 불러오지 못했습니다.'} />
            <CTAButton testID="admin-chat-report-retry" variant="neutral" label="다시 시도" onPress={() => void query.refetch()} />
          </View>
        ) : <View style={styles.center}><WhaleLoader size={32} accessibilityLabel="신고 내역을 불러오는 중" /></View>}
      </ScrollView>
      <LeagueConfirm testID="admin-chat-report-confirm" visible={step !== null} danger={shown === 'remove'} busy={act.isPending} error={act.isError ? act.error : undefined}
        title={shown ? STEPS[shown].title : ''} message={shown ? STEPS[shown].message : ''} confirmLabel={shown ? STEPS[shown].confirm : ''}
        onClose={() => setStep(null)} onConfirm={() => { if (step) act.mutate(step); }} />
      <AccountManageSheet visible={managing} viewerId={userId} targetUserId={member?.userId ?? null} reasons={reasons} onClose={() => setManaging(false)}
        onChanged={() => { void query.refetch(); }} />
    </>
  );
}

function ReportBody({ detail: { report, member, messages, otherReports } }: { detail: ChatReportDetail }) {
  const others = report.targetReportCount - 1;
  const state = report.messageState && CHAT_MESSAGE_STATE[report.messageState];
  return (
    <>
      <View testID="admin-chat-report-info" style={styles.section}>
        <Text accessibilityRole="header" style={styles.title}>신고 정보</Text>
        <ChatReportChips report={report} testID="admin-chat-report-state" />
        <Fact label="신고 대상" value={`${CHAT_REPORT_TARGET[report.target]}${state ? ` (현재 ${state})` : ''}`} />
        <Fact label="신고된 사람" value={`${report.nickname}${!member ? ' (탈퇴한 계정)' : member.nickname === report.nickname ? '' : ` (지금 닉네임 ${member.nickname})`}`} />
        <Fact label="리그" value={report.leagueName} />
        <Fact label="신고 사유" value={report.reasonLabel} />
        <Fact label="상세 사유" value={report.note ?? '입력한 내용이 없습니다.'} />
        <Fact label="신고 시각" value={formatKstDateTime(report.createdAt)} />
        {report.resolvedAt ? <Fact label="처리 시각" value={formatKstDateTime(report.resolvedAt)} /> : null}
        <Fact label="누적 신고" value={`${report.targetReportCount}건`} />
      </View>
      <View testID="admin-chat-report-messages" style={styles.section}>
        <Text accessibilityRole="header" style={styles.title}>{report.target === 'member' ? '신고할 때의 최근 메시지' : '신고할 때의 내용'}</Text>
        {messages.map((message, index) => (
          <View key={`${message.sentAt}-${index}`} style={styles.other}>
            {message.trade ? <Text style={styles.body}>{tradeText(message.trade)}</Text> : null}
            {message.body ? <Text style={styles.body}>{message.body}</Text> : null}
            {message.photos.map((photo, position) => (
              <Image key={photo.url} testID={`admin-chat-report-photo-${position}`} source={{ uri: photo.url }} accessibilityLabel={`신고된 사진 ${position + 1}`}
                resizeMode="contain" style={[styles.photo, { aspectRatio: photo.width / photo.height }]} />
            ))}
            {message.photos.length < message.photoCount ? <Text style={styles.caption}>사진 {message.photoCount - message.photos.length}장은 지워져서 볼 수 없습니다.</Text> : null}
            <Text style={styles.caption}>{formatKstDateTime(message.sentAt)}</Text>
          </View>
        ))}
        {messages.length ? null : (
          <Text style={styles.erased}>{report.target === 'member' ? '신고할 때 볼 수 있는 메시지가 없었거나, 보관 기간이 지났습니다.' : REPORT_TEXT_ERASED}</Text>
        )}
      </View>
      <View testID="admin-chat-report-others" style={styles.section}>
        <Text accessibilityRole="header" style={styles.title}>같은 {CHAT_REPORT_TARGET[report.target]}의 다른 신고 {others}건</Text>
        {otherReports.map((other) => (
          <View key={other.id} style={styles.other}>
            <Text style={styles.reason}>{other.reasonLabel}{other.resolvedAt ? ' · 처리 완료' : ''}</Text>
            {other.note ? <Text style={styles.body}>{other.note}</Text> : null}
            <Text style={styles.caption}>{formatKstDateTime(other.createdAt)}</Text>
          </View>
        ))}
        {others > otherReports.length ? <Text style={styles.caption}>최근 {otherReports.length}건만 표시합니다.</Text> : null}
      </View>
    </>
  );
}
