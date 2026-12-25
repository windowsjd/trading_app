import React, { useEffect, useRef, useState } from 'react';
import { useHeaderHeight } from '@react-navigation/elements';
import { useIsFocused } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Platform, ScrollView, StyleSheet, Text, View } from '../../theme/native';
import { SafeAreaView } from '../../theme/safeArea';
import { semantic } from '../../theme/tokens';
import { getScreenContentStyle } from '../../theme/screenLayout';
import type { GeneralSeasonEntryScreenProps } from '../../app/navigation/types';
import { resetToHome } from '../../app/navigation/seasonRouting';
import ActionPressable from '../../components/common/ActionPressable';
import CTAButton from '../../components/common/CTAButton';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import { ScreenSheetHost, SheetPortal } from '../../components/common/ScreenSheetHost';
import ErrorNotice from '../../components/states/ErrorNotice';
import ErrorState from '../../components/states/ErrorState';
import FullPageLoading from '../../components/states/FullPageLoading';
import SectionSkeleton from '../../components/states/SectionSkeleton';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { formatManwon } from '../../features/adRewards/rewardFlow';
import {
  enterGeneralSeason,
  type GeneralSeasonChoice,
  type GeneralSeasonCurrentDto,
  type GeneralSeasonDto,
  type GeneralSeasonEntryOfferDto,
  type GeneralSeasonPreviousDto,
} from '../../features/generalSeason/api';
import { seasonEntryAssets } from '../../features/generalSeason/entryAssets';
import {
  CHOICE_EFFECT,
  CHOICE_LABEL,
  ENTRY_COMMON,
  classifyEntryFailure,
  entryRefusalText,
  isSeasonEntryRequired,
} from '../../features/generalSeason/rules';
import { useGeneralSeason } from '../../features/generalSeason/useGeneralSeason';
import { getRecordFinancialDisplay } from '../../features/record/financialDisplay';
import { getSeasonPeriod } from '../../features/season/seasonPeriod';
import { getTradingAccountPortfolio, getTradingAccountWallets } from '../../features/tradingAccount/api';
import { invalidateAfterSeasonReset } from '../../features/tradingAccount/invalidation';
import { getPortfolioNotice } from '../../features/tradingAccount/portfolioMessage';
import { portfolioReadPolicy } from '../../features/tradingAccount/portfolioReadPolicy';
import { getSessionGeneration, isCurrentSession } from '../../services/api/sessionOwnership';
import PendingOrders from '../asset/PendingOrders';
import HomeHoldings, { useHomeHoldings } from '../home/HomeHoldings';
import { GeneralSeasonResultCard } from '../record/GeneralSeasonResultsView';

type Attempt = { seasonId: string; choice: GeneralSeasonChoice };
type Step =
  | { kind: 'idle' }
  | { kind: 'working'; attempt: Attempt }
  | { kind: 'uncertain'; attempt: Attempt; failure: unknown }
  | { kind: 'refused'; failure: unknown }
  | { kind: 'done'; attempt: Attempt; baselineKrw: string };

/**
 * 새 시즌 참여 (2026-12-25): the general account's first entry into the running
 * season. The previous season's final figures come first, then what the
 * account holds now, then 이어가기 or 초기화 — so the choice is made knowing
 * both. Seeing this screen enters nothing: the season starts for this member
 * when the server confirms the choice, and the server alone knows whether it
 * did (another device, a lost answer, a restart).
 */
export default function GeneralSeasonEntryScreen({ navigation }: GeneralSeasonEntryScreenProps) {
  const { accountId, query, current } = useGeneralSeason();
  const close = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else resetToHome(navigation);
  };
  if (accountId && !current) {
    return query.isError ? (
      <ErrorState error={query.error} title="시즌 정보를 불러오지 못했습니다." message="네트워크 상태를 확인한 뒤 다시 시도해주세요."
        onRetry={() => void query.refetch()} />
    ) : <FullPageLoading message="시즌 정보를 불러오는 중입니다." />;
  }
  return <SeasonEntry key={accountId ?? ''} accountId={accountId} current={current} onClose={close} />;
}

