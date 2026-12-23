import { filterChip } from '../../theme/controlStyles';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { financial } from '../../theme/financialColors';
import { semantic } from '../../theme/tokens';
import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  FlatList,
} from '../../theme/native';
import ActionPressable from '../../components/common/ActionPressable';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import { SheetPortal, useOwnerScreenFocused } from '../../components/common/ScreenSheetHost';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';

import type { WalletTransactionsScreenProps } from '../../app/navigation/types';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { TEST_IDS } from '../../constants/testIds';
import {
  getTradingAccountPortfolio,
  getTradingAccountWalletTransactions,
  type TradingAccountMode,
  type TradingAccountPortfolioSummaryDto,
} from '../../features/tradingAccount/api';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import { getAccountDisplay } from '../../features/tradingAccount/accountDisplay';
import {
  ACCOUNT_INTEGRITY_TITLE,
  findAccountIntegrityFailure,
} from '../../features/tradingAccount/accountIntegrityGate';
import { portfolioReadPolicy } from '../../features/tradingAccount/portfolioReadPolicy';
import { openingFundingLabel, resetEpochNote } from '../../features/tradingAccount/performanceEpoch';
import AccountSwitcher from '../../components/tradingAccount/AccountSwitcher';
import {
  LEDGER_CURRENCY_OPTIONS,
  LEDGER_PERIOD_OPTIONS,
  LEDGER_WALLET_OPTIONS,
  applyCurrencyFilter,
  applyWalletFilter,
  compatibleLedgerType,
  getKstTodayDateString,
  getLedgerRowDisplay,
  getLedgerTypeFilters,
  isValidKstDateRange,
  mergeLedgerPages,
  resolveLedgerPeriodDates,
  shiftKstMonths,
  walletFilterToQuery,
  type LedgerCurrencyFilter,
  type LedgerDirection,
  type LedgerPeriodPreset,
  type LedgerType,
  type LedgerWalletFilter,
} from '../../features/wallet/transactions';
import { formatKrw } from '../../utils/format';

import FullPageLoading from '../../components/states/FullPageLoading';
import ErrorState from '../../components/states/ErrorState';
import EmptyState from '../../components/states/EmptyState';
import SectionSkeleton from '../../components/states/SectionSkeleton';
import WhaleLoader from '../../components/states/WhaleLoader';

type Props = WalletTransactionsScreenProps;

const PAGE_SIZE = 20;

const DIRECTION_FILTERS: Array<{ key: LedgerDirection; label: string }> = [
  { key: 'all', label: '전체' },
  { key: 'credit', label: '입금' },
  { key: 'debit', label: '출금' },
];

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

type DatePickerTarget = 'from' | 'to';

function defaultCustomRange() {
  const today = getKstTodayDateString();
  return { fromDate: shiftKstMonths(today, -1), toDate: today };
}

function monthParts(dateText: string): { year: number; month: number } {
  const [year, month] = dateText.split('-').map(Number);
  return { year, month };
}

