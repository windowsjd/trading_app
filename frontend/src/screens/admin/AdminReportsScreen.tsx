import React, { useMemo, useState } from 'react';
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
import { CHAT_REPORT_TARGET, getChatReports, type ChatReportRow } from '../../features/admin/chatReportAdminApi';
import { tradeText } from '../../features/friendLeague/chat';
import ActionPressable from '../../components/common/ActionPressable';
import CTAButton from '../../components/common/CTAButton';
import RowChevron from '../../components/common/RowChevron';
import SegmentedControl from '../../components/common/SegmentedControl';
import ErrorNotice from '../../components/states/ErrorNotice';
import WhaleLoader from '../../components/states/WhaleLoader';
import { AdminReportGate, ChatReportChips, REPORT_READ_OPTIONS, ReportChips, useReportRevalidation, type ReportAccess } from './AdminReportParts';

type Props = NativeStackScreenProps<MyStackParamList, 'AdminReports'>;

const SOURCES = [
  { key: 'community', label: '커뮤니티', testID: 'admin-reports-source-community' },
  { key: 'chat', label: '채팅', testID: 'admin-reports-source-chat' },
] as const;
type ListProps = { access: ReportAccess; navigation: Props['navigation'] };

/**
 * 관리자 전용 콘솔 › 신고내역 관리 (2026-12-24): every filed report. 커뮤니티
 * is reading only: it changes no report, post, comment or restriction (삭제
 * and 이용 제한 stay on the community screens). A 채팅 report is settled on its
 * own screen, where the reported message can be deleted as well.
 */
export default function AdminReportsScreen({ navigation }: Props) {
  const [source, setSource] = useState<(typeof SOURCES)[number]['key']>('community');
  return (
    <AdminReportGate>
      {(access) => (
        <View style={styles.screen}>
          <View style={styles.sources}>
            <SegmentedControl testID="admin-reports-source" accessibilityLabel="신고 종류" value={source} onChange={setSource} options={SOURCES} />
          </View>
          {source === 'community' ? <ReportList access={access} navigation={navigation} /> : <ChatReportList access={access} navigation={navigation} />}
        </View>
      )}
    </AdminReportGate>
  );
}

function ReportList({ access, navigation }: ListProps) {
  const { userId, onReadError } = access;
  const query = useInfiniteQuery({
    queryKey: QUERY_KEYS.adminReports.list(userId),
    queryFn: ({ pageParam, signal }) => getAdminReports(pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextOffset ?? undefined,
    ...REPORT_READ_OPTIONS,
  });
  const { refetch } = query;
  // Back from a report: the list the server has now (new reports, a state changed since).
  useReportRevalidation(navigation, query, onReadError);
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

/** Reports from the league chats: those nobody settled yet first, each group newest first. */
function ChatReportList({ access: { userId, onReadError }, navigation }: ListProps) {
  const query = useInfiniteQuery({
    queryKey: QUERY_KEYS.adminReports.chatList(userId),
    queryFn: ({ pageParam, signal }) => getChatReports(pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextOffset ?? undefined,
    ...REPORT_READ_OPTIONS,
  });
  useReportRevalidation(navigation, query, onReadError);
  const refresh = usePullToRefresh([query]);
  const reports = useMemo(() => [...new Map(query.data?.pages.flatMap((page) => page.reports).map((report) => [report.id, report])).values()], [query.data]);
  const open = query.data?.pages.at(-1)?.openCount;
  return (
    <FlatList
      testID="admin-chat-reports-screen"
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={reports}
      keyExtractor={(report) => report.id}
      refreshControl={refresh.refreshControl}
      onEndReached={() => { if (query.hasNextPage && !query.isFetching && !query.isError) void query.fetchNextPage(); }}
      onEndReachedThreshold={0.4}
      ListHeaderComponent={open === undefined ? null
        : <Text testID="admin-chat-reports-open" style={styles.caption}>처리 전 {open.toLocaleString('ko-KR')}건 · 처리 전 신고부터</Text>}
      renderItem={({ item }) => <ChatReportItem report={item} onOpen={() => navigation.navigate('AdminChatReport', { reportId: item.id })} />}
      ListEmptyComponent={query.isPending ? (
        <View style={styles.center}><WhaleLoader size={32} accessibilityLabel="채팅 신고를 불러오는 중" /></View>
      ) : query.isError ? (
        <View style={styles.block}>
          <ErrorNotice testID="admin-chat-reports-error" error={query.error} message="채팅 신고를 불러오지 못했습니다." style={styles.error} />
          <CTAButton testID="admin-chat-reports-retry" variant="neutral" label="다시 시도" onPress={() => void query.refetch()} />
        </View>
      ) : <Text testID="admin-chat-reports-empty" style={styles.caption}>접수된 채팅 신고가 없습니다.</Text>}
      ListFooterComponent={query.isFetchingNextPage ? <View style={styles.center}><WhaleLoader size={28} /></View>
        : query.isFetchNextPageError ? (
          <CTAButton testID="admin-chat-reports-more-retry" variant="neutral" label="다음 신고 다시 불러오기" onPress={() => void query.fetchNextPage()} />
        ) : null}
    />
  );
}

/** What was reported in a line; null once the copy's 60 days are over as well. */
function chatReportText({ target, excerpt, trade, photoCount }: ChatReportRow): string | null {
  if (target === 'member') return '멤버를 신고했습니다. 최근 메시지는 상세에서 볼 수 있습니다.';
  return [trade && tradeText(trade), excerpt, photoCount ? `사진 ${photoCount}장` : null].filter(Boolean).join(' · ') || null;
}

function ChatReportItem({ report, onOpen }: { report: ChatReportRow; onOpen: () => void }) {
  const meta = `${formatKstDateTime(report.createdAt)} · 누적 신고 ${report.targetReportCount}건`;
  const said = chatReportText(report);
  return (
    <ActionPressable testID={`admin-chat-report-${report.id}`} accessibilityRole="button" onPress={onOpen} style={styles.row}
      accessibilityLabel={`${CHAT_REPORT_TARGET[report.target]} 신고, ${report.resolvedAt ? '처리 완료' : '처리 전'}. ${report.nickname}, ${report.leagueName}. ${said ?? REPORT_TEXT_ERASED}. 사유 ${report.reasonLabel}, ${meta}`}>
      <View style={styles.rowText}>
        <ChatReportChips report={report} testID={`admin-chat-report-${report.id}-state`} />
        <Text testID={`admin-chat-report-${report.id}-excerpt`} numberOfLines={2} style={said === null ? styles.erased : styles.excerpt}>{said ?? REPORT_TEXT_ERASED}</Text>
        <Text style={styles.reason}>{report.reasonLabel}</Text>
        <Text style={styles.caption}>{report.nickname} · {report.leagueName}</Text>
        <Text style={styles.caption}>{meta}</Text>
      </View>
      <RowChevron />
    </ActionPressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: semantic.screen },
  sources: { paddingHorizontal: 16, paddingTop: 12 },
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
