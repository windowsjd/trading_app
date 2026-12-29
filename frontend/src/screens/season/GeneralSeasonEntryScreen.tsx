import React, { useEffect, useRef, useState } from 'react';
import { usePreventRemove, type NavigatorScreenParams } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { StyleSheet, View } from '../../theme/native';
import { SafeAreaView } from '../../theme/safeArea';
import { semantic } from '../../theme/tokens';
import type { GeneralSeasonEntryScreenProps, MainTabParamList } from '../../app/navigation/types';
import { resetToHome } from '../../app/navigation/seasonRouting';
import ErrorState from '../../components/states/ErrorState';
import WhaleLoader from '../../components/states/WhaleLoader';
import { QUERY_KEYS } from '../../constants/queryKeys';
import {
  enterGeneralSeason,
  type GeneralSeasonChoice,
  type GeneralSeasonCurrentDto,
  type GeneralSeasonStandingDto,
} from '../../features/generalSeason/api';
import { classifyEntryFailure, isSeasonEntryRequired, standingNote } from '../../features/generalSeason/rules';
import { useGeneralSeason } from '../../features/generalSeason/useGeneralSeason';
import { invalidateAfterSeasonReset } from '../../features/tradingAccount/invalidation';
import { getSessionGeneration, isCurrentSession } from '../../services/api/sessionOwnership';
import { formatFixedSignedPercent } from '../../utils/format';
import SeasonEntryChoice from './SeasonEntryChoice';
import SeasonEntryDone from './SeasonEntryDone';
import SeasonEntryIntro from './SeasonEntryIntro';
import SeasonEntryOpening, { type OpeningKind } from './SeasonEntryOpening';
import SeasonEntryStart from './SeasonEntryStart';
import { DarkStage, EntryHeader } from './entryStage';
import { useUntouchedAccount } from './untouchedAccount';

type Navigation = GeneralSeasonEntryScreenProps['navigation'];
type Attempt = { seasonId: string; choice: GeneralSeasonChoice };
/** Where the attempt was made: its success is told on that path, whatever `/current` says by then. */
type Origin = { seasonName: string; from: 'choice' | 'start' };
type Step =
  | { kind: 'idle' }
  | { kind: 'working'; attempt: Attempt }
  | { kind: 'uncertain' | 'refused'; attempt: Attempt; failure: unknown }
  | { kind: 'done'; origin: Origin; baselineKrw: string };

const PENDING_RANK = '순위는 잠시 후부터 집계돼요.';
const UNRANKED_START = '순위에 포함되지 않아요. 시즌 중 무료 초기화로 다시 시작할 수 있어요.';
const nothing = () => undefined;

/**
 * 새 시즌 참여 (2026-12-25, screens of 2026-12-28): the general account's first
 * entry into the running season. An opening, then either the choice between
 * 이어가기 and 초기화 or — for an account that has nothing to choose about —
 * what it starts with, then the end. Seeing any of it enters nothing: the
 * season starts for this member when the server confirms the request, and the
 * server alone knows whether it did (another device, a lost answer, a restart).
 */
export default function GeneralSeasonEntryScreen({ navigation }: GeneralSeasonEntryScreenProps) {
  const { accountId, query, current } = useGeneralSeason();
  const close = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else resetToHome(navigation);
  };
  if (accountId && !current) {
    return query.isError ? (
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.failed}>
        <EntryHeader kind="close" tone="screen" onPress={close} />
        <ErrorState error={query.error} title="시즌 정보를 불러오지 못했습니다." message="네트워크 상태를 확인한 뒤 다시 시도해주세요."
          onRetry={() => void query.refetch()} />
      </SafeAreaView>
    ) : (
      <DarkStage testID="season-entry-loading" header={<EntryHeader kind="close" tone="stage" onPress={close} />} contentStyle={styles.loading}>
        <View><WhaleLoader tone="onAction" accessibilityLabel="시즌 정보를 불러오는 중" /></View>
      </DarkStage>
    );
  }
  return <SeasonEntry key={accountId ?? ''} accountId={accountId} current={current} navigation={navigation} onClose={close} />;
}