function buildCalendarCells(year: number, month: number): Array<string | null> {
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: Array<string | null> = [];
  for (let i = 0; i < firstWeekday; i += 1) cells.push(null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function shiftCalendarMonth(view: { year: number; month: number }, delta: number) {
  const total = view.year * 12 + (view.month - 1) + delta;
  return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 + 1 };
}

export default function WalletTransactionsScreen({ route }: Props) {
  // The ledger belongs to ONE account (작업 10 §A-4). Reads are status-blind by
  // contract, so a closed or suspended account's history stays fully readable.
  const {
    selectedAccountId,
    selectedAccount,
    isLoading: accountsLoading,
    isError: accountsError,
    error: accountsFailure,
    isEmpty: noAccounts,
    refetchAccounts,
  } = useTradingAccount();
  const focused = useOwnerScreenFocused();
  const accountId = selectedAccountId ?? '';
  const hasAccount = !!selectedAccountId;
  const accountDisplay = selectedAccount
    ? getAccountDisplay(selectedAccount)
    : null;

  const [filters, setFilters] = useState<{
    period: LedgerPeriodPreset;
    customRange: { fromDate: string; toDate: string };
    currency: LedgerCurrencyFilter;
    wallet: LedgerWalletFilter;
    direction: LedgerDirection;
    txType: LedgerType;
  }>(() => ({
    period: 'all',
    customRange: defaultCustomRange(),
    currency: route.params?.currencyCode ?? 'all',
    wallet: 'all',
    direction: 'all',
    txType: 'all',
  }));
  const [datePicker, setDatePicker] = useState<DatePickerTarget | null>(null);
  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() =>
    monthParts(filters.customRange.toDate),
  );

  useEffect(() => {
    if (!focused) setDatePicker(null);
  }, [focused]);
  useEffect(() => {
    setDatePicker(null);
  }, [accountId]);

  const mode = selectedAccount?.mode;
  // Also derive the valid type before querying when the selected account changes.
  const selectedType = compatibleLedgerType(
    filters.txType,
    filters.direction,
    mode,
    filters.currency,
    filters.wallet,
  );
  const typeFilters = getLedgerTypeFilters(
    filters.direction,
    mode,
    filters.currency,
    filters.wallet,
  );
  const resolvedDates = resolveLedgerPeriodDates(filters.period, filters.customRange);
  const { currency, walletScope } = walletFilterToQuery(filters.currency, filters.wallet);
  const direction = filters.direction === 'all' ? undefined : filters.direction;
  const txType = selectedType === 'all' ? undefined : selectedType;
  const fromDate = resolvedDates?.fromDate;
  const toDate = resolvedDates?.toDate;

  const changePeriod = (next: LedgerPeriodPreset) => {
    setDatePicker(null);
    setFilters((current) => {
      if (next === 'custom' && current.period !== 'custom') {
        const presetDates = resolveLedgerPeriodDates(current.period, current.customRange);
        const seeded = presetDates?.fromDate && presetDates?.toDate
          ? { fromDate: presetDates.fromDate, toDate: presetDates.toDate }
          : defaultCustomRange();
        return { ...current, period: next, customRange: seeded };
      }
      return { ...current, period: next };
    });
  };
  const openDatePicker = (target: DatePickerTarget) => {
    const base = target === 'from' ? filters.customRange.fromDate : filters.customRange.toDate;
    setCalendarMonth(monthParts(base));
    setDatePicker(target);
  };
  const selectCustomDate = (target: DatePickerTarget, pickedDate: string) => {
    setFilters((current) => {
      const nextRange = target === 'from'
        ? { fromDate: pickedDate, toDate: current.customRange.toDate }
        : { fromDate: current.customRange.fromDate, toDate: pickedDate };
      if (!isValidKstDateRange(nextRange.fromDate, nextRange.toDate)) return current;
      return { ...current, period: 'custom', customRange: nextRange };
    });
    setDatePicker(null);
  };
  const changeCurrency = (next: LedgerCurrencyFilter) =>
    setFilters((current) => {
      const coupled = applyCurrencyFilter(current.wallet, next);
      return {
        ...current,
        currency: coupled.currency,
        wallet: coupled.wallet,
        txType: compatibleLedgerType(
          current.txType,
          current.direction,
          mode,
          coupled.currency,
          coupled.wallet,
        ),
      };
    });
  const changeWallet = (next: LedgerWalletFilter) =>
    setFilters((current) => {
      const coupled = applyWalletFilter(current.currency, next);
      return {
        ...current,
        currency: coupled.currency,
        wallet: coupled.wallet,
        txType: compatibleLedgerType(
          current.txType,
          current.direction,
          mode,
          coupled.currency,
          coupled.wallet,
        ),
      };
    });
  const changeDirection = (next: LedgerDirection) =>
    setFilters((current) => ({
      ...current,
      direction: next,
      txType: compatibleLedgerType(
        current.txType,
        next,
        mode,
        current.currency,
        current.wallet,
      ),
    }));

  const portfolioQuery = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.portfolio(accountId),
    queryFn: () => getTradingAccountPortfolio(accountId),
    enabled: hasAccount,
    ...portfolioReadPolicy,
  });

  const queryParams = {
    currency,
    walletScope,
    direction,
    txType,
    fromDate,
    toDate,
    includeInitialGrant: true as const,
    limit: PAGE_SIZE,
  };
  const transactionsQuery = useInfiniteQuery({
    queryKey: QUERY_KEYS.tradingAccount.walletTransactions(accountId, queryParams),
    queryFn: ({ pageParam }) =>
      getTradingAccountWalletTransactions(accountId, {
        ...queryParams,
        offset: pageParam,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.pagination.nextOffset ?? undefined,
    initialPageParam: 0,
    enabled: hasAccount && resolvedDates !== null,
  });
  const refresh = usePullToRefresh([
    { ...transactionsQuery, enabled: hasAccount },
    { ...portfolioQuery, enabled: hasAccount },
  ]);

  const items = useMemo(
    () => mergeLedgerPages(transactionsQuery.data?.pages ?? []),
    [transactionsQuery.data],
  );

  if (accountsLoading) {
    return <FullPageLoading message="자금 내역을 불러오는 중입니다." />;
  }

  if (accountsError) {
    return (
      <ErrorState
        error={accountsFailure}
        title="계정 정보를 불러오지 못했습니다."
        onRetry={() => void refetchAccounts()}
      />
    );
  }

  if (noAccounts || !hasAccount) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.content}>
          <AccountSwitcher />
        </View>
      </SafeAreaView>
    );
  }

  // Ledger damage is not an unreachable ledger (작업 12 §3): an empty or partial
  // transaction list would understate what actually moved through this wallet.
  const integrityFailure = findAccountIntegrityFailure([
    {
      section: '자금 내역',
      isError: transactionsQuery.isError,
      error: transactionsQuery.error,
      retry: () => void transactionsQuery.refetch(),
    },
    {
      section: '투자원금',
      isError: portfolioQuery.isError,
      error: portfolioQuery.error,
      retry: () => void portfolioQuery.refetch(),
    },
  ]);

  if (integrityFailure) {
    return (
      <ErrorState
        title={ACCOUNT_INTEGRITY_TITLE}
        error={integrityFailure.error}
        message={integrityFailure.message}
        onRetry={integrityFailure.retry}
      />
    );
  }

  if (transactionsQuery.isError && !transactionsQuery.data) {
    return (
      <ErrorState
        title="자금 내역을 불러오지 못했습니다."
        error={transactionsQuery.error}
        message="잠시 후 다시 시도해주세요."
        onRetry={() => void transactionsQuery.refetch()}
      />
    );
  }

  const scopedPortfolio =
    portfolioQuery.data?.tradingAccountId === accountId ? portfolioQuery.data : null;

  return (
    <SafeAreaView style={styles.container}>
      <FlatList
        refreshControl={refresh.refreshControl}
        testID={TEST_IDS.walletTransactions.screen}
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.content}
        onEndReached={() => {
          if (transactionsQuery.hasNextPage && !transactionsQuery.isFetching) {
            void transactionsQuery.fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <View style={styles.header}>
            {/* Whose ledger this is + principal basis moved from the Wallet top. */}
            <View style={styles.accountBlock}>
              {accountDisplay ? (
                <Text testID="wallet-transactions-account" style={styles.accountHeader}>
                  {accountDisplay.title}
                </Text>
              ) : null}
              <PrincipalOverview
                mode={mode}
                summary={scopedPortfolio?.summary ?? null}
                initialCapitalKrw={selectedAccount?.initialCapitalKrw ?? null}
              />
            </View>

            <View style={styles.filterGroup}>
              <Text style={styles.label}>기간</Text>
              <View style={styles.filterRow}>
                {LEDGER_PERIOD_OPTIONS.map((filter) => (
                  <FilterChip
                    key={filter.key}
                    testID={`ledger-period-${filter.key}`}
                    active={filters.period === filter.key}
                    label={filter.label}
                    onPress={() => changePeriod(filter.key)}
                  />
                ))}
              </View>
              {filters.period === 'custom' ? (
                <View testID="ledger-custom-range" style={styles.customRangeRow}>
                  <ActionPressable
                    testID="ledger-date-from"
                    accessibilityRole="button"
                    accessibilityLabel={`시작일 ${filters.customRange.fromDate}`}
                    style={styles.dateButton}
                    onPress={() => openDatePicker('from')}
                  >
                    <Text style={styles.dateButtonCaption}>시작일</Text>
                    <Text style={styles.dateButtonValue}>{filters.customRange.fromDate}</Text>
                  </ActionPressable>
                  <Text style={styles.dateSeparator}>~</Text>
                  <ActionPressable
                    testID="ledger-date-to"
                    accessibilityRole="button"
                    accessibilityLabel={`종료일 ${filters.customRange.toDate}`}
                    style={styles.dateButton}
                    onPress={() => openDatePicker('to')}
                  >
                    <Text style={styles.dateButtonCaption}>종료일</Text>
                    <Text style={styles.dateButtonValue}>{filters.customRange.toDate}</Text>
                  </ActionPressable>
                </View>
              ) : null}
            </View>

            <View style={styles.filterGroup}>
              <Text style={styles.label}>통화</Text>
              <View style={styles.filterRow}>
                {LEDGER_CURRENCY_OPTIONS.map((filter) => (
                  <FilterChip
                    key={filter.key}
                    testID={`ledger-currency-${filter.key}`}
                    active={filters.currency === filter.key}
                    label={filter.label}
                    onPress={() => changeCurrency(filter.key)}
                  />
                ))}
              </View>
            </View>

            <View style={styles.filterGroup}>
              <Text style={styles.label}>지갑</Text>
              <View style={styles.filterRow}>
                {LEDGER_WALLET_OPTIONS.map((filter) => (
                  <FilterChip
                    key={filter.key}
                    testID={`ledger-wallet-${filter.key}`}
                    active={filters.wallet === filter.key}
                    label={filter.label}
                    onPress={() => changeWallet(filter.key)}
                  />
                ))}
              </View>
            </View>

            <View style={styles.filterGroup}>
              <Text style={styles.label}>방향</Text>
              <View style={styles.filterRow}>
                {DIRECTION_FILTERS.map((filter) => (
                  <FilterChip
                    key={filter.key}
                    testID={`ledger-direction-${filter.key}`}
                    active={filters.direction === filter.key}
                    label={filter.label}
                    onPress={() => changeDirection(filter.key)}
                  />
                ))}
              </View>
            </View>

            <View style={styles.filterGroup}>
              <Text style={styles.label}>유형</Text>
              <View style={styles.filterRow}>
                {typeFilters.map((filter) => (
                  <FilterChip
                    key={filter.key}
                    testID={`ledger-type-${filter.key}`}
                    active={selectedType === filter.key}
                    label={filter.label}
                    onPress={() =>
                      setFilters((current) => ({ ...current, txType: filter.key }))
                    }
                  />
                ))}
              </View>
            </View>
          </View>
        }
        ListEmptyComponent={
          transactionsQuery.isLoading ? (
            <SectionSkeleton lines={5} />
          ) : (
            <EmptyState
              title="자금 내역이 없습니다."
              message="해당 조건의 자금 내역이 없습니다."
            />
          )
        }
        renderItem={({ item }) => {
          const display = getLedgerRowDisplay(item);
          const walletSummary = display.walletLabel
            ? `${display.walletLabel} · ${display.direction}`
            : `${item.currencyCode} · ${display.direction}`;
          const detail = display.asset ?? display.transfer ?? walletSummary;
          const extra = [
            display.quantity,
            detail === walletSummary ? null : walletSummary,
            item.txType === 'ad_reward' ? '외부 가상자금 유입' : null,
            item.txType === 'account_reset' ? '일반계정 초기화로 잔액 조정' : null,
          ].filter((line): line is string => !!line);
          return (
            <View testID={TEST_IDS.walletTransactions.item(item.id)} style={styles.row}>
              <View style={styles.line} testID={`${TEST_IDS.walletTransactions.item(item.id)}-amount-line`}>
                <Text style={[styles.itemTitle, styles.lineStart]}>{display.title}</Text>
                <Text
                  style={[
                    styles.amount,
                    styles.lineEnd,
                    item.direction === 'credit' ? styles.creditAmount : styles.debitAmount,
                  ]}
                >
                  {display.amount}
                </Text>
              </View>
              <View style={styles.line} testID={`${TEST_IDS.walletTransactions.item(item.id)}-balance-line`}>
                <Text style={[detail === walletSummary ? styles.helper : styles.asset, styles.lineStart]}>
                  {detail}
                </Text>
                <Text style={[styles.balance, styles.lineEnd]}>{display.balance}</Text>
              </View>
              {extra.length ? (
                <View style={styles.extra}>
                  {extra.map((line) => (
                    <Text key={line} style={styles.helper}>
                      {line}
                    </Text>
                  ))}
                </View>
              ) : null}
              <Text style={styles.date}>{display.date}</Text>
            </View>
          );
        }}
        ListFooterComponent={
          transactionsQuery.isFetchingNextPage ? (
            <View style={styles.footerLoader}>
              <WhaleLoader size={28} />
            </View>
          ) : null
        }
      />
      {datePicker ? (
        <SheetPortal>
          <InlineBottomSheet
            testID="ledger-date-picker-sheet"
            title={datePicker === 'from' ? '시작일 선택 (KST)' : '종료일 선택 (KST)'}
            visible={focused && !!datePicker}
            onClose={() => setDatePicker(null)}
          >
            <KstCalendarPicker
              target={datePicker}
              month={calendarMonth}
              range={filters.customRange}
              onChangeMonth={setCalendarMonth}
              onSelect={(picked) => selectCustomDate(datePicker, picked)}
            />
          </InlineBottomSheet>
        </SheetPortal>
      ) : null}
    </SafeAreaView>
  );
}

