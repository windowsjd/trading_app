import { createContext, useContext } from 'react';
import type { TradingAccountContextValue } from './TradingAccountContext';

export const TradingAccountContext =
  createContext<TradingAccountContextValue | null>(null);

export function useOptionalTradingAccount(): TradingAccountContextValue | null {
  return useContext(TradingAccountContext);
}