function SeasonEntry({ accountId, current, onClose }: {
  accountId: string | null;
  current: GeneralSeasonCurrentDto | null;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [generation] = useState(getSessionGeneration);
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  // Synchronous guard: a second tap before the next render sends nothing.
  const running = useRef(false);

  const submit = async (attempt: Attempt) => {
    if (running.current || !accountId) return;
    running.current = true;
    setStep({ kind: 'working', attempt });
    const refresh = () => (attempt.choice === 'reset'
      ? invalidateAfterSeasonReset(client, accountId)
      : client.invalidateQueries({ queryKey: QUERY_KEYS.tradingAccount.generalSeason.all(accountId) }));
    const mine = () => alive.current && isCurrentSession(generation);
    try {
      const entered = await enterGeneralSeason(accountId, attempt);
      if (isCurrentSession(generation)) void refresh();
      if (mine()) setStep({ kind: 'done', attempt, baselineKrw: entered.baselineKrw });
    } catch (failure) {
      if (!isCurrentSession(generation)) return;
      const kind = classifyEntryFailure(failure);
      if (alive.current) setStep(kind === 'uncertain' ? { kind, attempt, failure } : { kind: 'refused', failure });
      // Entered on another device, another season now, or perhaps applied: show what the server holds.
      void refresh();
    } finally {
      running.current = false;
    }
  };

  const season = current?.season ?? null;
  if (step.kind === 'done') {
    return (
      <Finished testID="season-entry-done" onClose={onClose}
        title={step.attempt.choice === 'reset' ? '새롭게 시작했어요.' : '자산을 그대로 이어서 시작했어요.'}
        rows={[['시작 자산', getRecordFinancialDisplay(step.baselineKrw, 'money', false).text], ['시즌 수익률', '0%']]}
        note="순위는 잠시 후부터 집계돼요." />
    );
  }
  if (accountId && season && isSeasonEntryRequired(current)) {
    return (
      <EntryForm accountId={accountId} season={season} previous={current?.previous ?? null} offer={current?.entry ?? null}
        step={step} onSubmit={(attempt) => void submit(attempt)}
        onPick={() => setStep((now) => (now.kind === 'refused' ? { kind: 'idle' } : now))} />
    );
  }
  const reason = current?.state === 'active' ? current.me?.baselineReason : null;
  if (reason) {
    return (
      <Finished testID="season-entry-entered" onClose={onClose} title="이미 이번 시즌에 참여하고 있어요."
        rows={[
          ...(reason === 'carry_over' || reason === 'transition_reset'
            ? [['시작 방법', CHOICE_LABEL[reason === 'carry_over' ? 'carry_over' : 'reset']] as const] : []),
          ['시작 자산', getRecordFinancialDisplay(current?.me?.baselineKrw, 'money', false).text],
        ]} />
    );
  }
  return (
    <Finished testID="season-entry-none" onClose={onClose} title="지금 참여할 시즌이 없어요."
      note="시즌이 끝났거나 아직 시작하지 않았어요. 자산은 그대로예요." />
  );
}

/** The screen once there is nothing left to choose: what is true now, and the way out. */
function Finished({ testID, title, rows = [], note, onClose }: {
  testID: string;
  title: string;
  rows?: readonly (readonly [string, string])[];
  note?: string;
  onClose: () => void;
}) {
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.screen}>
      <ScrollView testID={testID} style={styles.screen} contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>{title}</Text>
        {rows.length ? <View style={styles.rows}>{rows.map(([label, value]) => <Row key={label} label={label} value={value} />)}</View> : null}
        {note ? <Text style={styles.text}>{note}</Text> : null}
      </ScrollView>
      <View style={styles.footer}><CTAButton testID="season-entry-close" label="확인" onPress={onClose} /></View>
    </SafeAreaView>
  );
}