/**
 * Principal basis moved here from the Wallet top. Reads server portfolio /
 * account data only — never sums ledger rows and never depends on filters.
 */
function PrincipalOverview({
  mode,
  summary,
  initialCapitalKrw,
}: {
  mode: TradingAccountMode | undefined;
  summary: TradingAccountPortfolioSummaryDto | null;
  initialCapitalKrw: string | null;
}) {
  if (mode === 'season') {
    const opening = summary?.initialFundingKrw ?? initialCapitalKrw;
    if (!opening) return null;
    return (
      <View testID="ledger-principal-summary" style={styles.principalBox}>
        <View style={styles.principalRow}>
          <Text style={styles.principalLabel}>최초 지급금</Text>
          <Text testID="ledger-season-initial-funding" style={styles.principalPrimaryValue}>
            {`${formatKrw(opening)}원`}
          </Text>
        </View>
      </View>
    );
  }

  if (
    !summary ||
    summary.returnRateMethod !== 'cumulative_principal' ||
    summary.cumulativeExternalFundingKrw === null
  ) {
    return null;
  }

  const openingLabel = openingFundingLabel(summary);
  const resetNote = resetEpochNote(summary);
  const showAdReward = mode === 'general' && summary.cumulativeAdRewardKrw !== null;

  return (
    <View testID="ledger-principal-summary" style={styles.principalBox}>
      <View style={styles.principalRow}>
        <Text style={styles.principalLabel}>누적 투자원금</Text>
        <Text testID="ledger-cumulative-principal" style={styles.principalPrimaryValue}>
          {`${formatKrw(summary.cumulativeExternalFundingKrw)}원`}
        </Text>
      </View>
      {summary.initialFundingKrw !== null ? (
        <View style={styles.principalRow}>
          <Text style={styles.principalSubLabel}>{openingLabel}</Text>
          <Text testID="ledger-initial-funding" style={styles.principalSubValue}>
            {`${formatKrw(summary.initialFundingKrw)}원`}
          </Text>
        </View>
      ) : null}
      {showAdReward ? (
        <View style={styles.principalRow}>
          <Text style={styles.principalSubLabel}>누적 광고 보상금</Text>
          <Text testID="ledger-ad-reward" style={styles.principalSubValue}>
            {`${formatKrw(summary.cumulativeAdRewardKrw)}원`}
          </Text>
        </View>
      ) : null}
      {resetNote ? (
        <Text testID="ledger-reset-note" style={styles.principalNote}>
          {resetNote}
        </Text>
      ) : null}
    </View>
  );
}

