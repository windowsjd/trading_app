import React from 'react';
import { Platform, useWindowDimensions, View } from '../../theme/native';
import { useAppearance } from '../../theme/appearance';
import { useRootNavigation } from '../../app/navigation/navigationHooks';
import { useBeginnerQuestProgress } from '../../features/quest/useBeginnerQuestProgress';
import { BEGINNER_QUEST_KEYS, completedQuestCount } from '../../features/quest/questProgress';
import AccountSwitcher from '../../components/tradingAccount/AccountSwitcher';
import TabBarIcon from '../../components/navigation/TabBarIcon';
import HomeHeaderButton from './HomeHeaderButton';
import { HomeRewardButton } from './GeneralRewardSheet';
import { HomeResetButton } from './SeasonResetSheet';
import {
  homeHeaderButtonPadding, homeHeaderLayout, homeSeasonHeaderLayout, questBadgeCount, type HomeHeaderAction, type HomeHeaderMode,
} from './homeHeaderLayout';

/** Every period has this shape (`YYYY.MM.DD ~ YYYY.MM.DD`), so the layout does not wait for the account. */
const SEASON_PERIOD_SHAPE = '0000.00.00 ~ 0000.00.00';

/**
 * Home's headerLeft: the mode title control that opens the account sheet
 * (both platforms: left-aligned). A season account's period sits under its
 * name (2026-11-14), scaled so both lines stay inside the native bar.
 */
export function HomeHeaderTitle({ mode, action = 'reward' }: { mode: HomeHeaderMode; action?: HomeHeaderAction }) {
  const { width, fontScale } = useWindowDimensions();
  const layout = homeHeaderLayout(width, fontScale, mode, action);
  const season = mode === 'season' ? homeSeasonHeaderLayout(width, fontScale, Platform.OS, SEASON_PERIOD_SHAPE) : null;
  const switcher = <AccountSwitcher homeHeader maxWidth={layout.titleMaxWidth} titleFontCap={layout.titleFontCap}
    changeFontCap={layout.changeFontCap}
    seasonPeriodCaps={season ? { title: season.titleFontCap, period: season.periodFontCap } : undefined} />;
  // Native toolbars already inset headerLeft by 16dp; elements' web header does not.
  return Platform.OS === 'web' ? <View style={{ paddingLeft: 16 }}>{switcher}</View> : switcher;
}

/**
 * Home's headerRight: 퀘스트 (beginner), 가이드 + 보상 (general), nothing for a
 * season account. A general season replaces 보상 with 초기화 (`action`).
 */
export function HomeHeaderActions({ mode, action = 'reward', onReward }: {
  mode: HomeHeaderMode;
  action?: HomeHeaderAction;
  /** Opens `action`'s sheet. */
  onReward?: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const { iconOnly } = homeHeaderLayout(width, fontScale, mode, action);
  const padding = homeHeaderButtonPadding(mode, action);
  const webInset = Platform.OS === 'web' ? { paddingRight: 16 } : undefined;
  if (mode === 'beginner') {
    return webInset ? <View style={webInset}><HomeQuestButton iconOnly={iconOnly} /></View> : <HomeQuestButton iconOnly={iconOnly} />;
  }
  if (mode !== 'general') return null;
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: iconOnly ? 4 : 8 }, webInset]}>
      <HomeGuideButton iconOnly={iconOnly} padding={padding} />
      {onReward && action === 'reward' ? <HomeRewardButton iconOnly={iconOnly} onPress={onReward} /> : null}
      {onReward && action === 'reset' ? <HomeResetButton iconOnly={iconOnly} padding={padding} onPress={onReward} /> : null}
    </View>
  );
}

/** 퀘스트: the quest list (QuestTab, hidden from the tab bar), as the quest guide opens it. */
function HomeQuestButton({ iconOnly }: { iconOnly: boolean }) {
  const { colors } = useAppearance();
  const rootNavigation = useRootNavigation();
  const { progress } = useBeginnerQuestProgress();
  const badge = questBadgeCount(BEGINNER_QUEST_KEYS.length, progress ? completedQuestCount(progress) : null);
  return (
    <HomeHeaderButton testID="home-quest-button" label="퀘스트" badge={badge} iconOnly={iconOnly}
      icon={<TabBarIcon name="quest" size={18} color={colors.secondaryActionForeground} />}
      onPress={() => rootNavigation.navigate('MainTabs', { screen: 'QuestTab', params: { screen: 'Guide', pop: true } })} />
  );
}

/** 가이드: the guide (GuideTab, hidden from the tab bar for members). */
function HomeGuideButton({ iconOnly, padding }: { iconOnly: boolean; padding: number }) {
  const { colors } = useAppearance();
  const rootNavigation = useRootNavigation();
  return (
    <HomeHeaderButton testID="home-guide-button" label="가이드" iconOnly={iconOnly} padding={padding}
      icon={<TabBarIcon name="guide" size={18} color={colors.secondaryActionForeground} />}
      onPress={() => rootNavigation.navigate('MainTabs', { screen: 'GuideTab', params: { screen: 'Guide', pop: true } })} />
  );
}