function EntryForm({ accountId, season, previous, offer, step, onSubmit, onPick }: {
  accountId: string;
  season: GeneralSeasonDto;
  previous: GeneralSeasonPreviousDto | null;
  offer: GeneralSeasonEntryOfferDto | null;
  step: Step;
  onSubmit: (attempt: Attempt) => void;
  /** Another pick: an earlier refusal no longer describes it. */
  onPick: () => void;
}) {
  const headerHeight = useHeaderHeight();
  const scroll = useRef<React.ElementRef<typeof ScrollView>>(null);
  const choiceTop = useRef(0);
  // Nothing is picked at first — 초기화 least of all — and a pick belongs to the season it was made for.
  const [pick, setPick] = useState<Attempt | null>(null);
  const [confirming, setConfirming] = useState(false);
  const picked = pick?.seasonId === season.id ? pick.choice : null;
  const working = step.kind === 'working';
  const locked = working || step.kind === 'uncertain';
  const period = getSeasonPeriod(season);
  const target = formatManwon(offer?.targetKrwBalance);
  // An answer other than success is read on the screen, not behind the sheet.
  const failed = step.kind === 'uncertain' || step.kind === 'refused';
  useEffect(() => { if (failed) setConfirming(false); }, [failed]);

  const next = () => {
    if (!picked) scroll.current?.scrollTo({ y: choiceTop.current, animated: true });
    else if (picked === 'reset') setConfirming(true);
    else onSubmit({ seasonId: season.id, choice: picked });
  };

  return (
    <ScreenSheetHost>
      <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.screen}>
        <ScrollView ref={scroll} testID="season-entry-screen" style={styles.screen} contentContainerStyle={styles.content}>
          <View style={styles.intro}>
            <Text accessibilityRole="header" style={styles.title}>새 시즌이 시작됐어요.</Text>
            <Text testID="season-entry-name" style={styles.seasonName}>{season.name}</Text>
            {period ? <Text testID="season-entry-period" accessibilityLabel={period.spoken} style={styles.text}>{period.text}</Text> : null}
            <Text style={styles.text}>
              {previous ? '지난 결과와 지금 자산을 확인하고 시작 방법을 골라주세요.' : '지금 자산을 확인하고 시작 방법을 골라주세요.'}
              {' '}선택을 확정한 때부터 시즌 수익률을 계산해요.
            </Text>
          </View>
          {previous ? <PreviousSeason previous={previous} /> : null}
          <CurrentAssets accountId={accountId} settledBefore={previous?.state === 'settled'} />
          <View style={styles.section} testID="season-entry-choice"
            onLayout={(event) => { choiceTop.current = event.nativeEvent.layout.y; }}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>시작 방법</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="시작 방법" style={styles.options}>
              {(['carry_over', 'reset'] as const).map((choice) => (
                <Option key={choice} choice={choice} selected={picked === choice}
                  disabled={locked}
                  // Said, not blocked: the server secures this member's closing first when asked, or refuses.
                  note={choice === 'reset' && offer?.resetAvailable === false
                    ? '지난 시즌 마감 자산을 확인하고 있어요. 확인이 끝나야 초기화돼요.' : null}
                  onPress={() => { setPick({ seasonId: season.id, choice }); onPick(); }} />
              ))}
            </View>
            {ENTRY_COMMON.map((line) => <Text key={line} style={styles.text}>{line}</Text>)}
            {picked === 'reset' ? <CanceledOrders accountId={accountId} /> : null}
          </View>
        </ScrollView>
        <View style={styles.footer}>
          {step.kind === 'uncertain' ? (
            <>
              <ErrorNotice testID="season-entry-uncertain" error={step.failure} style={styles.warning}
                message="결과를 확인하지 못했어요. 이미 처리됐다면 두 번 처리되지 않으니 다시 확인해주세요." />
              <CTAButton testID="season-entry-recheck" label="결과 확인" onPress={() => onSubmit(step.attempt)} />
            </>
          ) : (
            <>
              {step.kind === 'refused' ? (
                <ErrorNotice testID="season-entry-refused" error={step.failure} message={entryRefusalText(step.failure)} style={styles.warning} />
              ) : null}
              <CTAButton testID="season-entry-next" state={working ? 'loading' : 'enabled'} onPress={next}
                label={picked ? `${CHOICE_LABEL[picked]}로 시작하기` : '시작 방법 선택하기'} />
            </>
          )}
        </View>
      </SafeAreaView>
      <SheetPortal>
        <InlineBottomSheet testID="season-entry-reset-sheet" title="자산 초기화 확인" visible={confirming && picked === 'reset'} dismissible={!working}
          topInset={headerHeight} onClose={() => setConfirming(false)}>
          <ScrollView style={styles.sheetScroll} bounces={false}>
            <View style={styles.sheet}>
              <Text style={styles.text}>초기화한 자산은 되돌릴 수 없어요.</Text>
              <View style={styles.rows}>
                <Row label="보유종목·선물 포지션" value="모두 정리" />
                <Row label="미체결·조건 주문" value="모두 취소" />
                <Row label="개인 손익·수익률" value="0부터 다시" />
                <Row label="시작 자산" value={target} />
                <Row label="시즌 수익률" value="0%에서 시작" />
                <Row label="거래 기록·지난 시즌 결과" value="그대로 보존" />
                <Row label="시즌 중 무료 초기화" value="차감되지 않음" />
              </View>
              <View style={styles.actions}>
                <View style={styles.action}>
                  <CTAButton testID="season-entry-reset-cancel" label="취소" variant="neutral" state={working ? 'disabled' : 'enabled'}
                    onPress={() => setConfirming(false)} />
                </View>
                <View style={styles.action}>
                  <CTAButton testID="season-entry-reset-run" label="초기화하고 시작" state={working ? 'loading' : 'enabled'}
                    onPress={() => onSubmit({ seasonId: season.id, choice: 'reset' })} />
                </View>
              </View>
            </View>
          </ScrollView>
        </InlineBottomSheet>
      </SheetPortal>
    </ScreenSheetHost>
  );
}

