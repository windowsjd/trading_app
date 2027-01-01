import React, { useContext, useMemo } from 'react';
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import { useIsFocused } from '@react-navigation/native';
import { useMutation } from '@tanstack/react-query';
import { ScrollView, Text, useWindowDimensions, View, type ScrollViewProps } from '../../theme/native';
import { useSafeAreaInsets } from '../../theme/safeArea';
import { brandAccent, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import ActionPressable from '../../components/common/ActionPressable';
import ErrorNotice from '../../components/states/ErrorNotice';
import { restartLeague } from '../../features/friendLeague/api';
import type { LeagueOverviewDto } from '../../features/friendLeague/dto';
import { headlineLines, leagueSubtitle, standingRates } from '../../features/friendLeague/rules';
import { useFocusedInputScroll } from '../../hooks/useFocusedInputScroll';
import { useKeyboardCover } from '../../hooks/useKeyboardCover';
import LeagueChatCard from './LeagueChatCard';
import LeagueGraph from './LeagueGraph';
import LeagueIcon from './LeagueIcon';
import { Headline, LeagueButton, PAGE, TextLink } from './LeagueParts';
import LeagueStandings from './LeagueStandings';

/** 01 (ten members or fewer) and 02 (more): one league as it stands now. */
export default function LeagueMain({ userId, data, refreshControl, onSwitch, onInvite, onResults, onChanged, onChat, onWrite, children }: {
  userId: string | null; data: LeagueOverviewDto; refreshControl: ScrollViewProps['refreshControl'];
  onSwitch: () => void; onInvite: () => void; onResults: () => void; onChanged: () => void; onChat: () => void;
  /** Someone starts to write in the chat card. */
  onWrite: () => void; children?: React.ReactNode;
}) {
  const { mode, colors } = useAppearance();
  const { fontScale } = useWindowDimensions();
  const { league, round, standings, graph, large } = data;
  const rates = useMemo(() => standingRates(standings), [standings]);
  // The chat card's input stays above the keyboard: the page ends where the
  // keyboard begins (the tab bar below the page is covered as well).
  const { bottom } = useSafeAreaInsets();
  const cover = useKeyboardCover(useIsFocused(), bottom);
  const covered = Math.max(0, cover - (useContext(BottomTabBarHeightContext) ?? 0));
  const keyboard = useFocusedInputScroll();
  return (
    <View style={{ flex: 1, paddingBottom: covered }}>
      <ScrollView ref={keyboard.scrollRef} testID="league-main" refreshControl={refreshControl} nestedScrollEnabled keyboardShouldPersistTaps="handled"
        onScroll={keyboard.onScroll} scrollEventThrottle={16} onLayout={keyboard.revealFocusedInput}
        style={{ flex: 1, backgroundColor: semantic.screen }} contentContainerStyle={{ paddingHorizontal: PAGE, paddingTop: 8, paddingBottom: 24 }}>
        {children}
        {/* Large text that leaves the name no room moves 친구 초대 to a line of its own. */}
        <View style={{ minHeight: 44, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 }}>
          <View style={{ flex: 1, minWidth: Math.round(110 * Math.max(1, fontScale)), flexDirection: 'row' }}>
            <ActionPressable testID="league-name" accessibilityRole="button" accessibilityLabel={`${league.name}, 다른 리그 보기`} onPress={onSwitch}
              style={{ minHeight: 44, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, lineHeight: 22, fontWeight: '700' }}>{league.name}</Text>
              <LeagueIcon name="down" size={18} strokeWidth={2.4} color={colors.text} />
            </ActionPressable>
          </View>
          <ActionPressable testID="league-invite" accessibilityRole="button" accessibilityLabel="친구 초대" onPress={onInvite}
            style={{ minHeight: 44, minWidth: 44, borderRadius: 12, flexShrink: 0, marginLeft: 'auto', marginRight: -8, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '700', color: brandAccent[mode].ink }}>친구 초대</Text>
          </ActionPressable>
        </View>

        {round ? (
          <>
            <View style={{ marginTop: 8 }}><Headline testID="league-headline" lines={headlineLines(data.headline)} /></View>
            <Text testID="league-subtitle" style={{ marginTop: 6, fontSize: 14, lineHeight: 20, color: semantic.secondary }}>{leagueSubtitle({ round, large, standings })}</Text>
            {graph ? <View style={{ marginTop: 18 }}><LeagueGraph graph={graph} standings={standings} rates={rates} large={large} /></View> : null}
          </>
        ) : <LeagueResting data={data} onChanged={onChanged} />}
        {/* One place with or without a round: a round that ends does not take away what is being written. */}
        <LeagueChatCard key={league.leagueId} userId={userId} leagueId={league.leagueId} card={data.chat} onOpen={onChat}
          onFocus={(input) => { keyboard.onInputFocus(input); onWrite(); }} onBlur={keyboard.onInputBlur} />
        {round ? <LeagueStandings key={round.roundId} standings={standings} rates={rates} large={large} /> : null}
        {data.hasPastRounds ? <View style={{ marginTop: 8 }}><TextLink testID="league-past-rounds" label="지난 리그 결과 보기" onPress={onResults} /></View> : null}
      </ScrollView>
    </View>
  );
}

/** No round runs: two in a row passed without a trade, or (for a moment) the next one is being made. */
function LeagueResting({ data, onChanged }: { data: LeagueOverviewDto; onChanged: () => void }) {
  const { league } = data;
  const restart = useMutation({ mutationFn: () => restartLeague(league.leagueId), retry: false, onSettled: onChanged });
  const body = { marginTop: 6, fontSize: 14, lineHeight: 21, color: semantic.secondary } as const;
  if (league.status !== 'paused') {
    return (
      <View style={{ marginTop: 8 }}>
        <Headline testID="league-headline" lines={['새 리그를', '준비하고 있어요']} />
        <Text style={body}>잠시 후 다시 확인해주세요.</Text>
      </View>
    );
  }
  return (
    <View style={{ marginTop: 8 }}>
      <Headline testID="league-headline" lines={['지금은 리그가', '쉬고 있어요']} />
      <Text testID="league-paused" style={body}>
        두 번 연속 거래한 사람이 없어서 멈췄어요.{'\n'}
        {league.isOwner ? '다시 시작하면 오늘부터 2주 동안 새로 겨뤄요.' : '방장이 다시 시작하면 그날부터 2주 동안 새로 겨뤄요.'}
      </Text>
      {league.isOwner ? (
        <View style={{ marginTop: 18, gap: 10 }}>
          {restart.isError ? <ErrorNotice testID="league-restart-error" error={restart.error} style={{ fontSize: 13, lineHeight: 19, color: semantic.warning }} /> : null}
          <LeagueButton testID="league-restart" label="리그 다시 시작하기" state={restart.isPending ? 'loading' : 'enabled'}
            onPress={() => { if (!restart.isPending) restart.mutate(); }} />
        </View>
      ) : null}
    </View>
  );
}
