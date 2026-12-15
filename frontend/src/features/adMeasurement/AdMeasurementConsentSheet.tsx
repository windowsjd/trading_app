import React, { useState } from 'react';
import { Linking, ScrollView, Switch, Text, View } from '../../theme/native';
import { useAppearance } from '../../theme/appearance';
import { useSafeAreaInsets } from '../../theme/safeArea';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../../components/common/ActionPressable';
import InlineBottomSheet from '../../components/common/InlineBottomSheet';
import CTAButton from '../../components/common/CTAButton';
import { AD_MEASUREMENT_NOTICE as notice, AD_MEASUREMENT_TRANSFER as transfer, type ConsentChoice } from './consent';

type Props = {
  requiresAnswer: boolean;
  savedChoice: ConsentChoice | null;
  busy: boolean;
  platform: 'ios' | 'android';
  onSave: (choice: ConsentChoice) => void;
  onClose: () => void;
  testID?: string;
};

export default function AdMeasurementConsentSheet({
  requiresAnswer, savedChoice, busy, platform, onSave, onClose, testID = 'ad-measurement-consent',
}: Props) {
  const { colors } = useAppearance();
  const { left, right } = useSafeAreaInsets();
  const [editingLaunch, setEditingLaunch] = useState(false);
  const [enabled, setEnabled] = useState(savedChoice === 'granted');
  const [expanded, setExpanded] = useState(false);
  const editing = !requiresAnswer || editingLaunch;
  const sideInsets = { paddingLeft: left, paddingRight: right };

  function back() {
    if (busy) return;
    if (editingLaunch) {
      setEditingLaunch(false);
      setEnabled(savedChoice === 'granted');
      setExpanded(false);
    } else if (!requiresAnswer) onClose();
  }

  return (
    <InlineBottomSheet visible onClose={back} dismissible={editing && !busy} testID={testID} floating>
      <ScrollView
        key={editing ? 'settings' : 'notice'}
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingLeft: left + 4, paddingRight: right + 4 }]}
      >
        <Text accessibilityRole="header" style={styles.title}>{editing ? '개인정보 설정' : notice.title}</Text>
        {editing && (
          <View style={styles.switchRow}>
            <View style={styles.switchDescription}>
              <Text style={styles.label}>Meta 광고 성과 측정</Text>
              <Text style={styles.body}>앱 설치·실행·회원가입에 대한 광고 성과 측정 및 최적화</Text>
            </View>
            <Switch
              testID={`${testID}-switch`}
              accessibilityLabel="Meta 광고 성과 측정"
              trackColor={{ false: colors.border, true: colors.secondaryActionSurface }}
              thumbColor={enabled ? colors.secondaryActionForeground : colors.text}
              ios_backgroundColor={colors.border}
              value={enabled}
              disabled={busy}
              onValueChange={setEnabled}
            />
          </View>
        )}
        <Text style={styles.body}>{notice.lead}</Text>
        <Text style={styles.body}>{notice.itemsSummary}</Text>
        <Text style={styles.body}>
          <Text style={styles.label}>국외 이전 및 보유 </Text>
          {transfer.transfer}. {transfer.retention}.
        </Text>
        <Text style={styles.body}>{notice.refusal}{!editing && ` ${notice.settingsHint}`}</Text>
        {platform === 'ios' && <Text style={styles.body}>{notice.iosSummary}</Text>}
        <ActionPressable
          testID={`${testID}-detail`}
          accessibilityRole="button"
          aria-expanded={expanded}
          style={styles.disclosure}
          onPress={() => setExpanded((value) => !value)}
        >
          <Text style={styles.label}>개인정보 처리 상세 안내 {expanded ? '접기' : '펼치기'}</Text>
        </ActionPressable>
        {expanded && (
          <View style={styles.details} testID={`${testID}-detail-content`}>
            <Text style={styles.label}>제3자 제공 및 국외 이전</Text>
            <Text style={styles.body}>받는 자 및 목적 · {transfer.recipient}, {transfer.purpose}</Text>
            <Text style={styles.body}>제공 항목 · {transfer.items}</Text>
            <Text style={styles.body}>국가·시기·방법 · {transfer.transfer}</Text>
            <Text style={styles.body}>보유 및 이용 기간 · {transfer.retention}</Text>
            <ActionPressable accessibilityRole="link" style={styles.link} onPress={() => void Linking.openURL(transfer.privacyUrl).catch(() => undefined)}>
              <Text style={styles.linkText}>{notice.privacyPolicy}</Text>
            </ActionPressable>
            <ActionPressable accessibilityRole="link" style={styles.link} onPress={() => void Linking.openURL(transfer.privacyContactUrl).catch(() => undefined)}>
              <Text style={styles.linkText}>{notice.contact}</Text>
            </ActionPressable>
            <Text style={styles.body}>{notice.excluded}</Text>
            <Text style={styles.body}>{notice.withdrawal}</Text>
            <Text style={styles.body}>{platform === 'ios' ? notice.ios : notice.android}</Text>
          </View>
        )}
      </ScrollView>
      <View style={[styles.actions, sideInsets]}>
        <CTAButton
          testID={`${testID}-${editing ? 'back' : 'settings'}`}
          label={editing ? '뒤로' : '설정 변경'}
          variant="secondary" style={styles.action} state={busy ? 'disabled' : 'enabled'}
          onPress={editing ? back : () => { setExpanded(false); setEditingLaunch(true); }}
        />
        <CTAButton
          testID={`${testID}-${editing ? 'save' : 'agree'}`}
          label={editing ? '설정 저장' : '동의'}
          variant="secondary" style={styles.action} state={busy ? 'loading' : 'enabled'}
          onPress={() => onSave(editing && !enabled ? 'declined' : 'granted')}
        />
      </View>
    </InlineBottomSheet>
  );
}

const styles = {
  scroll: { flexShrink: 1 },
  content: { gap: 8, paddingHorizontal: 4, paddingBottom: 4 },
  title: { fontSize: 18, lineHeight: 26, fontWeight: '700' as const },
  body: { fontSize: 14, lineHeight: 21 },
  label: { fontSize: 14, lineHeight: 21, fontWeight: '700' as const },
  switchRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, paddingVertical: 8 },
  switchDescription: { flex: 1, minWidth: 0, gap: 4 },
  disclosure: { minHeight: 44, justifyContent: 'center' as const, borderTopWidth: 1, borderColor: semantic.border },
  details: { gap: 8, padding: 12, borderWidth: 1, borderColor: semantic.border, borderRadius: 12 },
  link: { minHeight: 44, justifyContent: 'center' as const, alignSelf: 'flex-start' as const },
  linkText: { fontSize: 14, lineHeight: 21, textDecorationLine: 'underline' as const },
  actions: { flexDirection: 'row' as const, gap: 8, paddingTop: 4 },
  action: { flex: 1, minWidth: 0, paddingHorizontal: 4 },
};
