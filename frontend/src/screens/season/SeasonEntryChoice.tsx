import React, { useEffect, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import Svg, { Path } from 'react-native-svg';
import { Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions } from '../../theme/native';
import { SafeAreaView, useSafeAreaInsets } from '../../theme/safeArea';
import { semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import { getScreenContentStyle } from '../../theme/screenLayout';
import ActionPressable from '../../components/common/ActionPressable';
import CTAButton from '../../components/common/CTAButton';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import { ScreenSheetHost, SheetPortal } from '../../components/common/ScreenSheetHost';
import ErrorNotice from '../../components/states/ErrorNotice';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { formatManwon } from '../../features/adRewards/rewardFlow';
import type { LeagueListItem } from '../../features/friendLeague/dto';
import { useAccountLeagues } from '../../features/friendLeague/useFriendLeague';
import type { GeneralSeasonChoice, GeneralSeasonEntryOfferDto } from '../../features/generalSeason/api';
import { seasonEntryAssets } from '../../features/generalSeason/entryAssets';
import { CHOICE_EFFECT, CHOICE_LABEL } from '../../features/generalSeason/rules';
import { getRecordFinancialDisplay } from '../../features/record/financialDisplay';
import { getTradingAccountPortfolio, getTradingAccountWallets, type TradingAccountPortfolioDto } from '../../features/tradingAccount/api';
import { getPortfolioNotice } from '../../features/tradingAccount/portfolioMessage';
import { portfolioReadPolicy } from '../../features/tradingAccount/portfolioReadPolicy';
import PendingOrders from '../asset/PendingOrders';
import LeagueResetNotice from '../friendLeague/LeagueResetNotice';
import HomeHoldings, { useHomeHoldings } from '../home/HomeHoldings';
import { DiamondSurface, ENTRY_ACTION, EntryActions, EntryButton, EntryHeader, useArrivalGuard, type EntryAnswer } from './entryStage';
import { fitTitle } from './entryText';

/** What `sent` still holds the choice to: a request in flight, or one whose answer never came. */
export type EntrySent = { choice: GeneralSeasonChoice; working: boolean } | null;

/**
 * 02–04 and 08: 이어가기 or 초기화, with 초기화's second confirmation (05).
 * Nothing is picked at first — 초기화 least of all — and only the button under
 * the cards sends anything.
 */
export default function SeasonEntryChoice({ accountId, offer, settledBefore, sent, answer, onBack, onEnter, onRecheck, onPick }: {
  accountId: string;
  offer: GeneralSeasonEntryOfferDto | null;
  settledBefore: boolean;
  sent: EntrySent;
  answer: EntryAnswer;
  onBack: () => void;
  onEnter: (choice: GeneralSeasonChoice) => void;
  onRecheck: () => void;
  /** Another pick: an earlier refusal no longer describes it. */
  onPick: () => void;
}) {
  const insets = useSafeAreaInsets();
  const portfolio = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.portfolio(accountId),
    queryFn: () => getTradingAccountPortfolio(accountId),
    ...portfolioReadPolicy,
  });
  const leagues = useAccountLeagues(accountId, true);
  const [pick, setPick] = useState<GeneralSeasonChoice | null>(null);
  const [confirming, setConfirming] = useState(false);
  // Only a total the server could work out: never a part of it, and never 0 in its place.
  const total = portfolio.data?.state === 'available' ? portfolio.data.summary?.totalAssetKrw ?? null : null;
  const unpriced = !total && (portfolio.isError || !!portfolio.data);
  const picked = sent?.choice ?? (pick === 'carry_over' && !total ? null : pick);
  const working = !!sent?.working;
  const locked = !!sent;
  const targetText = formatManwon(offer?.targetKrwBalance);
  // An answer other than success is read on the screen, not behind the sheet.
  const answered = !!answer;
  useEffect(() => { if (answered) setConfirming(false); }, [answered]);
  const sheet = confirming && picked === 'reset';
  const settledOnSheet = useArrivalGuard(sheet);

  const choose = (choice: GeneralSeasonChoice) => { setPick(choice); onPick(); };

  return (
    <ScreenSheetHost>
      <SafeAreaView edges={{ top: 'additive', left: 'additive', right: 'additive', bottom: 'maximum' }} style={styles.screen}>
        <EntryHeader kind="back" tone="screen" disabled={working} onPress={onBack} />
        <ScrollView testID="season-entry-screen" style={styles.scroll} contentContainerStyle={styles.content}>
          <View style={styles.intro}>
            <Text accessibilityRole="header" style={styles.title}>시작 방법을 선택해주세요</Text>
            <Text style={styles.subtitle}>시즌 수익률은 둘 다 0%에서 시작해요.</Text>
          </View>
          <View testID="season-entry-choice" accessibilityRole="radiogroup" accessibilityLabel="시작 방법" style={styles.cards}>
            <Option choice="carry_over" selected={picked === 'carry_over'} disabled={locked || !total} onPress={() => choose('carry_over')}
              amount={total ? getRecordFinancialDisplay(total, 'money', false).text : unpriced ? '시세 확인 불가' : '불러오는 중'} known={!!total}
              note={total && Number(total) <= 0 ? '이어가면 순위에 포함되지 않아요. 시즌 중 무료 초기화로 다시 시작할 수 있어요.' : null}>
              {unpriced ? <Unpriced error={portfolio.error} reading={portfolio.isFetching} onRetry={() => void portfolio.refetch()} /> : null}
            </Option>
            <Option choice="reset" selected={picked === 'reset'} disabled={locked} onPress={() => choose('reset')} known
              amount={getRecordFinancialDisplay(offer?.targetKrwBalance, 'money', false).text}
              // Said, not blocked: the server secures this member's closing first when asked, or refuses.
              note={offer?.resetAvailable === false ? '지난 시즌 마감 자산을 확인하고 있어요. 확인이 끝나야 초기화돼요.' : null} />
          </View>
          <View style={styles.disclosures}>
            <Disclosure testID="season-entry-assets" label="보유 자산 보기">
              <CurrentAssets accountId={accountId} portfolio={portfolio.data} settledBefore={settledBefore} />
            </Disclosure>
            {picked === 'reset' ? (
              <Disclosure testID="season-entry-orders" label="취소될 주문 보기"><CanceledOrders accountId={accountId} /></Disclosure>
            ) : null}
          </View>
        </ScrollView>
        <View style={styles.footer}>
          <EntryActions answer={answer} warningStyle={styles.warning} onRecheck={onRecheck}>
            {picked ? (
              <EntryButton label={`${CHOICE_LABEL[picked]}로 시작하기`} loading={working}
                onPress={() => { if (picked === 'reset') setConfirming(true); else onEnter(picked); }} />
            ) : (
              <View testID="season-entry-next" accessible accessibilityRole="button" accessibilityState={{ disabled: true }}
                accessibilityLabel="시작 방법을 선택해주세요" style={styles.unpicked}>
                <Text style={styles.unpickedText}>시작 방법을 선택해주세요</Text>
              </View>
            )}
          </EntryActions>
        </View>
      </SafeAreaView>
      <SheetPortal>
        <InlineBottomSheet testID="season-entry-reset-sheet" visible={sheet} dismissible={!working} dim="rgba(5, 13, 36, 0.62)"
          topInset={insets.top} onClose={() => setConfirming(false)}>
          <ResetConfirm targetText={targetText} leagues={leagues} working={working} onCancel={() => setConfirming(false)}
            onRun={() => { if (settledOnSheet()) onEnter('reset'); }} />
        </InlineBottomSheet>
      </SheetPortal>
    </ScreenSheetHost>
  );
}

