import React from 'react';
import { useQuery } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { MyStackParamList } from '../../app/navigation/types';
import { Image, Platform, ScrollView, StyleSheet, Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { getHeaderScreenContentStyle } from '../../theme/screenLayout';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { formatKstDateTime } from '../../utils/format';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { getApiErrorInfo } from '../../services/api/errorMapper';
import { COMMUNITY_POST_CATEGORIES } from '../../features/community/api';
import { getAdminReport, REPORT_STATE_LABEL, REPORT_TARGET_LABEL, REPORT_TEXT_ERASED, type AdminReportDetail } from '../../features/admin/reportAdminApi';
import CTAButton from '../../components/common/CTAButton';
import ErrorNotice from '../../components/states/ErrorNotice';
import WhaleLoader from '../../components/states/WhaleLoader';
import { AdminReportGate, REPORT_READ_OPTIONS, ReportChips, useReportRevalidation, type ReportAccess } from './AdminReportParts';

type Props = NativeStackScreenProps<MyStackParamList, 'AdminReport'>;

/** 신고내역 관리 › one report: why it was filed, the reported text, and the target's other reports. */
export default function AdminReportScreen({ navigation, route }: Props) {
  return <AdminReportGate>{(access) => <ReportDetail access={access} navigation={navigation} reportId={route.params.reportId} />}</AdminReportGate>;
}

function ReportDetail({ access, navigation, reportId }: { access: ReportAccess; navigation: Props['navigation']; reportId: string }) {
  const { userId, onReadError } = access;
  const query = useQuery({
    queryKey: QUERY_KEYS.adminReports.detail(userId, reportId),
    queryFn: ({ signal }) => getAdminReport(reportId, signal),
    ...REPORT_READ_OPTIONS,
  });
  const { error, refetch } = query;
  useReportRevalidation(navigation, query, onReadError);
  const refresh = usePullToRefresh([query]);
  // A report the server no longer has is not kept on screen either.
  const missing = getApiErrorInfo(error).status === 404;
  const failure = missing ? '신고 내역을 찾을 수 없습니다.' : '신고 내역을 불러오지 못했습니다.';
  return (
    <ScrollView testID="admin-report-screen" style={styles.screen} contentContainerStyle={styles.content} refreshControl={refresh.refreshControl}>
      {query.data && !missing ? <ReportBody detail={query.data} /> : query.isError ? (
        <View style={styles.section}>
          <ErrorNotice testID="admin-report-error" error={error} style={styles.error} message={failure} />
          <CTAButton testID="admin-report-retry" variant="neutral" label="다시 시도" onPress={() => void refetch()} />
        </View>
      ) : <View style={styles.center}><WhaleLoader size={32} accessibilityLabel="신고 내역을 불러오는 중" /></View>}
    </ScrollView>
  );
}

function ReportBody({ detail: { report, post, comment, otherReports } }: { detail: AdminReportDetail }) {
  const target = REPORT_TARGET_LABEL[report.targetType];
  const others = report.targetReportCount - 1;
  return (
    <>
      <View testID="admin-report-info" style={styles.section}>
        <Text accessibilityRole="header" style={styles.title}>신고 정보</Text>
        <Fact label="신고 대상" value={`${target} (현재 ${REPORT_STATE_LABEL[report.targetState]})`} />
        <Fact label="신고 사유" value={report.reasonLabel} />
        <Fact label="상세 사유" value={report.note ?? '입력한 내용이 없습니다.'} />
        <Fact label="신고 시각" value={formatKstDateTime(report.createdAt)} />
        <Fact label="누적 신고" value={`${report.targetReportCount}건`} />
      </View>
      {comment ? (
        <Content testID="admin-report-comment" title="신고된 댓글" state={comment.state} createdAt={comment.createdAt} body={comment.body} />
      ) : null}
      <Content testID="admin-report-post" title={comment ? '댓글이 달린 게시글' : '신고된 게시글'} state={post.state} createdAt={post.createdAt} body={post.body}
        category={COMMUNITY_POST_CATEGORIES.find((category) => category.key === post.category)?.label}>
        {post.photos.map((photo, index) => (
          <Image key={photo.url} testID={`admin-report-photo-${index}`} source={{ uri: photo.url }} accessibilityLabel={`첨부 사진 ${index + 1}`}
            resizeMode="contain" style={[styles.photo, { aspectRatio: photo.width / photo.height }]} />
        ))}
        {post.photos.length < post.photoCount ? (
          <Text testID="admin-report-photos-gone" style={styles.caption}>첨부 사진 {post.photoCount - post.photos.length}장은 볼 수 없습니다.{post.state === 'deleted' ? ' 삭제된 글의 사진 파일은 보관하지 않습니다.' : ''}</Text>
        ) : null}
      </Content>
      <View testID="admin-report-others" style={styles.section}>
        <Text accessibilityRole="header" style={styles.title}>같은 {target}의 다른 신고 {others}건</Text>
        {otherReports.map((other) => (
          <View key={other.id} testID={`admin-report-other-${other.id}`} style={styles.other}>
            <Text style={styles.reason}>{other.reasonLabel}</Text>
            {other.note ? <Text style={styles.body}>{other.note}</Text> : null}
            <Text style={styles.caption}>{formatKstDateTime(other.createdAt)}</Text>
          </View>
        ))}
        {others > otherReports.length ? <Text style={styles.caption}>최근 {otherReports.length}건만 표시합니다.</Text> : null}
      </View>
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue}>{value}</Text>
    </View>
  );
}

function Content({ testID, title, state, createdAt, body, category, children }: {
  testID: string; title: string; state: AdminReportDetail['post']['state']; createdAt: string; body: string | null; category?: string; children?: React.ReactNode;
}) {
  return (
    <View testID={testID} style={styles.section}>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      <ReportChips state={state} testID={`${testID}-state`} />
      <Text testID={`${testID}-body`} style={body ? styles.body : styles.erased}>{body || REPORT_TEXT_ERASED}</Text>
      {children}
      <Text style={styles.caption}>{category ? `${category} · ` : ''}작성 {formatKstDateTime(createdAt)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: semantic.screen },
  content: { ...getHeaderScreenContentStyle(Platform.OS), gap: 24 },
  center: { paddingVertical: 24, alignItems: 'center' },
  section: { gap: 8 },
  title: { fontSize: 17, lineHeight: 25, fontWeight: '700', color: semantic.text },
  // Label over value only when large text leaves no room beside it.
  fact: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2 },
  factLabel: { flexBasis: 72, flexShrink: 0, fontSize: 14, lineHeight: 21, color: semantic.secondary },
  factValue: { flexGrow: 1, flexShrink: 1, flexBasis: 160, minWidth: 0, fontSize: 14, lineHeight: 21, color: semantic.text },
  body: { fontSize: 15, lineHeight: 23, color: semantic.text },
  erased: { fontSize: 15, lineHeight: 23, color: semantic.muted },
  reason: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: semantic.text },
  caption: { fontSize: 13, lineHeight: 19, color: semantic.secondary },
  other: { gap: 2, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: semantic.border },
  photo: { width: '100%', maxHeight: 420, borderRadius: 10, backgroundColor: semantic.raised },
  error: { fontSize: 14, lineHeight: 20, color: semantic.error },
});
