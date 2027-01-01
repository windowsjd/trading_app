import { useGeneralSeason } from '../../features/generalSeason/useGeneralSeason';
import { useTradingAccount } from '../../features/tradingAccount/TradingAccountContext';
import { leagueSections } from './leagueSections';

/** 리그's sections for the account in use (the header and its screen read the same). */
export function useLeagueSections() {
  const { selectedAccount } = useTradingAccount();
  const { league } = useGeneralSeason();
  return leagueSections(selectedAccount?.mode ?? 'general', league);
}
