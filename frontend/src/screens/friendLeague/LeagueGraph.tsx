import React, { useMemo, useState } from 'react';
import Svg, { Circle, Path } from 'react-native-svg';
import { Text, useWindowDimensions, View } from '../../theme/native';
import { brandAccent } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import type { LeagueGraph as GraphData, LeagueStanding } from '../../features/friendLeague/dto';
import { layoutGraph, RATE_GAP, type GraphLabel } from '../../features/friendLeague/graphLayout';
import { shortName } from '../../features/friendLeague/rules';
import { LEAGUE_COLORS } from './leagueColors';

/** The graph's own texts stop growing here; the same figures are in the list under it. */
const FONT_CAP = 1.3;
const DOT = { me: 7, leader: 5, other: 4 } as const;

/**
 * Everyone's return from the start of the round to now (01, 02) or its whole
 * length (20): me thick and blue, the first place dark, the others grey, each
 * line ending in its name. Read aloud as the names, places and returns.
 */
export default function LeagueGraph({ graph, standings, rates, large, finished = false }: {
  graph: GraphData; standings: readonly LeagueStanding[]; rates: ReadonlyMap<string, string>; large: boolean; finished?: boolean;
}) {
  const { mode, colors } = useAppearance();
  const { fontScale } = useWindowDimensions();
  const scale = Math.min(FONT_CAP, Math.max(1, fontScale));
  const [width, setWidth] = useState(0);
  const tone = LEAGUE_COLORS[mode];
  const { ink } = brandAccent[mode];
  const drawn = useMemo(() => {
    const ids = new Set(graph.series.map((series) => series.entryId));
    return standings.filter((row) => ids.has(row.entryId));
  }, [graph.series, standings]);
  const labels = useMemo(() => drawn.map((row): GraphLabel => {
    const name = row.isMe ? '나' : shortName(row.nickname);
    return {
      entryId: row.entryId, tone: row.isMe ? 'me' : row.rank === 1 ? 'leader' : 'other',
      // A large league names the places around me; its rates, and those of a finished round, are in the list alone.
      text: large ? `${row.rank}위 ${name}` : name, rate: large || finished ? '' : rates.get(row.entryId) ?? '',
    };
  }), [drawn, finished, large, rates]);
  const layout = useMemo(() => (width > 0 ? layoutGraph({ graph, labels, width, scale, finished }) : null), [graph, labels, width, scale, finished]);
  const spoken = drawn.length
    ? `수익률 그래프. ${drawn.map((row) => `${row.isMe ? '나 ' : ''}${row.rank}위${row.isMe ? '' : ` ${row.nickname}`} ${rates.get(row.entryId) ?? ''}`.trim()).join(', ')}`
    : '수익률 그래프. 아직 거래한 사람이 없어요.';

  return (
    <View testID="league-graph" accessible accessibilityRole="image" accessibilityLabel={spoken}
      onLayout={({ nativeEvent }) => setWidth(Math.floor(nativeEvent.layout.width))} style={{ width: '100%', minHeight: layout?.height ?? 200 }}>
      {layout ? (
        <>
          <Svg width={width} height={layout.height} viewBox={`0 0 ${width} ${layout.height}`} fill="none" focusable={false}>
            {layout.weekX !== null && !finished ? <Path d={`M${layout.weekX} ${layout.plotTop}V${layout.axisY}`} stroke={tone.grid} strokeWidth={1} /> : null}
            <Path d={`M${layout.startX} ${layout.zeroY}H${layout.nowX}`} stroke={tone.zero} strokeWidth={1} strokeDasharray="3 4" />
            {finished ? null : <Path d={`M${layout.startX} ${layout.axisY}H${layout.nowX}`} stroke={colors.text} strokeWidth={2} strokeLinecap="round" />}
            {layout.nowX < layout.endX ? (
              <Path d={`M${layout.nowX} ${layout.axisY}H${layout.endX}`} stroke={tone.ahead} strokeWidth={2} strokeLinecap="round" strokeDasharray="2 5" />
            ) : null}
            {layout.lines.map((line) => (line.path ? (
              <Path key={line.entryId} d={line.path} strokeLinecap="round" strokeLinejoin="round"
                stroke={line.tone === 'me' ? ink : line.tone === 'leader' ? colors.text : tone.line}
                strokeWidth={line.tone === 'me' ? 4 : line.tone === 'leader' ? 2.5 : 2} />
            ) : null))}
            {layout.lines.filter((line) => !finished || line.tone !== 'other').map((line) => (
              <Circle key={line.entryId} cx={line.endX} cy={line.endY} r={DOT[line.tone]} stroke={colors.screen} strokeWidth={line.tone === 'other' ? 0 : 2}
                fill={line.tone === 'me' ? ink : line.tone === 'leader' ? colors.text : tone.line} />
            ))}
          </Svg>
          {layout.labels.map((label) => {
            const style = { fontSize: 13, lineHeight: 17, fontWeight: '700', color: label.tone === 'me' ? ink : label.tone === 'leader' ? colors.text : colors.secondary } as const;
            return (
              <View key={label.entryId} style={{ position: 'absolute', left: layout.labelX, top: label.y - layout.lineHeight / 2, width: layout.labelWidth, flexDirection: 'row', gap: RATE_GAP }}>
                <Text numberOfLines={1} maxFontSizeMultiplier={FONT_CAP} style={[style, { flexShrink: 1 }]}>{label.text}</Text>
                {/* A wide name gives way; the return is never cut. */}
                {label.rate ? <Text numberOfLines={1} maxFontSizeMultiplier={FONT_CAP} style={[style, { flexShrink: 0, fontVariant: ['tabular-nums'] }]}>{label.rate}</Text> : null}
              </View>
            );
          })}
          {layout.axis.map((item) => (
            <View key={item.text} style={{ position: 'absolute', top: layout.axisY + 5, ...axisBox(item.align, item.x, width) }}>
              <Text numberOfLines={1} maxFontSizeMultiplier={FONT_CAP} style={{ fontSize: 12, lineHeight: 18, textAlign: 'center',
                fontWeight: item.strong ? '700' : '400', color: item.strong ? colors.text : colors.secondary }}>{item.text}</Text>
            </View>
          ))}
        </>
      ) : null}
    </View>
  );
}

const AXIS_BOX = 120;
/** A wide box around the point, so the text itself is centred on it whatever its font. */
function axisBox(align: 'start' | 'center' | 'end', x: number, width: number) {
  if (align === 'start') return { left: x };
  if (align === 'end') return { right: Math.max(0, width - x) };
  return { left: x - AXIS_BOX / 2, width: AXIS_BOX };
}
