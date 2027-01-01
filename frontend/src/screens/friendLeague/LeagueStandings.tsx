import React, { useRef, useState } from 'react';
import type { ScrollView as NativeScrollView } from 'react-native';
import { ScrollView, useWindowDimensions, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import { useReducedMotion } from '../../theme/useReducedMotion';
import ActionPressable from '../../components/common/ActionPressable';
import type { LeagueStanding } from '../../features/friendLeague/dto';
import { LEAGUE_COLORS } from './leagueColors';
import LeagueIcon from './LeagueIcon';
import { PAGE, StandingRow } from './LeagueParts';

const ROW = 54;
const SHOWN_ROWS = 7;
/** Room at the right of every row for the two jump buttons. */
const JUMP_ROOM = 52;

type Standings = { standings: readonly LeagueStanding[]; rates: ReadonlyMap<string, string>; /** Of a round that is over (20). */ finished?: boolean };

/** Everyone in order: ten members at most in full, more in a box of their own (02). */
export default function LeagueStandings({ large, ...board }: Standings & { large: boolean }) {
  if (large) return <StandingsBox {...board} />;
  const { standings, rates, finished = false } = board;
  return (
    <View testID="league-standings" accessibilityRole="list" accessibilityLabel="순위">
      {standings.map((row) => (
        <StandingRow key={row.entryId} testID={`league-standing-${row.entryId}`} row={row} rate={rates.get(row.entryId)} finished={finished}
          height={finished ? 52 : 56} rankWidth={20} bleed={PAGE} />
      ))}
    </View>
  );
}

/**
 * The list of a large league scrolls inside a fixed height. It opens on my
 * row; the round buttons lead to its first and last rows. At its own end a
 * drag goes on to the screen around it: nested scrolling on Android, no bounce
 * of its own on iOS.
 */
function StandingsBox({ standings, rates, finished = false }: Standings) {
  const { height: windowHeight } = useWindowDimensions();
  const { mode, colors } = useAppearance();
  const reducedMotion = useReducedMotion();
  // On a short phone the box leaves part of the screen around it to drag.
  const height = Math.min(SHOWN_ROWS * ROW, Math.round(windowHeight * 0.56));
  const list = useRef<NativeScrollView>(null);
  const placed = useRef(false);
  const mine = useRef<{ y: number; height: number } | null>(null);
  const content = useRef(0);
  const [edge, setEdge] = useState<'top' | 'bottom' | null>('top');
  const place = () => {
    if (placed.current || !mine.current || !content.current) return;
    placed.current = true;
    const y = Math.max(0, Math.min(content.current - height, mine.current.y - (height - mine.current.height) / 2));
    if (y > 0) list.current?.scrollTo({ y, animated: false });
    setEdge(y <= 1 ? 'top' : y >= content.current - height - 1 ? 'bottom' : null);
  };
  const jump = (to: 'top' | 'bottom') => list.current?.scrollTo({ y: to === 'top' ? 0 : Math.max(0, content.current - height), animated: !reducedMotion });
  return (
    <View testID="league-standings" style={{ marginTop: 16, marginHorizontal: -PAGE, height, borderTopWidth: 1, borderBottomWidth: 1, borderColor: semantic.border }}>
      <ScrollView ref={list} testID="league-standings-list" nestedScrollEnabled bounces={false} overScrollMode="never" scrollEventThrottle={64}
        accessibilityRole="list" accessibilityLabel="순위" showsVerticalScrollIndicator={false}
        onScroll={({ nativeEvent }) => {
          const { y } = nativeEvent.contentOffset;
          setEdge(y <= 1 ? 'top' : y >= nativeEvent.contentSize.height - nativeEvent.layoutMeasurement.height - 1 ? 'bottom' : null);
        }}
        onContentSizeChange={(_width, size) => { content.current = size; place(); }}>
        {standings.map((row) => (
          <StandingRow key={row.entryId} testID={`league-standing-${row.entryId}`} row={row} rate={rates.get(row.entryId)} finished={finished} height={ROW} rankWidth={24}
            bleed={0} left={PAGE} right={PAGE + JUMP_ROOM}
            onLayout={row.isMe ? ({ nativeEvent }) => { mine.current = { y: nativeEvent.layout.y, height: nativeEvent.layout.height }; place(); } : undefined} />
        ))}
      </ScrollView>
      <View pointerEvents="box-none" style={{ position: 'absolute', right: 12, bottom: 12, gap: 8 }}>
        {(['top', 'bottom'] as const).map((to) => (
          <ActionPressable key={to} testID={`league-jump-${to}`} accessibilityRole="button" accessibilityLabel={to === 'top' ? '맨 위로' : '맨 아래로'}
            disabled={edge === to} accessibilityState={{ disabled: edge === to }} aria-disabled={edge === to} onPress={() => jump(to)}
            style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: LEAGUE_COLORS[mode].outline, backgroundColor: semantic.surface,
              alignItems: 'center', justifyContent: 'center', opacity: edge === to ? 0.45 : 1,
              shadowColor: '#202a35', shadowOpacity: 0.16, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}>
            <LeagueIcon name={to} size={20} strokeWidth={2.2} color={colors.text} />
          </ActionPressable>
        ))}
      </View>
    </View>
  );
}
