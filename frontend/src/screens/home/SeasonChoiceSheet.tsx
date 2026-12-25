import React, { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ScrollView, Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../../components/common/ActionPressable';
import CTAButton from '../../components/common/CTAButton';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import { SheetPortal } from '../../components/common/ScreenSheetHost';
import ErrorNotice from '../../components/states/ErrorNotice';
import { QUERY_KEYS } from '../../constants/queryKeys';
import {
  putGeneralSeasonChoice,
  type GeneralSeasonChoice,
  type GeneralSeasonCurrentDto,
  type GeneralSeasonNextDto,
} from '../../features/generalSeason/api';
import { CHOICE_LABEL, seasonStartText } from '../../features/generalSeason/rules';
import { getSessionGeneration, isCurrentSession } from '../../services/api/sessionOwnership';

const EFFECT: Record<GeneralSeasonChoice, string> = {
  carry_over: '현금, 보유종목, 포지션과 주문을 그대로 가져가요. 개인 수익률도 이어져요.',
  reset: '시즌이 시작될 때 지금 자산과 주문을 모두 정리하고 1,000만 원으로 시작해요. 개인 수익률도 0%부터예요.',
};

/**
 * 다음 시즌 시작 방법 (2026-12-25): 이어가기 or 초기화 for a general season
 * that has not started. The server keeps the choice, applies the last one at
 * the start, and until then it can be opened and changed here. Nothing about
 * the account changes when it is saved.
 */
export default function SeasonChoiceSheet({ visible, accountId, next, onClose }: {
  visible: boolean;
  accountId: string;
  next: GeneralSeasonNextDto;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [generation] = useState(getSessionGeneration);
  const [picked, setPicked] = useState<GeneralSeasonChoice>(next.choice);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const running = useRef(false);
  // Each opening starts from what the server holds.
  const stored = next.choice;
  useEffect(() => {
    if (visible) return;
    setPicked(stored);
    setFailure(null);
  }, [visible, stored]);

  const start = seasonStartText(next.season.startAt);
  const unchanged = !!next.chosenAt && picked === stored;
  const save = async () => {
    if (running.current) return;
    if (unchanged) { onClose(); return; }
    running.current = true;
    setSaving(true);
    setFailure(null);
    const key = QUERY_KEYS.tradingAccount.generalSeason.current(accountId);
    const mine = () => alive.current && isCurrentSession(generation);
    try {
      const saved = await putGeneralSeasonChoice(next.season.id, picked);
      if (!mine()) return;
      queryClient.setQueryData<GeneralSeasonCurrentDto>(key, (data) => (data ? { ...data, next: saved } : data));
      onClose();
    } catch (caught) {
      if (!mine()) return;
      setFailure(caught);
      // The period may have closed, or the season changed: show what is true now.
      void queryClient.invalidateQueries({ queryKey: key });
    } finally {
      running.current = false;
      if (alive.current) setSaving(false);
    }
  };

  return (
    <SheetPortal>
      <InlineBottomSheet testID="season-choice-sheet" title="다음 시즌 시작 방법" visible={visible} dismissible={!saving} onClose={onClose}>
        <ScrollView style={styles.scroll} bounces={false}>
          <View style={styles.body}>
            <Text testID="season-choice-season" style={styles.text}>{next.season.name} · {start} 시작</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="다음 시즌 시작 방법" style={styles.options}>
              {(['carry_over', 'reset'] as const).map((choice) => {
                const selected = picked === choice;
                return (
                  <ActionPressable key={choice} testID={`season-choice-${choice}`} feedback="selection" accessibilityRole="radio"
                    accessibilityLabel={`${CHOICE_LABEL[choice]}, ${EFFECT[choice]}`} accessibilityState={{ checked: selected, disabled: saving }}
                    aria-checked={selected} disabled={saving} onPress={() => setPicked(choice)}
                    style={[styles.option, selected && styles.optionSelected]}>
                    <Text style={[styles.optionTitle, selected && styles.optionTitleSelected]}>{CHOICE_LABEL[choice]}</Text>
                    <Text style={styles.text}>{EFFECT[choice]}</Text>
                  </ActionPressable>
                );
              })}
            </View>
            <Text style={styles.text}>
              시즌 수익률은 어느 쪽이든 0%에서 시작해요. {start} 전까지 언제든 바꿀 수 있고, 무료 초기화 횟수는 쓰지 않아요.
            </Text>
            {failure ? <ErrorNotice testID="season-choice-error" error={failure} style={styles.warning} /> : null}
            <CTAButton testID="season-choice-save" label={`${CHOICE_LABEL[picked]}로 시작하기`} state={saving ? 'loading' : 'enabled'}
              onPress={() => void save()} />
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
  text: { fontSize: 14, lineHeight: 21, color: semantic.secondary },
  warning: { fontSize: 13, lineHeight: 19, color: semantic.warning },
  options: { gap: 10 },
  // Reserve the outline in both states so choosing one doesn't move the other.
  option: { gap: 4, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: 'transparent', backgroundColor: semantic.raised, minWidth: 0 },
  optionSelected: { backgroundColor: semantic.secondaryActionSurface, borderColor: semantic.secondaryActionForeground },
  optionTitle: { fontSize: 16, lineHeight: 24, fontWeight: '700' as const, color: semantic.text },
  optionTitleSelected: { color: semantic.secondaryActionForeground },
};