/** One way to start: its name, the assets it starts from and what it does. */
function Option({ choice, amount, known, selected, disabled, note, onPress, children }: {
  choice: GeneralSeasonChoice;
  amount: string;
  /** False while `amount` is words in place of a figure. */
  known: boolean;
  selected: boolean;
  disabled: boolean;
  note: string | null;
  onPress: () => void;
  children?: React.ReactNode;
}) {
  const { width, fontScale } = useWindowDimensions();
  const size = known ? fitTitle(amount, { width: width - 74, fontScale, max: 32, min: 14 }) : styles.unknown;
  return (
    <View style={[styles.card, selected && styles.cardOn]}>
      <View style={styles.clip}>
        <ActionPressable testID={`season-entry-${choice}`} feedback="selection" accessibilityRole="radio"
          accessibilityLabel={[CHOICE_LABEL[choice], amount, CHOICE_EFFECT[choice], note].filter(Boolean).join(', ')}
          accessibilityState={{ checked: selected, disabled }} aria-checked={selected} disabled={disabled} onPress={onPress}
          underlay={selected ? <DiamondSurface /> : null} style={styles.press}>
          <View style={styles.cardTop}>
            <Text style={[styles.cardTitle, selected && styles.onCard]}>{CHOICE_LABEL[choice]}</Text>
            <View style={[styles.ring, selected && styles.ringOn]}>
              {selected ? (
                <Svg width={14} height={14} viewBox="0 0 14 14" accessible={false}>
                  <Path d="M2.5 7.5l3 3 6-7" stroke="#0a3fae" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" fill="none" />
                </Svg>
              ) : null}
            </View>
          </View>
          <Text testID={`season-entry-${choice}-amount`} style={[styles.amount, size, selected && styles.onCard]}>{amount}</Text>
          <Text style={[styles.effect, selected && styles.onCardQuiet]}>{CHOICE_EFFECT[choice]}</Text>
          {note ? <Text testID={`season-entry-${choice}-note`} style={[styles.warning, selected && styles.onCardWarning]}>{note}</Text> : null}
        </ActionPressable>
        {children}
      </View>
    </View>
  );
}

