import React from 'react';
import { Text, useWindowDimensions, View } from '../../theme/native';
import { semantic } from '../../theme/tokens';
import ActionPressable from '../common/ActionPressable';
import type { LeagueSection } from '../../app/navigation/types';

const LABELS: Record<LeagueSection, string> = { ranking: '랭킹', friendLeague: '친구 리그', community: '커뮤니티' };
const GAP = 16;
/** The three labels at 17/700, and what the header keeps for its margins and the gaps. */
const LABELS_WIDTH = 161;
const HEADER_REST = 80;

/**
 * 리그's header title in every mode: text tabs at the left of the header
 * (랭킹 | 친구 리그 | 커뮤니티; a beginner account has no 랭킹), 17/700, the
 * selected one underlined (2px). The section lives in the route params, so a
 * pushed post or summary returns to the same section. The labels grow with
 * the reader's text size only as far as all three stay on the screen.
 */
export default function LeagueSectionTabs({ sections, section, onChange }: {
  sections: readonly LeagueSection[]; section: LeagueSection; onChange: (next: LeagueSection) => void;
}) {
  const { width } = useWindowDimensions();
  const cap = Math.max(1, Math.min(1.6, (width - HEADER_REST) / LABELS_WIDTH));
  return (
    <View testID="league-sections" accessibilityRole="tablist" accessibilityLabel="리그" style={{ flexDirection: 'row', alignItems: 'stretch', gap: GAP }}>
      {sections.map((key) => {
        const selected = key === section;
        return (
          <ActionPressable key={key} feedback="selection" testID={`league-section-${key}`} accessibilityRole="tab"
            accessibilityLabel={LABELS[key]} accessibilityState={{ selected }} aria-selected={selected}
            onPress={() => { if (!selected) onChange(key); }}
            style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ fontSize: 17, lineHeight: 24, fontWeight: '700', color: selected ? semantic.text : semantic.muted }}
              maxFontSizeMultiplier={cap}>{LABELS[key]}</Text>
            {selected ? <View style={{ position: 'absolute', left: 0, right: 0, bottom: 4, height: 2, borderRadius: 1, backgroundColor: semantic.text }} /> : null}
          </ActionPressable>
        );
      })}
    </View>
  );
}