function SeasonEntry({ accountId, current, navigation, onClose }: {
  accountId: string | null;
  current: GeneralSeasonCurrentDto | null;
  navigation: Navigation;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [generation] = useState(getSessionGeneration);
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  // Past the opening of WHICH season: another season begins at its own opening.
  const [passed, setPassed] = useState<{ seasonId: string; to: Origin['from'] } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  // Synchronous guard: a second tap before the next render sends nothing.
  const running = useRef(false);

  const submit = async (attempt: Attempt, origin: Origin) => {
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
      if (mine()) setStep({ kind: 'done', origin, baselineKrw: entered.baselineKrw });
    } catch (failure) {
      if (!isCurrentSession(generation)) return;
      if (alive.current) setStep({ kind: classifyEntryFailure(failure) === 'uncertain' ? 'uncertain' : 'refused', attempt, failure });
      // Entered on another device, another season now, or perhaps applied: show what the server holds.
      void refresh();
    } finally {
      running.current = false;
    }
  };

  const season = accountId && isSeasonEntryRequired(current) ? current?.season ?? null : null;
  const previous = current?.previous ?? null;
  const offer = current?.entry ?? null;
  const untouched = useUntouchedAccount({
    accountId: accountId ?? '', seasonId: season?.id ?? '', target: offer?.targetKrwBalance ?? null,
    // My result of the season before leads to the choice whatever the account holds.
    enabled: !!season && !previous?.result,
  });
  const kind: OpeningKind = previous?.result ? 'result' : untouched === null ? 'reading' : untouched ? 'untouched' : 'plain';
  const place = season && passed?.seasonId === season.id ? passed.to : 'opening';

  const goTab = (params: NavigatorScreenParams<MainTabParamList>) => {
    if (navigation.canGoBack()) navigation.navigate('MainTabs', params, { pop: true });
    else navigation.reset({ index: 0, routes: [{ name: 'MainTabs', params }] });
  };
  const goHome = () => goTab({ screen: 'HomeTab', params: { screen: 'Home', pop: true } });
  const goMarket = () => goTab({ screen: 'MarketTab', params: { screen: 'Market', pop: true } });
  const toOpening = () => {
    setPassed(null);
    setStep((now) => (now.kind === 'refused' ? { kind: 'idle' } : now));
  };

  // Back — the arrow, Android's button, the iOS swipe — is a step back while
  // there is one, nothing while a request is out, and Home after the intro.
  const introduced = step.kind === 'done' && step.origin.from === 'start';
  const back = step.kind === 'working' ? nothing : introduced ? goHome : step.kind !== 'done' && place !== 'opening' ? toOpening : null;
  usePreventRemove(back !== null, ({ data: { action } }) => {
    if (action.type === 'GO_BACK' || action.type === 'POP') back?.();
    // A sign-out, an account switch or a push tap leaves whatever this shows.
    else navigation.dispatch(action);
  });

  if (step.kind === 'done') {
    const { origin, baselineKrw } = step;
    if (introduced) return <SeasonEntryIntro name={origin.seasonName} onMarket={goMarket} onHome={goHome} />;
    const ranks = Number(baselineKrw) > 0;
    return (
      <SeasonEntryDone testID="season-entry-done" title={`${origin.seasonName}에\n참여했어요`} onClose={onClose}
        start={{ baselineKrw, rate: ranks ? formatFixedSignedPercent('0') : '-' }} note={ranks ? PENDING_RANK : UNRANKED_START} />
    );
  }
  if (accountId && season) {
    // An answer about another season says nothing about this one.
    const about = 'attempt' in step && step.attempt.seasonId === season.id ? step : null;
    const answer = about && about.kind !== 'working' ? about : null;
    const working = step.kind === 'working';
    const enter = (choice: GeneralSeasonChoice, from: Origin['from']) =>
      void submit({ seasonId: season.id, choice }, { seasonName: season.name, from });
    const recheck = (from: Origin['from']) => { if (about) enter(about.attempt.choice, from); };
    if (place === 'start' && offer) {
      return (
        <SeasonEntryStart season={season} target={offer.targetKrwBalance} working={working} answer={answer} onBack={toOpening}
          onEnter={() => enter('carry_over', 'start')} onRecheck={() => recheck('start')} />
      );
    }
    if (place !== 'opening') {
      return (
        <SeasonEntryChoice accountId={accountId} offer={offer} settledBefore={previous?.state === 'settled'} answer={answer} onBack={toOpening}
          sent={about && about.kind !== 'refused' ? { choice: about.attempt.choice, working } : null}
          onEnter={(choice) => enter(choice, 'choice')} onRecheck={() => recheck('choice')}
          onPick={() => setStep((now) => (now.kind === 'refused' ? { kind: 'idle' } : now))} />
      );
    }
    return (
      <SeasonEntryOpening kind={kind} season={season} previous={previous} onClose={onClose}
        onNext={() => setPassed({ seasonId: season.id, to: kind === 'untouched' ? 'start' : 'choice' })} />
    );
  }
  const me = current?.state === 'active' && current.me?.baselineReason ? current.me : null;
  if (me) {
    return (
      <SeasonEntryDone testID="season-entry-entered" title="이미 이번 시즌에 참여하고 있어요." onClose={onClose}
        start={{ baselineKrw: me.baselineKrw, rate: Number(me.baselineKrw) > 0 ? formatFixedSignedPercent(me.returnRate) : '-' }} note={enteredNote(me)} />
    );
  }
  return (
    <SeasonEntryDone testID="season-entry-none" title="지금 참여할 시즌이 없어요." onClose={onClose}
      note="시즌이 끝났거나 아직 시작하지 않았어요. 자산은 그대로예요." />
  );
}

/** Why a member who already takes part has no rank to look at yet; nothing once there is one. */
function enteredNote(me: GeneralSeasonStandingDto): string | null {
  if (me.rank !== null) return null;
  if (me.baselineKrw !== null && Number(me.baselineKrw) <= 0) return UNRANKED_START;
  return me.state === 'unranked' ? standingNote(me) : PENDING_RANK;
}

const styles = StyleSheet.create({
  failed: { flex: 1, backgroundColor: semantic.screen },
  loading: { alignItems: 'center', justifyContent: 'center' },
});
