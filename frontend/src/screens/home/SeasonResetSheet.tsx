import React, { useEffect, useRef, useState } from 'react';
import Svg, { Path } from 'react-native-svg';
import { useQueryClient } from '@tanstack/react-query';
import { ScrollView, Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import CTAButton from '../../components/common/CTAButton';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import { SheetPortal } from '../../components/common/ScreenSheetHost';
import ErrorNotice from '../../components/states/ErrorNotice';
import { resetGeneralSeasonAccount, type GeneralSeasonCurrentDto } from '../../features/generalSeason/api';
import { useAccountLeagues } from '../../features/friendLeague/useFriendLeague';
import { classifyResetFailure, resetBlockNote, resetRefusalText } from '../../features/generalSeason/rules';
import { formatManwon } from '../../features/adRewards/rewardFlow';
import { invalidateAfterSeasonReset } from '../../features/tradingAccount/invalidation';
import { getSessionGeneration, isCurrentSession } from '../../services/api/sessionOwnership';
import { createIdempotencyKey } from '../../utils/idempotency';
import LeagueResetNotice from '../friendLeague/LeagueResetNotice';
import HomeHeaderButton from './HomeHeaderButton';

/** 초기화 in the general home's header while a season runs: it takes 보상's place. */
export function HomeResetButton({ onPress, iconOnly = false, padding }: { onPress: () => void; iconOnly?: boolean; padding?: number }) {
  const { colors } = useAppearance();
  return (
    <HomeHeaderButton testID="home-reset-button" label="초기화" accessibilityLabel="계정 초기화" iconOnly={iconOnly} padding={padding}
      onPress={onPress}
      icon={(
        <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
          <Svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke={colors.secondaryActionForeground}
            strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" focusable={false}>
            <Path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.3M3.5 3.5v4.8h4.8" />
          </Svg>
        </View>
      )} />
  );
}

/** One reset command: the season it spends and the key every retry reuses. */
type Attempt = { seasonId: string; idempotencyKey: string };
type Step =
  | { kind: 'intro' }
  | { kind: 'confirm' }
  | { kind: 'working' }
  | { kind: 'uncertain'; attempt: Attempt; failure: unknown }
  | { kind: 'refused'; failure: unknown }
  | { kind: 'done' };

/**
 * 계정 초기화 (2026-12-25): the season's one free reset, for the general
 * account. What it does is listed first, then a second screen asks once more
 * before anything is sent. The server empties the account in one transaction
 * or changes nothing: a refusal spends no reset, and an answer that never
 * arrived is asked again with the same key, which can never reset twice.
 */
export default function SeasonResetSheet({ visible, accountId, current, onClose }: {
  visible: boolean;
  accountId: string;
  current: GeneralSeasonCurrentDto | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [generation] = useState(getSessionGeneration);
  const [step, setStep] = useState<Step>({ kind: 'intro' });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  // Synchronous guard: a second tap before the next render sends nothing.
  const running = useRef(false);
  useEffect(() => {
    if (!visible) setStep((now) => (now.kind === 'working' || now.kind === 'uncertain' ? now : { kind: 'intro' }));
  }, [visible]);

  // Read while the first step is on screen, so that the last one already knows.
  const leagues = useAccountLeagues(accountId, visible);
  const reset = current?.reset ?? null;
  const seasonId = current?.season?.id ?? null;
  const blocked = reset ? resetBlockNote(reset) : '진행 중인 시즌이 없어 초기화할 수 없어요.';
  const target = formatManwon(reset?.targetKrwBalance);
  const busy = step.kind === 'working';

  const close = () => {
    if (busy) return;
    // It may have been applied: show what the server holds now.
    if (step.kind === 'uncertain') void invalidateAfterSeasonReset(queryClient, accountId);
    onClose();
  };

  const submit = async (attempt: Attempt) => {
    if (running.current) return;
    running.current = true;
    setStep({ kind: 'working' });
    const mine = () => alive.current && isCurrentSession(generation);
    try {
      await resetGeneralSeasonAccount(accountId, attempt);
      await invalidateAfterSeasonReset(queryClient, accountId);
      if (mine()) setStep({ kind: 'done' });
    } catch (failure) {
      if (!mine()) return;
      if (classifyResetFailure(failure) === 'uncertain') {
        setStep({ kind: 'uncertain', attempt, failure });
      } else {
        setStep({ kind: 'refused', failure });
        void invalidateAfterSeasonReset(queryClient, accountId);
      }
    } finally {
      running.current = false;
    }
  };
  const start = () => {
    if (seasonId && !blocked) void submit({ seasonId, idempotencyKey: createIdempotencyKey('season_reset') });
  };

  return (
    <SheetPortal>
      <InlineBottomSheet testID="season-reset-sheet" title="계정 초기화" visible={visible} dismissible={!busy} onClose={close}>
        <ScrollView style={styles.scroll} bounces={false}>
          <View style={styles.body}>
            {step.kind === 'done' ? (
              <View testID="season-reset-done" style={styles.body} accessibilityLiveRegion="polite">
                <Text accessibilityRole="header" style={styles.title}>계정을 초기화했어요.</Text>
                <Text style={styles.text}>{target}으로 다시 시작해요. 순위는 잠시 후 새로 집계돼요.</Text>
                <CTAButton testID="season-reset-close" label="확인" onPress={close} />
              </View>
            ) : step.kind === 'uncertain' ? (
              <View testID="season-reset-uncertain" style={styles.body}>
                <Text accessibilityRole="header" style={styles.title}>결과를 확인하지 못했어요.</Text>
                <Text style={styles.text}>같은 요청으로 다시 확인해요. 이미 초기화됐다면 두 번 초기화되지 않아요.</Text>
                <ErrorNotice error={step.failure} message="네트워크 상태를 확인한 뒤 결과를 다시 확인해주세요." style={styles.warning} />
                <CTAButton testID="season-reset-recheck" label="결과 확인" onPress={() => void submit(step.attempt)} />
              </View>
            ) : step.kind === 'confirm' || step.kind === 'working' ? (
              <View testID="season-reset-confirm" style={styles.body}>
                <Text accessibilityRole="header" style={styles.title}>정말 초기화할까요?</Text>
                <Text style={styles.text}>
                  지금 가진 현금, 보유종목, 선물 포지션이 모두 사라지고 {target}으로 바뀌어요. 되돌릴 수 없어요.
                </Text>
                <LeagueResetNotice leagues={leagues} />
                <View style={styles.actions}>
                  <View style={styles.flex}>
                    <CTAButton testID="season-reset-cancel" label="취소" variant="neutral" state={busy ? 'disabled' : 'enabled'}
                      onPress={() => setStep({ kind: 'intro' })} />
                  </View>
                  <View style={styles.flex}>
                    <CTAButton testID="season-reset-run" label="초기화" state={busy ? 'loading' : blocked ? 'disabled' : 'enabled'} onPress={start} />
                  </View>
                </View>
              </View>
            ) : (
              <>
                {step.kind === 'refused' ? (
                  <View testID="season-reset-refused">
                    <Text style={styles.warningTitle}>초기화하지 못했어요. 자산과 무료 횟수는 그대로예요.</Text>
                    <ErrorNotice error={step.failure} message={resetRefusalText(step.failure)} style={styles.warning} />
                  </View>
                ) : null}
                <Text testID="season-reset-remaining" accessibilityRole="header" style={styles.title}>
                  이번 시즌 무료 초기화 {reset?.remaining ?? 0}회 남음
                </Text>
                <View style={styles.list}>
                  {[
                    ['시작 자산', target],
                    ['보유종목·선물 포지션', '모두 정리'],
                    ['미체결·조건 주문', '모두 취소'],
                    ['개인·시즌 수익률', '0%부터'],
                    ['거래 기록·지난 시즌 결과', '그대로 보존'],
                  ].map(([label, value]) => (
                    <View key={label} style={styles.row} accessible accessibilityLabel={`${label} ${value}`}>
                      <Text style={styles.label}>{label}</Text>
                      <Text style={styles.value}>{value}</Text>
                    </View>
                  ))}
                </View>
                {blocked ? <Text testID="season-reset-blocked" style={styles.text}>{blocked}</Text> : null}
                <CTAButton testID="season-reset-start" label="초기화하기" state={blocked ? 'disabled' : 'enabled'}
                  onPress={() => setStep({ kind: 'confirm' })} />
              </>
            )}
          </View>
        </ScrollView>
      </InlineBottomSheet>
    </SheetPortal>
  );
}

// Plain objects: screen harnesses load this with minimal react-native mocks.
const styles = {
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { gap: 14, paddingBottom: 8, minWidth: 0 },
  title: { fontSize: 18, lineHeight: 26, fontWeight: '700' as const, color: semantic.text },
  text: { fontSize: 14, lineHeight: 21, color: semantic.secondary },
  warningTitle: { fontSize: 14, lineHeight: 21, fontWeight: '700' as const, color: semantic.warning },
  warning: { fontSize: 13, lineHeight: 19, color: semantic.warning },
  list: { gap: 10, minWidth: 0 },
  row: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, justifyContent: 'space-between' as const, columnGap: 12, minWidth: 0 },
  label: { fontSize: 14, lineHeight: 21, color: semantic.secondary },
  value: { flexShrink: 1, minWidth: 0, fontSize: 14, lineHeight: 21, fontWeight: '600' as const, color: semantic.text },
  actions: { flexDirection: 'row' as const, gap: 10 },
  flex: { flex: 1, minWidth: 0 },
};
