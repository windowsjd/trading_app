import React from 'react';
import { Linking, Platform, Text, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../../components/common/ActionPressable';
import { adMeasurement, useAdMeasurement } from './adMeasurement';
import type { AdMeasurementState } from './controller';

export function adMeasurementStatus(state: AdMeasurementState, platform: 'ios' | 'android'): string {
  if (!state.ready) return '확인 중입니다.';
  if (state.choice !== 'granted') {
    if (state.active) return '측정을 바로 중단하지 못했습니다. 앱을 다시 실행하면 측정하지 않습니다.';
    return state.choice === 'declined' ? '동의하지 않음 · 측정 꺼짐' : '미결정 · 측정 꺼짐';
  }
  if (platform === 'ios' && state.tracking?.status !== 'granted')
    return state.tracking?.status === 'undetermined'
      ? '동의함 · iOS 앱 추적 허용을 선택하면 측정할 수 있습니다.'
      : '동의함 · iOS 앱 추적 허용을 확인할 수 없어 측정이 꺼져 있습니다.';
  if (!state.active)
    return state.deferred
      ? '동의함 · 앱을 다시 실행하면 측정을 시작합니다.'
      : '동의함 · 측정을 시작하지 못했습니다. 앱을 다시 실행하면 다시 시도합니다.';
  return '동의함 · 앱 설치·실행·회원가입 완료 성과를 측정합니다.';
}

export default function AdMeasurementSettingsSection({ testID = 'settings-ad-measurement' }: { testID?: string }) {
  const state = useAdMeasurement();
  if (!state.supported) return null;
  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  const tracking = state.tracking;
  const trackingAction = platform === 'ios' && state.choice === 'granted' && tracking?.status !== 'granted'
    ? (tracking?.status === 'undetermined' && tracking.canAskAgain ? 'request' : 'settings')
    : null;
  const disabled = !state.ready || state.busy;

  return (
    <View testID={testID} style={styles.card}>
      <Text style={styles.title}>개인정보 설정</Text>
      <Text style={styles.helper}>Meta 광고 성과 측정 (선택)</Text>
      <Text testID={`${testID}-status`} style={styles.helper}>{adMeasurementStatus(state, platform)}</Text>
      <ActionPressable testID={`${testID}-notice`} accessibilityRole="button" disabled={disabled} style={styles.link}
        onPress={adMeasurement.openSettingsPrompt}>
        <Text style={styles.linkText}>설정 변경</Text>
      </ActionPressable>
      {trackingAction && (
        <ActionPressable testID={`${testID}-tracking`} accessibilityRole="button" disabled={disabled} style={styles.link}
          onPress={() => {
            if (trackingAction === 'request') void adMeasurement.requestSystemTracking();
            else void Linking.openSettings().catch(() => undefined);
          }}>
          <Text style={styles.linkText}>{trackingAction === 'request' ? 'iOS 앱 추적 허용 요청하기' : 'iOS 설정 열기'}</Text>
        </ActionPressable>
      )}
    </View>
  );
}

const styles = {
  card: {
    borderWidth: 1, borderColor: semantic.border, borderRadius: 14, padding: 16, backgroundColor: semantic.surface, gap: 8,
  },
  title: { fontSize: 18, lineHeight: 27, fontWeight: '700' as const },
  helper: { fontSize: 14, color: semantic.secondary, lineHeight: 20 },
  link: { minHeight: 44, justifyContent: 'center' as const, alignSelf: 'flex-start' as const },
  linkText: { fontSize: 14, lineHeight: 20, fontWeight: '600' as const, textDecorationLine: 'underline' as const },
};