/** 08: the total cannot be worked out now, so 이어가기 waits; the assets themselves are as they were. */
function Unpriced({ error, reading, onRetry }: { error: unknown; reading: boolean; onRetry: () => void }) {
  const message = '지금은 이어갈 수 없어요.\n자산은 그대로예요.';
  return (
    <View testID="season-entry-unpriced" style={styles.band}>
      <View style={styles.bandText}>
        {error ? <ErrorNotice testID="season-entry-assets-error" error={error} message={message} style={styles.bandMessage} />
          : <Text accessibilityLiveRegion="polite" style={styles.bandMessage}>{message}</Text>}
      </View>
      <ActionPressable testID="season-entry-assets-retry" accessibilityRole="button" accessibilityState={{ disabled: reading, busy: reading }}
        disabled={reading} onPress={onRetry} style={styles.bandAction}>
        <Text style={styles.bandActionText}>{reading ? '불러오는 중' : '다시 불러오기'}</Text>
      </ActionPressable>
    </View>
  );
}

/** A row that opens what it names; closed, it reads nothing. */
function Disclosure({ testID, label, children }: { testID: string; label: string; children: React.ReactNode }) {
  const { colors } = useAppearance();
  const [open, setOpen] = useState(false);
  return (
    <View testID={testID}>
      <ActionPressable testID={`${testID}-toggle`} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: open }}
        aria-expanded={open} onPress={() => setOpen((value) => !value)} style={styles.toggle}>
        <Text style={styles.toggleText}>{label}</Text>
        <Svg width={20} height={20} viewBox="0 0 20 20" accessible={false}>
          <Path d={open ? 'M5 12.5l5-5 5 5' : 'M5 7.5l5 5 5-5'} stroke={colors.secondary} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </Svg>
      </ActionPressable>
      {open ? <View style={styles.opened}>{children}</View> : null}
    </View>
  );
}

/** What the account holds now — another moment than the previous season's closing figures. */
function CurrentAssets({ accountId, portfolio, settledBefore }: {
  accountId: string; portfolio: TradingAccountPortfolioDto | undefined; settledBefore: boolean;
}) {
  const wallets = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.wallets(accountId),
    queryFn: () => getTradingAccountWallets(accountId),
  });
  const holdings = useHomeHoldings(accountId);
  return (
    <>
      {portfolio && getPortfolioNotice(portfolio) ? (
        <Text testID="season-entry-assets-notice" style={styles.warning}>
          지금은 일부 시세를 확인할 수 없어 자산을 모두 계산하지 못했어요. 자산은 그대로 보존돼요.
        </Text>
      ) : null}
      <View style={styles.rows}>
        {seasonEntryAssets(portfolio, wallets.data).map((asset) => {
          const value = getRecordFinancialDisplay(asset.valueKrw, 'money', false).text;
          return (
            <View key={asset.key} testID={`season-entry-asset-${asset.key}`} style={styles.row} accessible accessibilityLabel={`${asset.label} ${value}`}>
              <Text style={styles.label}>{asset.label}</Text>
              <Text style={styles.value}>{value}</Text>
            </View>
          );
        })}
      </View>
      {settledBefore ? <Text style={styles.caption}>지금 시세로 계산한 금액이라 지난 시즌 최종 자산과 다를 수 있어요.</Text> : null}
      <HomeHoldings holdings={holdings} />
    </>
  );
}

