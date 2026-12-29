import React from 'react';
import ModeEntryCard from './ModeEntryCard';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import { useOpenBeginnerAccount } from '../../features/tradingAccount/useOpenGeneralAccount';

/** Explicit beginner creation or selection for every authenticated user. */
export default function BeginnerAccountEntry({ onEntered }: { onEntered: () => void }) {
  const { accounts, selectAccount } = useTradingAccount();
  const existing = accounts.find(account => account.mode === 'beginner');
  const open = useOpenBeginnerAccount({ onOpened: onEntered });
  return (
    <ModeEntryCard
      testID="beginner-account-entry"
      title="초보모드"
      description="모든 거래 기능을 바로 이용하면서 퀘스트로 투자 기초를 연습할 수 있습니다."
      descriptionTestID="beginner-account-description"
      actionTestID="beginner-account-start"
      actionLabel={existing ? '초보모드' : '초보모드 계정만들기'}
      pending={open.isPending}
      onPress={existing ? () => { selectAccount(existing.id); onEntered(); } : open.start}
      error={open.error}
      errorTestID="beginner-account-error"
    />
  );
}