/** 지난 시즌: its settled, fixed figures; or that they are being worked out; or that this member took no part. */
function PreviousSeason({ previous }: { previous: GeneralSeasonPreviousDto }) {
  const period = getSeasonPeriod(previous.season);
  return (
    <View testID="season-entry-previous" style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>지난 시즌 결과</Text>
      {previous.result ? <GeneralSeasonResultCard result={previous.result} />
        : previous.state === 'settling' ? (
          <View testID="season-entry-previous-settling" style={styles.settling}>
            <Text style={styles.settlingName}>{previous.season.name}</Text>
            {period ? <Text accessibilityLabel={period.spoken} style={styles.caption}>{period.text}</Text> : null}
            <Text accessibilityLiveRegion="polite" style={styles.text}>
              지난 시즌 결과를 집계하고 있어요. 기다리지 않고 지금 시작해도 결과는 그대로 남아요.
            </Text>
          </View>
        ) : <Text testID="season-entry-previous-none" style={styles.text}>{previous.season.name}에는 참여하지 않았어요.</Text>}
    </View>
  );
}

/** What the account holds now — another moment than the previous season's closing figures. */
function CurrentAssets({ accountId, settledBefore }: { accountId: string; settledBefore: boolean }) {
  const portfolio = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.portfolio(accountId),
    queryFn: () => getTradingAccountPortfolio(accountId),
    ...portfolioReadPolicy,
  });
  const wallets = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.wallets(accountId),
    queryFn: () => getTradingAccountWallets(accountId),
  });
  const holdings = useHomeHoldings(accountId);
  const notice = portfolio.data ? getPortfolioNotice(portfolio.data) : null;
  const total = portfolio.data?.summary?.totalAssetKrw;
  const retry = () => { void portfolio.refetch(); void wallets.refetch(); };
  return (
    <>
      <View testID="season-entry-assets" style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>현재 자산</Text>
        {portfolio.data ? (
          <>
            {total ? <Text testID="season-entry-total" style={styles.total}>{getRecordFinancialDisplay(total, 'money', false).text}</Text> : null}
            {notice ? (
              <>
                <Text testID="season-entry-assets-notice" style={styles.warning}>
                  지금은 일부 시세를 확인할 수 없어 자산을 모두 계산하지 못했어요. 자산은 그대로 보존돼요.
                </Text>
                <Retry onPress={retry} />
              </>
            ) : null}
            {settledBefore ? <Text style={styles.caption}>지금 시세로 계산한 금액이라 지난 시즌 최종 자산과 다를 수 있어요.</Text> : null}
            {total && Number(total) <= 0 ? (
              <Text testID="season-entry-no-assets" style={styles.warning}>
                총자산이 0원 이하예요. 이어가면 순위에 포함되지 않지만, 시즌 중 무료 초기화로 다시 시작할 수 있어요.
              </Text>
            ) : null}
            <View style={styles.rows}>
              {seasonEntryAssets(portfolio.data, wallets.data).map((asset) => (
                <Row key={asset.key} testID={`season-entry-asset-${asset.key}`} label={asset.label}
                  value={getRecordFinancialDisplay(asset.valueKrw, 'money', false).text} />
              ))}
            </View>
          </>
        ) : portfolio.isError ? (
          <>
            <ErrorNotice testID="season-entry-assets-error" error={portfolio.error} style={styles.warning}
              message="현재 자산을 불러오지 못했어요. 자산은 그대로 보존돼요." />
            <Retry onPress={retry} />
          </>
        ) : <SectionSkeleton lines={5} />}
      </View>
      <HomeHoldings holdings={holdings} />
    </>
  );
}

function Option({ choice, selected, disabled, note, onPress }: {
  choice: GeneralSeasonChoice;
  selected: boolean;
  disabled: boolean;
  note: string | null;
  onPress: () => void;
}) {
  return (
    <ActionPressable testID={`season-entry-${choice}`} feedback="selection" accessibilityRole="radio"
      accessibilityLabel={[CHOICE_LABEL[choice], CHOICE_EFFECT[choice], note].filter(Boolean).join(', ')}
      accessibilityState={{ checked: selected, disabled }} aria-checked={selected} disabled={disabled} onPress={onPress}
      style={[styles.option, selected && styles.optionSelected]}>
      <View style={[styles.mark, selected && styles.markSelected]}>{selected ? <View style={styles.markDot} /> : null}</View>
      <View style={styles.optionBody}>
        <Text style={[styles.optionTitle, selected && styles.optionTitleSelected]}>{CHOICE_LABEL[choice]}</Text>
        <Text style={styles.text}>{CHOICE_EFFECT[choice]}</Text>
        {note ? <Text testID={`season-entry-${choice}-note`} style={styles.warning}>{note}</Text> : null}
      </View>
    </ActionPressable>
  );
}

