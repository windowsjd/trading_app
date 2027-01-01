import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';
import { ScrollView, Text, View, type ScrollViewProps } from '../../theme/native';
import { brandAccent, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import { LEAGUE_COLORS } from './leagueColors';
import { Headline, LeagueButton, PAGE, TextLink } from './LeagueParts';

const FACTS = [
  ['인원', '최대 50명, 초대 링크로 모여요'],
  ['자산', '지금 쓰는 계좌 그대로, 가상 돈으로 해요'],
  ['공개', '친구에게는 수익률만 보여요'],
] as const;

/** 03: no league yet. */
export default function LeagueEmpty({ refreshControl, formerResults, onCreate, onJoin, onResults, children }: {
  refreshControl: ScrollViewProps['refreshControl']; formerResults: boolean;
  onCreate: () => void; onJoin: () => void; onResults: () => void; children?: React.ReactNode;
}) {
  const { mode, colors } = useAppearance();
  const { ink } = brandAccent[mode];
  return (
    <ScrollView testID="league-empty" refreshControl={refreshControl} style={{ flex: 1, backgroundColor: semantic.screen }}
      contentContainerStyle={{ flexGrow: 1, paddingHorizontal: PAGE, paddingTop: 28, paddingBottom: 20 }}>
      {children}
      <Headline lines={['친구랑 2주 동안', '수익률을 겨뤄봐요']} />
      <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden
        style={{ marginTop: 22, marginBottom: 14, aspectRatio: 350 / 150, maxHeight: 200, alignSelf: 'center', width: '100%', maxWidth: 467 }}>
        <Svg width="100%" height="100%" viewBox="0 0 350 150" fill="none" focusable={false}>
          <Path d="M8 104H342" stroke={LEAGUE_COLORS[mode].zero} strokeWidth={1} strokeDasharray="3 4" />
          <Path d="M8 104L46 112L84 82L122 90L160 56L198 70L236 38L274 54" stroke={colors.text} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
          <Path d="M8 104L46 88L84 94L122 66L160 72L198 50L236 58L274 34" stroke={ink} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
          <Circle cx={274} cy={54} r={5} fill={colors.text} />
          <Circle cx={274} cy={34} r={7} fill={ink} />
        </Svg>
        <LineName label="나" top={31} color={ink} />
        <LineName label="친구" top={57} color={colors.text} />
      </View>
      {FACTS.map(([label, value]) => (
        <View key={label} style={{ flexDirection: 'row', gap: 14, paddingVertical: 9 }}>
          <Text style={{ width: 64, fontSize: 15, lineHeight: 23, fontWeight: '700' }}>{label}</Text>
          <Text style={{ flex: 1, fontSize: 15, lineHeight: 23, color: semantic.secondary }}>{value}</Text>
        </View>
      ))}
      <View style={{ marginTop: 'auto', paddingTop: 24, gap: 10 }}>
        <LeagueButton testID="league-empty-create" label="리그 만들기" onPress={onCreate} />
        <LeagueButton testID="league-empty-join" quiet label="초대 코드 입력" onPress={onJoin} />
        {formerResults ? <TextLink testID="league-empty-results" label="지난 리그 결과 보기" onPress={onResults} /> : null}
      </View>
    </ScrollView>
  );
}

/** At the end of its line, in the drawing's own 350 × 150 space. */
function LineName({ label, top, color }: { label: string; top: number; color: string }) {
  return (
    <Text maxFontSizeMultiplier={1.2} style={{ position: 'absolute', left: `${(290 / 350) * 100}%`, top: `${((top - 9) / 150) * 100}%`,
      fontSize: 14, lineHeight: 18, fontWeight: '700', color }}>{label}</Text>
  );
}
