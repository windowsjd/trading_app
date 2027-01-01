import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Image, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from '../../theme/native';
import { brandAccent, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import type { FriendLeagueStackParamList } from '../../app/navigation/types';
import ActionPressable from '../../components/common/ActionPressable';
import ErrorNotice from '../../components/states/ErrorNotice';
import { refreshAfterBlock } from '../../features/blocks/refreshAfterBlock';
import type { CommunityReasonCode } from '../../features/community/api';
import { reportLeague } from '../../features/friendLeague/api';
import { LEAGUE_REPORT_REASONS, REPORT_NOTE_MAX, reportSubject } from '../../features/friendLeague/report';
import { useFocusedInputScroll } from '../../hooks/useFocusedInputScroll';
import { LEAGUE_COLORS } from './leagueColors';
import LeagueFrame from './LeagueFrame';
import LeagueIcon from './LeagueIcon';
import { CheckMark, Footer, LeagueButton, PAGE } from './LeagueParts';

/** 12 신고하기: what is reported, why, and whether to block that person as well. */
export default function LeagueReportScreen({ navigation, route }: NativeStackScreenProps<FriendLeagueStackParamList, 'LeagueReport'>) {
  const { leagueId, target } = route.params;
  const { mode, colors } = useAppearance();
  const client = useQueryClient();
  const keyboard = useFocusedInputScroll();
  const { nickname, canBlock, label, text, photos } = reportSubject(target);
  const [reason, setReason] = useState<CommunityReasonCode | null>(null);
  const [note, setNote] = useState('');
  const [block, setBlock] = useState(canBlock);
  const report = useMutation({
    mutationFn: (chosen: CommunityReasonCode) => reportLeague(leagueId, {
      ...(target.kind === 'message' ? { messageId: target.message.messageId } : { memberId: target.member.memberId }),
      reason: chosen, block, ...(note.trim() ? { note: note.trim() } : {}),
    }),
    retry: false,
    onSuccess: ({ blocked }) => { if (blocked) refreshAfterBlock(client); },
  });
  const leave = () => { if (navigation.canGoBack()) navigation.goBack(); };
  const { ink } = brandAccent[mode];

  if (report.data) {
    const { replayed, blocked } = report.data;
    return (
      <LeagueFrame testID="league-report" title="신고하기">
        <View testID="league-report-done" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 8 }}>
          <CheckMark on size={48} />
          <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={{ marginTop: 12, textAlign: 'center', fontSize: 20, lineHeight: 30, fontWeight: '700' }}>
            {!replayed ? '신고를 접수했어요' : target.kind === 'message' ? '이미 신고한 메시지예요' : '이미 신고한 멤버예요'}
          </Text>
          <Text style={{ textAlign: 'center', fontSize: 15, lineHeight: 24, color: semantic.secondary }}>
            {replayed ? '운영팀이 확인하고 있어요.' : '운영팀이 내용을 확인할게요.'}
            {blocked ? `\n${nickname}님의 메시지와 글은 이제 보이지 않아요. 차단은 MY › 설정 › 차단한 사용자에서 풀 수 있어요.` : ''}
          </Text>
        </View>
        <Footer><LeagueButton testID="league-report-close" label="확인" onPress={leave} /></Footer>
      </LeagueFrame>
    );
  }
  return (
    <LeagueFrame testID="league-report" title="신고하기">
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView ref={keyboard.scrollRef} onScroll={keyboard.onScroll} scrollEventThrottle={16} keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: PAGE, paddingTop: 18, paddingBottom: 12 }}>
          <View testID="league-report-target" accessible accessibilityLabel={[label, text, photos.length ? `사진 ${photos.length}장` : ''].filter(Boolean).join(', ')}
            style={{ borderRadius: 14, paddingVertical: 12, paddingHorizontal: 16, backgroundColor: LEAGUE_COLORS[mode].band }}>
            <Text style={{ fontSize: 13, lineHeight: 19, color: semantic.secondary }}>{label}</Text>
            {text ? <Text numberOfLines={6} style={{ marginTop: 2, fontSize: 15, lineHeight: 23 }}>{text}</Text> : null}
            {photos.length ? (
              <View style={{ marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {photos.map((photo) => <Image key={photo.url} source={{ uri: photo.url }} resizeMode="cover" style={{ width: 64, height: 64, borderRadius: 8 }} />)}
              </View>
            ) : null}
          </View>

          <Text accessibilityRole="header" style={{ marginTop: 22, marginBottom: 6, fontSize: 18, lineHeight: 26, fontWeight: '700' }}>신고하는 이유가 뭔가요?</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="신고하는 이유">
            {LEAGUE_REPORT_REASONS.map((item) => {
              const on = item.code === reason;
              return (
                <ActionPressable key={item.code} testID={`league-report-${item.code}`} feedback="selection" accessibilityRole="radio" disabled={report.isPending}
                  accessibilityLabel={item.note ? `${item.label}, ${item.note}` : item.label} accessibilityState={{ checked: on, disabled: report.isPending }} aria-checked={on}
                  onPress={() => { report.reset(); setReason(item.code); }}
                  style={{ minHeight: 48, borderRadius: 12, marginHorizontal: -8, paddingHorizontal: 8, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <View style={{ width: 24, height: 24, borderRadius: 12, flexShrink: 0, borderWidth: on ? 7 : 2, borderColor: on ? ink : LEAGUE_COLORS[mode].line }} />
                  <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 }}>
                    <Text style={{ fontSize: 16, lineHeight: 23, fontWeight: '500' }}>{item.label}</Text>
                    {item.note ? <Text style={{ fontSize: 13, lineHeight: 19, color: semantic.secondary }}>{item.note}</Text> : null}
                  </View>
                </ActionPressable>
              );
            })}
          </View>
          <TextInput testID="league-report-note" accessibilityLabel="자세한 내용, 선택" placeholder="자세한 내용 (선택)" value={note} editable={!report.isPending}
            onChangeText={(value) => { report.reset(); setNote(value); }} maxLength={REPORT_NOTE_MAX} multiline {...(Platform.OS === 'web' ? { rows: 1 } : {})}
            onFocus={(event) => keyboard.onInputFocus(event.currentTarget as unknown as React.ComponentRef<typeof View>)} onBlur={keyboard.onInputBlur}
            style={{ marginTop: 10, minHeight: 48, maxHeight: 132, borderWidth: 1, borderColor: LEAGUE_COLORS[mode].ahead, borderRadius: 12, paddingHorizontal: 16,
              paddingTop: 12, paddingBottom: 12, fontSize: 15, lineHeight: 22, backgroundColor: semantic.surface }} />
          {canBlock ? (
            <ActionPressable testID="league-report-block" feedback="selection" accessibilityRole="checkbox" accessibilityLabel="이 사람 차단하기, 메시지와 글이 나에게 보이지 않아요"
              accessibilityState={{ checked: block, disabled: report.isPending }} aria-checked={block} disabled={report.isPending} onPress={() => setBlock((on) => !on)}
              style={{ marginTop: 14, minHeight: 48, borderRadius: 12, marginHorizontal: -8, paddingHorizontal: 9, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 13 }}>
              <View style={{ width: 22, height: 22, borderRadius: 4, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderWidth: block ? 0 : 2,
                borderColor: LEAGUE_COLORS[mode].line, backgroundColor: block ? ink : 'transparent' }}>
                {block ? <LeagueIcon name="check" size={18} strokeWidth={3} color={mode === 'dark' ? '#0b1730' : '#ffffff'} /> : null}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 15, lineHeight: 22, fontWeight: '700' }}>이 사람 차단하기</Text>
                <Text style={{ fontSize: 13, lineHeight: 19, color: semantic.secondary }}>메시지와 글이 나에게 보이지 않아요</Text>
              </View>
            </ActionPressable>
          ) : null}
        </ScrollView>
        <Footer>
          {report.isError ? <ErrorNotice testID="league-report-error" error={report.error} style={{ fontSize: 13, lineHeight: 20, color: colors.warning }} /> : null}
          <LeagueButton testID="league-report-submit" label="신고하기" state={report.isPending ? 'loading' : reason ? 'enabled' : 'disabled'}
            onPress={() => { if (reason && !report.isPending) report.mutate(reason); }} />
        </Footer>
      </KeyboardAvoidingView>
    </LeagueFrame>
  );
}