/** With 초기화 picked: the pending orders it cancels, read only when asked for. */
function CanceledOrders({ accountId }: { accountId: string }) {
  const focused = useIsFocused();
  const [open, setOpen] = useState(false);
  return (
    <View testID="season-entry-orders">
      <ActionPressable testID="season-entry-orders-toggle" accessibilityRole="button" accessibilityState={{ expanded: open }}
        aria-expanded={open} onPress={() => setOpen((value) => !value)} style={styles.toggle}>
        <Text style={styles.toggleText}>{open ? '취소될 주문 접기 ▲' : '취소될 주문 보기 ▼'}</Text>
      </ActionPressable>
      {open ? <PendingOrders accountId={accountId} isFocused={focused} seasonUi={false} readOnly /> : null}
    </View>
  );
}

function Retry({ onPress }: { onPress: () => void }) {
  return (
    <ActionPressable testID="season-entry-assets-retry" accessibilityRole="button" onPress={onPress} style={styles.toggle}>
      <Text style={styles.toggleText}>다시 불러오기</Text>
    </ActionPressable>
  );
}

function Row({ label, value, testID }: { label: string; value: string; testID?: string }) {
  return (
    <View testID={testID} style={styles.row} accessible accessibilityLabel={`${label} ${value}`}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: semantic.screen },
  content: { ...getScreenContentStyle(Platform.OS), padding: 16, gap: 20, paddingBottom: 24 },
  intro: { gap: 4, minWidth: 0 },
  title: { fontSize: 22, lineHeight: 31, fontWeight: '700', color: semantic.text },
  seasonName: { fontSize: 17, lineHeight: 25, fontWeight: '700', color: semantic.text, marginTop: 6 },
  text: { fontSize: 14, lineHeight: 21, color: semantic.secondary },
  caption: { fontSize: 13, lineHeight: 19, color: semantic.secondary },
  warning: { fontSize: 13, lineHeight: 19, color: semantic.warning },
  // Open sections under a hairline, as Home's.
  section: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: semantic.border, paddingTop: 14, gap: 10, minWidth: 0 },
  sectionTitle: { fontSize: 18, lineHeight: 27, fontWeight: '700', color: semantic.text },
  settling: { gap: 4, minWidth: 0 },
  settlingName: { fontSize: 16, lineHeight: 24, fontWeight: '600', color: semantic.text },
  total: { fontSize: 26, lineHeight: 36, fontWeight: '800', color: semantic.text, fontVariant: ['tabular-nums'] },
  rows: { gap: 8, minWidth: 0 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12, minWidth: 0 },
  label: { fontSize: 14, lineHeight: 21, color: semantic.secondary },
  value: { flexShrink: 1, minWidth: 0, fontSize: 14, lineHeight: 21, fontWeight: '600', color: semantic.text, fontVariant: ['tabular-nums'] },
  options: { gap: 10 },
  // Reserve the outline in both states so choosing one doesn't move the other.
  option: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: 'transparent', backgroundColor: semantic.raised, minWidth: 0 },
  optionSelected: { backgroundColor: semantic.secondaryActionSurface, borderColor: semantic.secondaryActionForeground },
  mark: { width: 20, height: 20, marginTop: 2, borderRadius: 10, borderWidth: 2, borderColor: semantic.muted, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  markSelected: { borderColor: semantic.secondaryActionForeground },
  markDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: semantic.secondaryActionForeground },
  optionBody: { flex: 1, minWidth: 0, gap: 4 },
  optionTitle: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: semantic.text },
  optionTitleSelected: { color: semantic.secondaryActionForeground },
  toggle: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' },
  toggleText: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: semantic.secondaryActionForeground },
  footer: { ...getScreenContentStyle(Platform.OS), gap: 8, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: semantic.border, backgroundColor: semantic.screen },
  sheetScroll: { flexGrow: 0, flexShrink: 1 },
  sheet: { gap: 14, paddingBottom: 8, minWidth: 0 },
  // Side by side while both labels fit; one under the other at large text.
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  action: { flexGrow: 1, minWidth: '40%' },
});
