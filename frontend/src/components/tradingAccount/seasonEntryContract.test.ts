import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { describe, it } from 'node:test';

import { toSeasonJoinViewState } from '../../features/season/mapper.ts';
import { accountSheetMaxHeight } from './accountSheetLayout.ts';
import type { CurrentSeasonDto } from '../../models/dto/season.ts';

// Like accountLayout.test.ts, these check screen wiring without adding a
// native renderer. Eligibility itself is exercised in modeSelection.test.ts.
const switcher = readFileSync(new URL('./AccountSwitcher.tsx', import.meta.url), 'utf8');
const joinScreen = readFileSync(new URL('../../screens/season/SeasonJoinScreen.tsx', import.meta.url), 'utf8');

describe('AccountSwitcher season entry wiring', () => {
  it('uses the shared read-only season query and eligibility model without gating account selection on it', () => {
    assert.match(switcher, /queryKey: QUERY_KEYS\.season\.current,\s*queryFn: getCurrentSeason,\s*enabled: open/);
    assert.match(switcher, /buildModeSelectionModel\(\s*accounts,\s*seasonQuery\.isSuccess \? seasonQuery\.data : null/);
    assert.doesNotMatch(switcher, /if\s*\([^)]*seasonQuery\./);
    // A row selects and then closes the sheet (switched() also restarts the
    // other tabs; behaviour in AccountSwitcherSheet.test.ts). Only switchable
    // accounts get a row: past-season accounts open through records (2026-11-14).
    assert.match(switcher, /accounts\.filter\(isSwitchableAccount\)\.map\(\(account\) => \([\s\S]*?account=\{account\}[\s\S]*?selectAccount\(account\.id\);\s*switched\(\)/);
    assert.match(switcher, /const switched = \(\) => \{\s*setOpen\(false\);\s*restartBackgroundTabs\(rootNavigation\);\s*\}/);
    assert.doesNotMatch(switcher, /\bjoinSeason\b|\buseMutation\b|\.mutate\(|apiClient\.(post|put|patch)/);
  });

  it('offers navigation only for an available season, closes the sheet first, and retains general start', () => {
    assert.match(switcher, /seasonJoin\.kind === 'available' \? \([\s\S]*?seasonJoin\.seasonName[\s\S]*?testID=\{TEST_IDS\.tradingAccount\.switcherSeasonJoin\}[\s\S]*?label="시즌 참가하기"[\s\S]*?setOpen\(false\);\s*rootNavigation\.navigate\('SeasonJoin'\)/);
    assert.match(switcher, /rootNavigation = useRootNavigation\(\)/);
    assert.match(switcher, /!hasGeneralAccount\(accounts\)[\s\S]*?onPress=\{startGeneral\.start\}/);
  });

  it('scrolls the title and all rows within the viewport and gives the offer full-width wrapping text', () => {
    assert.match(switcher, /<ScrollView\s*testID=\{TEST_IDS\.tradingAccount\.switcherSheet\}\s*style=\{\{ maxHeight: accountSheetMaxHeight\(height, insets\) \}\}/);
    assert.match(switcher, /const insets = useSafeAreaInsets\(\);/);
    const offer = switcher.slice(switcher.indexOf("{seasonJoin.kind === 'available'"), switcher.indexOf('{!hasGeneralAccount'));
    assert.doesNotMatch(offer, /numberOfLines|ellipsizeMode/);
    assert.match(offer, /현재 진행 중인 시즌입니다\./);
    assert.match(offer, /아직 참가하지 않았습니다\./);
    assert.match(switcher, /seasonJoinBox:\s*\{\s*flexDirection: 'column',\s*alignItems: 'stretch',\s*minWidth: 0/);
  });
});

describe('account sheet height', () => {
  it('uses about 85% of a roomy window, more than the old 480 / 70% cap', () => {
    for (const [height, insets] of [[844, { top: 47, bottom: 34 }], [915, { top: 24, bottom: 48 }]] as const) {
      const max = accountSheetMaxHeight(height, insets);
      assert.ok(max > Math.min(480, height * 0.7), `${height}: ${max}`);
      assert.ok(max <= height * 0.85);
    }
    assert.equal(accountSheetMaxHeight(1000, { top: 0, bottom: 0 }), 850);
  });

  it('never reaches under the status bar or behind the navigation bar, on small screens too', () => {
    for (const [height, insets] of [[568, { top: 20, bottom: 0 }], [640, { top: 24, bottom: 48 }], [844, { top: 47, bottom: 34 }]] as const) {
      const max = accountSheetMaxHeight(height, insets);
      // Sheet = 20 top padding + content + at most 20 above the bottom inset; a 24dp backdrop strip stays tappable.
      assert.ok(20 + max + 20 + insets.bottom + 24 + insets.top <= height, `${height}: ${max}`);
      assert.ok(max > 0);
    }
    assert.equal(accountSheetMaxHeight(60, { top: 40, bottom: 40 }), 0);
  });
});

describe('SeasonJoinScreen actions', () => {
  const active: CurrentSeasonDto = {
    id: 'season-1', name: 'Season 1', status: 'active', effectiveMode: 'active',
    startAt: '2026-07-01T00:00:00Z', endAt: '2026-09-30T00:00:00Z',
    initialCapitalKrw: '10000000', tradeFeeRate: '0.0005', fxFeeRate: '0.001',
    joined: false, joinedAt: null,
  };

  it('keeps explicit active-season joining and the no-account general entrance, with no browse shortcut', () => {
    assert.equal(toSeasonJoinViewState(active), 'season_active_not_joined_view');
    assert.match(joinScreen, /label=\{joinMutation\.isPending \? '참가 처리 중\.\.\.' : '시즌 참가하기'\}/);
    assert.match(joinScreen, /joinMutation\.mutate\(season\.id\)/);
    assert.doesNotMatch(joinScreen, /지금은 둘러보기/);
    assert.match(joinScreen, /!hasUsableAccount \? \([\s\S]*?setShowGeneralSetup\(true\)[\s\S]*?일반 투자 계정으로 시작하기/);
  });

  it('preserves home actions for missing, upcoming, ended, settled, and joined seasons', () => {
    for (const [season, expected] of [
      [null, 'season_not_configured_view'],
      [{ ...active, effectiveMode: 'upcoming' }, 'season_upcoming_view'],
      [{ ...active, effectiveMode: 'ended' }, 'season_ended_unsettled_view'],
      [{ ...active, effectiveMode: 'settled' }, 'season_settled_view'],
    ] as const) {
      assert.equal(toSeasonJoinViewState(season), expected);
      const start = joinScreen.indexOf(`if (viewState === '${expected}')`);
      assert.ok(start >= 0, `missing branch: ${expected}`);
      const end = joinScreen.indexOf('\n  if (', start + 1);
      const branch = joinScreen.slice(start, end);
      assert.match(branch, /actionLabel="홈으로 이동"/);
      assert.match(branch, /onAction=\{resetToHome\}/);
    }
    assert.equal(toSeasonJoinViewState({ ...active, joined: true }), 'season_join_success');
    assert.match(joinScreen, /viewState === 'season_join_success' \|\|[\s\S]*?label="홈으로 이동"\s*onPress=\{resetToHome\}/);
  });

  it('retains refetch, real season-account selection, and home navigation after joining or already-joined', () => {
    assert.match(joinScreen, /const refreshed = await refetchAccounts\(\);[\s\S]*?findAccountForSeason\([\s\S]*?selectAccount\(joinedAccount\.id\)/);
    assert.match(joinScreen, /await selectJoinedSeasonAccount\(result\.seasonId\);\s*resetToHome\(\)/);
    assert.match(joinScreen, /if \(code === ERROR_CODE\.SEASON_ALREADY_JOINED\) \{\s*await selectJoinedSeasonAccount\(seasonId\)/);
    assert.match(joinScreen, /if \(code === ERROR_CODE\.SEASON_ALREADY_JOINED\) \{\s*resetToHome\(\)/);
  });
});