function KstCalendarPicker({
  target,
  month,
  range,
  onChangeMonth,
  onSelect,
}: {
  target: DatePickerTarget;
  month: { year: number; month: number };
  range: { fromDate: string; toDate: string };
  onChangeMonth: (next: { year: number; month: number }) => void;
  onSelect: (dateText: string) => void;
}) {
  const cells = buildCalendarCells(month.year, month.month);
  const selected = target === 'from' ? range.fromDate : range.toDate;
  const boundHint =
    target === 'from'
      ? `종료일(${range.toDate}) 이전 날짜까지 선택할 수 있습니다.`
      : `시작일(${range.fromDate}) 이후 날짜부터 선택할 수 있습니다.`;

  return (
    <View style={styles.calendar}>
      <View style={styles.calendarHeader}>
        <ActionPressable
          testID="ledger-calendar-prev"
          accessibilityRole="button"
          accessibilityLabel="이전 달"
          style={styles.calendarNavButton}
          onPress={() => onChangeMonth(shiftCalendarMonth(month, -1))}
        >
          <Text style={styles.calendarNavText}>‹</Text>
        </ActionPressable>
        <Text testID="ledger-calendar-month" style={styles.calendarMonth}>
          {`${month.year}년 ${month.month}월`}
        </Text>
        <ActionPressable
          testID="ledger-calendar-next"
          accessibilityRole="button"
          accessibilityLabel="다음 달"
          style={styles.calendarNavButton}
          onPress={() => onChangeMonth(shiftCalendarMonth(month, 1))}
        >
          <Text style={styles.calendarNavText}>›</Text>
        </ActionPressable>
      </View>
      <Text style={styles.calendarHint}>{boundHint}</Text>
      <View style={styles.weekdayRow}>
        {WEEKDAYS.map((day) => (
          <Text key={day} style={styles.weekdayLabel}>
            {day}
          </Text>
        ))}
      </View>
      <View style={styles.calendarGrid}>
        {cells.map((dateText, index) => {
          if (!dateText) {
            return <View key={`empty-${index}`} style={styles.calendarCell} />;
          }
          const disabled =
            target === 'from' ? dateText > range.toDate : dateText < range.fromDate;
          const isSelected = dateText === selected;
          const inRange = dateText >= range.fromDate && dateText <= range.toDate;
          const dayNumber = Number(dateText.slice(-2));
          return (
            <View key={dateText} style={styles.calendarCell}>
              <ActionPressable
                testID={`ledger-calendar-day-${dateText}`}
                accessibilityRole="button"
                accessibilityLabel={`${dateText}${isSelected ? ', 선택됨' : ''}`}
                accessibilityState={{ selected: isSelected, disabled }}
                disabled={disabled}
                style={[
                  styles.calendarDay,
                  inRange && !isSelected && styles.calendarDayInRange,
                  isSelected && styles.calendarDaySelected,
                  disabled && styles.calendarDayDisabled,
                ]}
                onPress={() => onSelect(dateText)}
              >
                <Text
                  style={[
                    styles.calendarDayText,
                    isSelected && styles.calendarDaySelectedText,
                    disabled && styles.calendarDayDisabledText,
                  ]}
                >
                  {dayNumber}
                </Text>
              </ActionPressable>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function FilterChip({
  active,
  label,
  onPress,
  testID,
}: {
  active: boolean;
  label: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <ActionPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      aria-selected={active}
      hitSlop={{ top: 4, bottom: 4 }}
      style={[styles.chip, active && filterChip.selected]}
      onPress={onPress}
    >
      <Text style={[styles.chipText, active ? filterChip.selectedText : filterChip.text]}>
        {label}
      </Text>
    </ActionPressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: semantic.screen },
  content: { padding: 16, paddingBottom: 28 },
  header: {
    gap: 10,
    marginBottom: 8,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: semantic.border,
  },
  accountBlock: {
    gap: 8,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: semantic.border,
  },
  accountHeader: {
    fontSize: 15,
    fontWeight: '700',
    color: semantic.text,
    lineHeight: 22,
  },
  principalBox: {
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: semantic.raised,
  },
  principalRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: 12,
    rowGap: 2,
  },
  principalLabel: { fontSize: 13, lineHeight: 20, fontWeight: '600', color: semantic.secondary },
  principalPrimaryValue: {
    fontSize: 14,
    lineHeight: 21,
    fontWeight: '700',
    color: semantic.text,
    marginLeft: 'auto',
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  principalSubLabel: { fontSize: 12, lineHeight: 18, color: semantic.secondary },
  principalSubValue: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '500',
    color: semantic.secondary,
    marginLeft: 'auto',
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  principalNote: { fontSize: 12, lineHeight: 18, color: semantic.muted, marginTop: 2 },
  label: { fontSize: 12, lineHeight: 18, fontWeight: '600', color: semantic.secondary },
  filterGroup: { gap: 6 },
  filterRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'center' },
  chip: {
    ...filterChip.base,
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: '100%',
  },
  chipText: { fontSize: 13, lineHeight: 19, textAlign: 'center', flexShrink: 1 },
  customRangeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  dateButton: {
    flexGrow: 1,
    flexBasis: 120,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: semantic.border,
    backgroundColor: semantic.surface,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 2,
  },
  dateButtonCaption: { fontSize: 11, lineHeight: 16, color: semantic.muted },
  dateButtonValue: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: semantic.text,
    fontVariant: ['tabular-nums'],
  },
  dateSeparator: { fontSize: 14, color: semantic.secondary, fontWeight: '600' },
  // Open flat list rows separated by hairlines (minimal UI handover).
  row: {
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: semantic.border,
    gap: 4,
  },
  // Left text and right figure share a baseline. When both do not fit, the
  // figure wraps under the text, still right-aligned, instead of clipping.
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 12,
    rowGap: 2,
  },
  lineStart: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  lineEnd: { flexShrink: 1, minWidth: 0, marginLeft: 'auto' },
  extra: { gap: 2 },
  asset: { fontSize: 14, lineHeight: 21, color: semantic.text, flexShrink: 1 },
  balance: {
    fontSize: 13,
    lineHeight: 20,
    color: semantic.secondary,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  itemTitle: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: semantic.text },
  helper: { fontSize: 13, lineHeight: 20, color: semantic.secondary },
  date: { fontSize: 12, lineHeight: 18, color: semantic.muted, fontVariant: ['tabular-nums'] },
  amount: {
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '700',
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  creditAmount: { color: financial.credit },
  debitAmount: { color: financial.debit },
  footerLoader: { paddingVertical: 16 },
  calendar: { gap: 10, paddingBottom: 8 },
  calendarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  calendarNavButton: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: semantic.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calendarNavText: { fontSize: 20, fontWeight: '700', color: semantic.text },
  calendarMonth: { fontSize: 16, fontWeight: '700', color: semantic.text, fontVariant: ['tabular-nums'] },
  calendarHint: { fontSize: 12, lineHeight: 18, color: semantic.secondary },
  weekdayRow: { flexDirection: 'row' },
  weekdayLabel: { flex: 1, textAlign: 'center', fontSize: 12, fontWeight: '600', color: semantic.muted },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  calendarCell: { width: '14.2857%', padding: 2, alignItems: 'center' },
  calendarDay: {
    width: '100%',
    minHeight: 40,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calendarDayInRange: { backgroundColor: semantic.secondaryActionSurface },
  calendarDaySelected: {
    backgroundColor: semantic.secondaryActionSurface,
    borderWidth: 1,
    borderColor: semantic.secondaryActionForeground,
  },
  calendarDayDisabled: { opacity: 0.32 },
  calendarDayText: { fontSize: 14, color: semantic.text, fontVariant: ['tabular-nums'] },
  calendarDaySelectedText: { color: semantic.secondaryActionForeground, fontWeight: '700' },
  calendarDayDisabledText: { color: semantic.muted },
});
