import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppearanceProvider, useAppearance } from '../../src/theme/appearance';
import { TradingAccountProvider } from '../../src/features/tradingAccount/TradingAccountContext';
// The transfer form (hosted by Wallet's bottom sheet in the app).
import WalletTransfer from '../../src/screens/wallet/WalletTransferSheet';
import Wallet from '../../src/screens/wallet/WalletScreen';
import Home from '../../src/screens/home/HomeScreen';
import Market from '../../src/screens/market/MarketScreen';
import Ranking from '../../src/screens/ranking/RankingScreen';
import Record from '../../src/screens/record/RecordSeasonListScreen';
import Overall from '../../src/screens/my/OverallScreen';
import Guide from '../../src/screens/guide/GuideScreen';
import My from '../../src/screens/my/MyScreen';
import Settings from '../../src/screens/my/SettingsScreen';
import ModeSelection from '../../src/screens/entry/ModeSelectionScreen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { HeaderHeightContext } from '@react-navigation/elements';
import { NavigationContext } from '@react-navigation/native';
import { ScreenSheetHost } from '../../src/components/common/ScreenSheetHost';
import { navigation, transport } from './rootTabsMocks';

// `search`: the Market tab, where a search is typed inline (2026-12-17; no search page).
const screens = { transfer: WalletTransfer, wallet: Wallet, home: Home, market: Market, search: Market, ranking: Ranking, record: Record, overall: Overall, guide: Guide, my: My, settings: Settings, mode: ModeSelection };
const params = new URLSearchParams(location.search);
const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60000 } } });
function App() {
  const [screen, setScreen] = React.useState(params.get('screen') ?? 'home');
  const appearance = useAppearance();
  const Screen = screens[screen];
  window.fixture = { client, navigation, transport, setScreen, appearance };
  // `?header=1` also draws the header a screen sets (Home's account switcher).
  const [header, setHeader] = React.useState({});
  const screenNavigation = React.useMemo(() => params.get('header') === '1'
    ? { ...navigation, setOptions: (options) => setHeader((previous) => ({ ...previous, ...options })) } : navigation, []);
  // A focused screen in a tab: the navigation object the hooks read, and the
  // sheet layer MainTabs gives every tab screen (sort menu, help sheets).
  return <NavigationContext.Provider value={screenNavigation}><HeaderHeightContext.Provider value={64}>
    <ScreenSheetHost>{header.headerLeft?.()}<Screen navigation={screenNavigation} route={{ params: {} }} /></ScreenSheetHost>
  </HeaderHeightContext.Provider></NavigationContext.Provider>;
}
createRoot(document.getElementById('root')).render(
  <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: innerWidth, height: innerHeight }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
    <QueryClientProvider client={client}>
      <AppearanceProvider>
        <TradingAccountProvider>
          <App />
        </TradingAccountProvider>
      </AppearanceProvider>
    </QueryClientProvider>
  </SafeAreaProvider>,
);