/** With 초기화 picked: the pending orders it cancels, to be looked at only. */
function CanceledOrders({ accountId }: { accountId: string }) {
  return <PendingOrders accountId={accountId} isFocused={useIsFocused()} seasonUi={false} readOnly />;
}

const CLEARED = ['보유종목', '선물 포지션', '미체결·조건 주문', '개인 손익·수익률'];
const KEPT = ['거래 기록', '지난 시즌 결과', '무료 초기화 1회'];

/** 05: 초기화's own confirmation. One more press resets; until then nothing has. */
function ResetConfirm({ targetText, leagues, working, onCancel, onRun }: {
  targetText: string; leagues: LeagueListItem[] | undefined; working: boolean; onCancel: () => void; onRun: () => void;
}) {
  const title = `자산을 초기화하고\n${targetText}으로 시작할까요?`;
  return (
    <ScrollView style={styles.sheetScroll} bounces={false}>
      <View role="dialog" aria-modal aria-label={title.replace('\n', ' ')} style={styles.sheet}>
        <View style={styles.sheetHead}>
          <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.sheetTitle}>{title}</Text>
          <Text style={styles.sheetWarning}>초기화한 자산은 되돌릴 수 없어요.</Text>
        </View>
        <View style={styles.panels}>
          <Panel testID="season-entry-cleared" title="정리돼요" lines={CLEARED} tone="cleared" />
          <Panel testID="season-entry-kept" title="남아요" lines={KEPT} tone="kept" />
        </View>
        <LeagueResetNotice leagues={leagues} />
        <View style={styles.actions}>
          <View style={styles.cancel}>
            <CTAButton testID="season-entry-reset-cancel" label="취소" variant="secondary" large state={working ? 'disabled' : 'enabled'} onPress={onCancel} />
          </View>
          <View style={styles.run}>
            <EntryButton testID="season-entry-reset-run" label="초기화하고 시작" loading={working} onPress={onRun} />
          </View>
        </View>
      </View>
    </ScrollView>
  );
}

function Panel({ testID, title, lines, tone }: { testID: string; title: string; lines: readonly string[]; tone: 'cleared' | 'kept' }) {
  return (
    <View testID={testID} style={[styles.panel, tone === 'cleared' ? styles.cleared : styles.kept]}>
      <Text style={[styles.panelTitle, tone === 'cleared' ? styles.clearedTitle : styles.keptTitle]}>{title}</Text>
      {lines.map((line) => <Text key={line} style={styles.panelLine}>{line}</Text>)}
    </View>
  );
}

