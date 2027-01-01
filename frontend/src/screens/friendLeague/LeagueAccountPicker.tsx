import React from 'react';
import { Text, View } from '../../theme/native';
import { brandAccent, semantic } from '../../theme/tokens';
import { useAppearance } from '../../theme/appearance';
import ActionPressable from '../../components/common/ActionPressable';
import type { LeagueAccountsDto } from '../../features/friendLeague/dto';
import { ACCOUNT_TITLE, accountNote } from '../../features/friendLeague/rules';
import { LEAGUE_COLORS } from './leagueColors';
import { CheckMark } from './LeagueParts';

/**
 * 겨룰 계좌: my general or beginner account (a season account is never
 * offered). One I do not have is shown with the reason and cannot be chosen;
 * `lockedId` is the account a member who left must come back with.
 */
export default function LeagueAccountPicker({ data, value, lockedId = null, disabled = false, onChange }: {
  data: LeagueAccountsDto; value: string | null; lockedId?: string | null; disabled?: boolean; onChange: (accountId: string) => void;
}) {
  const { mode } = useAppearance();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="겨룰 계좌" style={{ gap: 10 }}>
      {data.accounts.map((option) => {
        const id = option.tradingAccountId;
        const selected = id !== null && id === value;
        const other = lockedId !== null && id !== null && id !== lockedId;
        const off = disabled || !id || other;
        const note = other ? '이번 리그에는 처음 참가한 계좌로만 다시 들어갈 수 있어요' : accountNote(option, data.seasonRunning);
        return (
          <ActionPressable key={option.mode} testID={`league-account-${option.mode}`} feedback="selection" disabled={off}
            accessibilityRole="radio" accessibilityLabel={`${ACCOUNT_TITLE[option.mode]}, ${note}`} accessibilityState={{ checked: selected, disabled: off }}
            aria-checked={selected} aria-disabled={off} onPress={() => { if (id && !off) onChange(id); }}
            style={{ minHeight: 76, borderRadius: 14, borderWidth: 2, paddingVertical: 10, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center',
              gap: 12, borderColor: selected ? brandAccent[mode].ink : LEAGUE_COLORS[mode].outline, opacity: !id || other ? 0.55 : 1 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: '700' }}>{ACCOUNT_TITLE[option.mode]}</Text>
              <Text style={{ fontSize: 13, lineHeight: 20, color: semantic.secondary }}>{note}</Text>
            </View>
            {id ? <CheckMark on={selected} /> : null}
          </ActionPressable>
        );
      })}
    </View>
  );
}
