import React, { useEffect, useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { MyStackParamList } from '../../app/navigation/types';
import { FlatList, Platform, StyleSheet, Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { getHeaderScreenContentStyle } from '../../theme/screenLayout';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { formatKstDateTime } from '../../utils/format';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { getAdminReports, REPORT_STATE_LABEL, REPORT_TARGET_LABEL, REPORT_TEXT_ERASED, type AdminReportRow } from '../../features/admin/reportAdminApi';
import ActionPressable from '../../components/common/ActionPressable';
import CTAButton from '../../components/common/CTAButton';
import RowChevron from '../../components/common/RowChevron';
import ErrorNotice from '../../components/states/ErrorNotice';
import WhaleLoader from '../../components/states/WhaleLoader';
import { AdminReportGate, ReportChips, type ReportAccess } from './AdminReportParts';

type Props = NativeStackScreenProps<MyStackParamList, 'AdminReports'>;

/**
 * 관리자 전용 콘솔 › 신고내역 관리 (2026-12-24): every filed community report,
 * newest first. Reading only: it changes no report, post, comment or
 * restriction (삭제 and 이용 제한 stay on the community screens).
 */
export default function AdminReportsScreen({ navigation }: Props) {
  return <AdminReportGate>{(access) => <ReportList access={access} navigation={navigation} />}</AdminReportGate>;
}

function ReportList({ access, navigation }: { access: ReportAccess; navigation: Props['navigation'] }) {
  const { userId, onReadError } = access;
  const query = useInfiniteQuery({
    queryKey: QUERY_KEYS.adminReports.list(userId),
    queryFn: ({ pageParam, signal }) => getAdminReports(pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextOffset ?? undefined,
  });
  const { refetch, error } = query;
  useEffect(() => onReadError(error), [error, onReadError]);
  // Back from a report: the list the server has now (new reports, a state changed since).
  useEffect(() => navigation.addListener('focus', () => { void refetch({ cancelRefetch: false }); }), [navigation, refetch]);
  const refresh = usePullToRefresh([query]);
  // A report filed while paging moves the offsets: one seen on two pages is listed once.
  const reports = useMemo(() => [...new Map(query.data?.pages.flatMap((page) => page.reports).map((report) => [report.id, report])).values()], [query.data]);
  const total = query.data?.pages.at(-1)?.total;
  return (
    <FlatList
      testID="admin-reports-screen"
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={reports}
      keyExtractor={(report) => report.id}
      refreshControl={refresh.refreshControl}
      onEndReached={() => { if (query.hasNextPage && !query.isFetching && !query.isError) void query.fetchNextPage(); }}
      onEndReachedThreshold={0.4}
      ListHeaderComponent={total === undefined ? null
        : <Text testID="admin-reports-total" style={styles.caption}>전체 {total.toLocaleString('ko-KR')}건 · 최근 신고순</Text>}
      renderItem={({ item }) => <ReportRow report={item} onOpen={() => navigation.navigate('AdminReport', { reportId: item.id })} />}
      ListEmptyComponent={query.isPending ? (
        <View style={styles.center}><WhaleLoader size={32} accessibilityLabel="신고 내역을 불러오는 중" /></View>
      ) : query.isError ? (
        <View style={styles.block}>
          <ErrorNotice testID="admin-reports-error" error={query.error} message="신고 내역을 불러오지 못했습니다." style={styles.error} />
          <CTAButton testID="admin-reports-retry" variant="neutral" label="다시 시도" onPress={() => void refetch()} />
        </View>
      ) : <Text testID="admin-reports-empty" style={styles.caption}>접수된 신고가 없습니다.</Text>}
      ListFooterComponent={query.isFetchingNextPage ? <View style={styles.center}><WhaleLoader size={28} /></View>
        : query.isFetchNextPageError ? (
          <CTAButton testID="admin-reports-more-retry" variant="neutral" label="다음 신고 다시 불러오기" onPress={() => void query.fetchNextPage()} />
        ) : null}
    />
  );
}

function ReportRow({ report, onOpen }: { report: AdminReportRow; onOpen: () => void }) {
  const time = formatKstDateTime(report.createdAt);
  const body = report.excerpt ?? REPORT_TEXT_ERASED;
  return (
    <ActionPressable testID={`admin-report-${report.id}`} accessibilityRole="button" onPress={onOpen} style={styles.row}
      accessibilityLabel={`${REPORT_TARGET_LABEL[report.targetType]} 신고, ${REPORT_STATE_LABEL[report.targetState]}. ${body}. 사유 ${report.reasonLabel}, ${time}, 누적 신고 ${report.targetReportCount}건`}>
      <View style={styles.rowText}>
        <ReportChips type={report.targetType} state={report.targetState} testID={`admin-report-${report.id}-state`} />
        <Text testID={`admin-report-${report.id}-excerpt`} numberOfLines={2} style={report.excerpt === null ? styles.erased : styles.excerpt}>{body}</Text>
        <Text testID={`admin-report-${report.id}-reason`} style={styles.reason}>{report.reasonLabel}</Text>
        <Text testID={`admin-report-${report.id}-meta`} style={styles.caption}>{time} · 누적 신고 {report.targetReportCount}건</Text>
      </View>
      <RowChevron />
    </ActionPressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: semantic.screen },
  content: { ...getHeaderScreenContentStyle(Platform.OS), gap: 0 },
  center: { paddingVertical: 24, alignItems: 'center' },
  block: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: semantic.border },
  rowText: { flex: 1, minWidth: 0, gap: 4 },
  excerpt: { fontSize: 15, lineHeight: 22, color: semantic.text },
  erased: { fontSize: 15, lineHeight: 22, color: semantic.muted },
  reason: { fontSize: 13, lineHeight: 19, fontWeight: '600', color: semantic.text },
  caption: { fontSize: 13, lineHeight: 19, color: semantic.secondary },
  error: { fontSize: 14, lineHeight: 20, color: semantic.error },
});