const styles = StyleSheet.create({
  // A taller system bar replaces the bottom space (edges: 'maximum').
  screen: { flex: 1, backgroundColor: semantic.screen, paddingBottom: 28 },
  scroll: { flex: 1 },
  content: { ...getScreenContentStyle(Platform.OS), paddingTop: 8, paddingHorizontal: 16, paddingBottom: 20, gap: 14 },
  intro: { paddingHorizontal: 4, paddingBottom: 8, gap: 6 },
  title: { fontSize: 26, lineHeight: 36, fontWeight: '900', letterSpacing: -0.6, color: semantic.text },
  subtitle: { fontSize: 15, lineHeight: 22, color: semantic.secondary },
  cards: { gap: 14 },
  // The outline is there in both states, so choosing one card doesn't move the other.
  card: { borderRadius: 20, borderWidth: 1, borderColor: semantic.border, backgroundColor: semantic.surface },
  cardOn: { borderColor: ENTRY_ACTION, backgroundColor: '#0a3fae', boxShadow: '0px 10px 24px rgba(18, 60, 160, 0.28)' },
  clip: { borderRadius: 19, overflow: 'hidden' },
  press: { padding: 20, gap: 14 },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  cardTitle: { flexShrink: 1, fontSize: 18, lineHeight: 26, fontWeight: '700', color: semantic.text },
  ring: { width: 24, height: 24, flexShrink: 0, borderRadius: 12, borderWidth: 2, borderColor: semantic.muted, alignItems: 'center', justifyContent: 'center' },
  ringOn: { borderColor: '#ffffff', backgroundColor: '#ffffff' },
  amount: { lineHeight: 40, fontWeight: '900', color: semantic.text, fontVariant: ['tabular-nums'] },
  unknown: { fontSize: 24, lineHeight: 34, letterSpacing: -0.5 },
  effect: { fontSize: 14, lineHeight: 21, color: semantic.secondary },
  onCard: { color: '#ffffff' },
  onCardQuiet: { color: '#dbe8ff' },
  onCardWarning: { color: '#ffe08a' },
  band: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 8, paddingVertical: 8, paddingLeft: 20, paddingRight: 8, backgroundColor: semantic.warningSurface },
  bandText: { flexShrink: 1, minWidth: 0 },
  bandMessage: { fontSize: 14, lineHeight: 21, color: semantic.warning },
  bandAction: { minHeight: 44, borderRadius: 12, paddingHorizontal: 12, justifyContent: 'center' },
  bandActionText: { fontSize: 14, lineHeight: 21, fontWeight: '700', color: semantic.warning, textDecorationLine: 'underline' },
  disclosures: { paddingHorizontal: 4 },
  toggle: { minHeight: 48, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  toggleText: { flexShrink: 1, fontSize: 15, lineHeight: 22, fontWeight: '700', color: semantic.text },
  opened: { gap: 14, paddingTop: 4, paddingBottom: 16, minWidth: 0 },
  rows: { gap: 8, minWidth: 0 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12, minWidth: 0 },
  label: { fontSize: 14, lineHeight: 21, color: semantic.secondary },
  value: { flexShrink: 1, minWidth: 0, fontSize: 14, lineHeight: 21, fontWeight: '600', color: semantic.text, fontVariant: ['tabular-nums'] },
  caption: { fontSize: 13, lineHeight: 19, color: semantic.secondary },
  warning: { fontSize: 14, lineHeight: 21, color: semantic.warning },
  footer: { ...getScreenContentStyle(Platform.OS), gap: 8, paddingHorizontal: 16, paddingTop: 10 },
  // Still a button's place, but plainly not one to press yet.
  unpicked: { minHeight: 54, borderRadius: 9999, paddingVertical: 15, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: semantic.border },
  unpickedText: { fontSize: 17, lineHeight: 24, fontWeight: '700', color: semantic.secondary, textAlign: 'center' },
  sheetScroll: { flexGrow: 0, flexShrink: 1 },
  sheet: { gap: 20, paddingTop: 12, paddingHorizontal: 4, paddingBottom: 8, minWidth: 0 },
  sheetHead: { gap: 6 },
  sheetTitle: { fontSize: 24, lineHeight: 34, fontWeight: '900', letterSpacing: -0.5, color: semantic.text },
  sheetWarning: { fontSize: 15, lineHeight: 22, fontWeight: '500', color: semantic.error },
  // Side by side while both fit; one under the other at large text.
  panels: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  panel: { flexGrow: 1, flexBasis: '45%', minWidth: 140, borderRadius: 16, padding: 16, gap: 10 },
  cleared: { backgroundColor: semantic.errorSurface },
  kept: { backgroundColor: semantic.secondaryActionSurface },
  panelTitle: { fontSize: 15, lineHeight: 22, fontWeight: '700' },
  clearedTitle: { color: semantic.error },
  keptTitle: { color: semantic.secondaryActionForeground },
  panelLine: { fontSize: 14, lineHeight: 20, color: semantic.text },
  actions: { flexDirection: 'row', gap: 10 },
  cancel: { flex: 1 },
  run: { flex: 2 },
});
