import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';
import { createHomeHarness, elements } from '../../../test/homeTestHarness.cjs';
import { holding } from '../../../test/positionFixture.ts';
import { HoldingsContractError } from '../../features/tradingAccount/holdings.ts';
import type { TradingAccountPortfolioDto } from '../../features/tradingAccount/api';
import { brandAccent, semantic } from '../../theme/tokens.ts';
import { questProgress } from '../../../test/questFixtures.ts';

const text = (tree) => elements(tree, 'Text').flatMap((node) => node.props.children).join(' ');
const find = (tree, testID) => elements(tree).find((node) => node.props.testID === testID);

describe('selected account Wallet and shared Home holdings', () => {
  for (const mode of ['general', 'season']) {
    it(`${mode} lazily loads daily equity and resets its selected range on account switch`, async (t) => {
      const h = createHomeHarness(mode); t.after(h.close);
      h.seed(h.account, { points: [] });
      const equityOptions = () => h.queries.find(q => q.queryKey.includes('equity'));
      let tree = h.renderWallet().tree;
      const trendToggle = find(tree, 'home-trend-toggle');
      const trendStyle = Object.assign({}, ...[trendToggle.props.style].flat().filter(Boolean));
      assert.deepEqual([trendStyle.borderRadius, trendStyle.backgroundColor], [12, semantic.secondaryActionSurface]);
      assert.equal(elements(trendToggle, 'Text')[0].props.style.color, semantic.secondaryActionForeground);
      assert.equal(find(tree, 'home-trend-disclosure').props.color, semantic.secondaryActionForeground);
      assert.equal(trendToggle.props.accessibilityState.expanded, false);
      assert.equal(find(tree, 'home-trend-chart') === undefined, true);
      assert.equal(equityOptions().enabled, false);
      assert.deepEqual(equityOptions().queryKey, QUERY_KEYS.tradingAccount.portfolioEquity(h.account.id, '30d', 'daily'));
      find(tree, 'home-trend-toggle').props.onPress();
      for (const range of ['7d', '30d', '90d', '180d', '360d']) {
        tree = h.renderWallet().tree;
        find(tree, `home-trend-range-${range}`).props.onPress();
        tree = h.renderWallet().tree;
        const options = equityOptions();
        assert.equal(options.enabled, true);
        assert.deepEqual(options.queryKey, QUERY_KEYS.tradingAccount.portfolioEquity(h.account.id, range, 'daily'));
        h.response = { success: true, data: {
          tradingAccountId: h.account.id, mode, state: 'empty', range, granularity: 'daily', points: [],
          returnRateMethod: mode === 'general' ? 'cumulative_principal' : 'initial_capital',
        } };
        await options.queryFn();
        assert.equal(h.requests.at(-1).path, `/trading-accounts/${h.account.id}/portfolio/equity`);
        assert.deepEqual(h.requests.at(-1).params, { range, granularity: 'daily' });
      }
      h.account = { ...h.account, id: `${mode}-next` };
      h.seed(h.account, { points: [] });
      tree = h.renderWallet().tree;
      assert.equal(find(tree, 'home-trend-toggle').props.accessibilityState.expanded, false);
      assert.equal(equityOptions().enabled, false);
      assert.deepEqual(equityOptions().queryKey, QUERY_KEYS.tradingAccount.portfolioEquity(h.account.id, '30d', 'daily'));
    });
  }
  for (const mode of ['general', 'season']) {
    it(`${mode} shares the Hero and name/value/return rows and preserves preview vs full holdings`, (t) => {
      const h = createHomeHarness(mode); t.after(h.close);
      h.seed(h.account, { points: [] });
      const positions = Array.from({ length: 7 }, (_, i) => holding(String(i), { quantity: '10.000000' }));
      Object.assign(positions[1], { name: 'Apple', assetType: 'us_stock', symbol: 'AAPL', quantity: '0.125000' });
      Object.assign(positions[2], { name: 'Bitcoin', assetType: 'crypto', market: 'BINANCE', symbol: 'BTCUSDT', quantity: '0.00080500' });
      h.client.setQueryData(QUERY_KEYS.tradingAccount.wallets(h.account.id), {
        tradingAccountId: h.account.id, wallets: [
          { id: 'futures', walletScope: 'crypto_futures', currencyCode: 'USD', balanceAmount: '700' },
          { id: 'spot', walletScope: 'crypto_spot', currencyCode: 'USD', balanceAmount: '500' },
          { id: 'krw', walletScope: 'securities', currencyCode: 'KRW', balanceAmount: '9900000' },
          { id: 'usd', walletScope: 'securities', currencyCode: 'USD', balanceAmount: '50.39' },
        ],
      });
      h.client.setQueryData(QUERY_KEYS.tradingAccount.positions(h.account.id, { limit: 1 }), { tradingAccountId: h.account.id, positions: positions.slice(0, 1), pagination: { total: 7 } });
      h.client.setQueryData(QUERY_KEYS.tradingAccount.holdings(h.account.id), { tradingAccountId: h.account.id, positions });
      const collapsed = h.render().tree;
      const holdingsToggle = find(collapsed, 'home-holdings-toggle');
      const holdingsStyle = Object.assign({}, ...[holdingsToggle.props.style].flat().filter(Boolean));
      assert.deepEqual([holdingsStyle.borderRadius, holdingsStyle.backgroundColor], [12, semantic.secondaryActionSurface]);
      assert.equal(elements(holdingsToggle, 'Text')[0].props.style.color, semantic.secondaryActionForeground);
      assert.equal(elements(collapsed, 'Pressable').filter(row => row.props.testID?.startsWith('home-position-item-')).length, 1);
      holdingsToggle.props.onPress();
      const home = h.render().tree, wallet = h.renderWallet().tree;
      const expandedHoldingsToggle = find(home, 'home-holdings-toggle');
      const expandedHoldingsStyle = Object.assign({}, ...[expandedHoldingsToggle.props.style].flat().filter(Boolean));
      assert.deepEqual([expandedHoldingsStyle.borderRadius, expandedHoldingsStyle.backgroundColor], [12, semantic.secondaryActionSurface]);
      assert.equal(elements(expandedHoldingsToggle, 'Text')[0].props.style.color, semantic.secondaryActionForeground);
      // The same hero; Home alone adds the season tier emblem beside the total
      // and its name on the asset trend disclosure's line.
      assert.equal(text(find(home, 'home-summary-card')), text(find(wallet, 'home-summary-card')));
      assert.equal(find(home, 'home-tier-badge') !== undefined, mode === 'season');
      assert.equal(mode === 'season' ? text(find(home, 'home-tier')) : find(home, 'home-tier') === undefined, mode === 'season' ? 'Silver' : true);
      assert.equal(find(wallet, 'home-tier-badge') === undefined, true);
      assert.equal(find(wallet, 'home-tier') === undefined, true);
      assert.equal(text(find(home, 'home-position-item-0')), text(find(wallet, 'wallet-position-0')));
      for (const [index, quantity] of ['10 주', '0.125 주', '0.000805 BTC'].entries()) {
        assert.equal(find(home, `home-position-item-${index}-quantity`) !== undefined, true);
        assert.equal(find(wallet, `wallet-position-${index}-quantity`) !== undefined, true);
        assert.ok(text(find(home, `home-position-item-${index}`)).includes(quantity));
        assert.ok(text(find(wallet, `wallet-position-${index}`)).includes(quantity));
        for (const part of ['name', 'value', 'return']) {
          assert.equal(find(home, `home-position-item-${index}-${part}`).props.children, find(wallet, `wallet-position-${index}-${part}`).props.children);
        }
      }
      assert.equal(elements(home, 'Pressable').filter((row) => row.props.testID?.startsWith('home-position-item-')).length, 7);
      assert.equal(elements(wallet, 'Pressable').filter((row) => row.props.testID?.startsWith('wallet-position-')).length, 7);
      assert.match(text(wallet), /9,900,000원/); assert.match(text(wallet), /\$50\.39/);
      assert.doesNotMatch(text(find(wallet, 'wallet-cash-USD')), /\$500|\$700|\$1,250/);
      assert.match(text(find(wallet, 'wallet-cash-crypto_spot-USD')), /\$500\.00/);
      assert.match(text(find(wallet, 'wallet-cash-crypto_futures-USD')), /\$700\.00/);
      assert.match(text(wallet), /암호화폐 · 현물/);
      assert.match(text(wallet), /암호화폐 · 선물/);
      assert.doesNotMatch(text(wallet), /crypto_spot|crypto_futures|securities/);
      assert.doesNotMatch(text(home), /자산 구성|지갑 요약|평균 매입가|현재가|987,654|80,000/);
      assert.doesNotMatch(text(wallet), /평균 매입가|현재가|987,654|80,000/);
      const nodes = elements(wallet);
      assert.equal(elements(wallet, 'AccountSwitcher').length, 0);
      assert.equal(find(wallet, 'trading-account-switcher-trigger') === undefined, true);
      const group = find(wallet, 'wallet-quick-actions');
      assert.ok(nodes.indexOf(find(wallet, 'home-summary-card')) < nodes.indexOf(group));
      assert.ok(nodes.indexOf(group) < nodes.indexOf(find(wallet, 'wallet-composition')));
      assert.ok(nodes.indexOf(find(wallet, 'wallet-exchange')) < nodes.indexOf(find(wallet, 'wallet-ledger')));
      assert.ok(nodes.indexOf(find(wallet, 'wallet-ledger')) < nodes.indexOf(find(wallet, 'wallet-orders')));
      for (const [testID, label] of [
        ['wallet-transfer', '이체하기'], ['wallet-exchange', '환전하기'], ['wallet-ledger', '자금 내역'], ['wallet-orders', '주문 내역'],
      ]) {
        const item = find(group, `${testID}-item`);
        const button = find(item, testID), caption = find(item, `${testID}-label`);
        const surface = find(button, `${testID}-surface`);
        const content = find(button, `${testID}-guide-target`);
        assert.equal(item.props.children === button, true);
        assert.equal(button.props.children === content, true);
        assert.equal(content.props.children.length === 2 && content.props.children[0] === surface && content.props.children[1] === caption, true, 'one measured group contains the icon surface, gap and label');
        assert.equal(elements(item, 'Pressable').length, 1, 'one accessible action per item');
        // A circle in the brand's quiet wash (2026-12-12), its icon in the brand ink: no solid or
        // gradient primary layer inside it, no outline and no shadow.
        const visual = Object.assign({}, ...surface.props.style.filter(Boolean));
        assert.equal(visual.backgroundColor, brandAccent.light.wash);
        assert.deepEqual([visual.width, visual.height, visual.borderRadius], [52, 52, 26]);
        assert.deepEqual([visual.borderWidth, visual.shadowOpacity, visual.elevation, visual.opacity], [undefined, undefined, undefined, undefined]);
        assert.equal(elements(surface).filter(node => typeof node.type === 'function' && node.type.name === 'PrimaryButtonBackground').length, 0);
        // The quest highlight follows the circle.
        assert.deepEqual(elements(surface, 'QuestTargetHighlight').map(node => node.props.radius), [26]);
        assert.equal(button.props.primary, undefined, 'the action itself paints no primary background');
        assert.equal(button.props.style.backgroundColor, undefined);
        assert.equal(caption.props.style[0].color, semantic.secondary);
        assert.equal(elements(button, 'Svg').length, 1);
        assert.equal(elements(button, 'Svg')[0].props.stroke, brandAccent.light.ink);
        assert.equal(elements(surface, 'Text').length, 0, 'compact icon surface remains text-free');
        assert.equal(caption.props.children, label);
        assert.equal(button.props.accessibilityLabel, label);
        assert.equal(caption.props.accessible, false);
        assert.equal(surface.props.accessible, false);
      }
      // 이체 (a wallet sending), 환전 (arrows closing a circle), 원장 (an open
      // book) and 주문 내역 (a receipt) never share an icon.
      const iconPaths = ['wallet-transfer', 'wallet-exchange', 'wallet-ledger', 'wallet-orders']
        .map(id => elements(find(group, id), 'Path')[0].props.d);
      assert.equal(new Set(iconPaths).size, 4, 'each wallet action has its own icon');
      assert.ok(nodes.indexOf(find(wallet, 'wallet-orders-label')) < nodes.indexOf(find(wallet, 'wallet-composition')));
      // 이체 opens a bottom sheet over Wallet instead of navigating to a page.
      const sheet = find(wallet, 'wallet-transfer-sheet');
      assert.equal(sheet.props.visible, false);
      assert.equal(sheet.props.title, '이체하기');
      const navigations = h.navigation.length;
      find(wallet, 'wallet-transfer').props.onPress();
      assert.equal(h.navigation.length, navigations);
      let opened = h.renderWallet().tree;
      assert.equal(find(opened, 'wallet-transfer-sheet').props.visible, true);
      assert.equal(elements(opened, 'WalletTransferPanel').length, 1);
      find(opened, 'wallet-transfer-sheet').props.onClose();
      assert.equal(find(h.renderWallet().tree, 'wallet-transfer-sheet').props.visible, false);
      // 환전 is a bottom sheet over Wallet too (KRW → USD first), never a page.
      find(wallet, 'wallet-exchange').props.onPress();
      assert.equal(h.navigation.length, navigations);
      opened = h.renderWallet().tree;
      const fxSheet = find(opened, 'wallet-fx-sheet');
      assert.equal(fxSheet.props.visible, true);
      assert.equal(fxSheet.props.title, '환전하기');
      const fxPanel = elements(opened, 'WalletFxPanel');
      assert.equal(fxPanel.length, 1);
      assert.equal(fxPanel[0].props.initialFromCurrency, 'KRW');
      assert.equal(elements(opened, 'WalletTransferPanel').length, 0, 'one sheet at a time, never stacked');
      // Its receipt's 마켓으로 가기 closes the sheet on the way to the market (the list already open, never a second one).
      fxPanel[0].props.onGoMarket();
      assert.deepEqual(h.navigation.at(-1), ['MainTabs', { screen: 'MarketTab', params: { screen: 'Market', pop: true } }]);
      assert.equal(elements(h.renderWallet().tree, 'WalletFxPanel').length, 0);
      find(wallet, 'wallet-ledger').props.onPress();
      assert.deepEqual(h.navigation.at(-1), ['WalletTransactions']);
      find(wallet, 'wallet-orders').props.onPress();
      assert.deepEqual(h.navigation.at(-1), ['TradeHistory', { accountId: h.account.id }]);
      find(wallet, 'wallet-position-0').props.onPress();
      // Over the Market list, and back returns to the Wallet (marketTabEntry).
      assert.deepEqual(h.navigation.at(-1), ['MainTabs', { screen: 'MarketTab', params: { screen: 'AssetDetail', params: { assetId: '0', returnTab: 'WalletTab' }, initial: false } }]);
    });

    it(`${mode} scopes every read and completes offset pagination beyond 100`, async (t) => {
      const h = createHomeHarness(mode); t.after(h.close); h.seed(h.account, { points: [] });
      h.renderWallet();
      assert.ok(h.queries.every((q) => q.queryKey.includes(h.account.id)));
      const query = h.queries.find((q) => q.queryKey.includes('holdings'));
      h.response = (_path, config) => {
        const offset = config.params.offset;
        const positions = Array.from({ length: Math.min(100, 207 - offset) }, (_, i) => holding(String(offset + i)));
        return { success: true, data: { tradingAccountId: h.account.id, state: 'available', positions,
          pagination: { offset, limit: 100, total: 207, returned: positions.length, nextOffset: offset < 200 ? offset + 100 : null } } };
      };
      const result = await query.queryFn();
      assert.equal(result.positions.length, 207);
      assert.deepEqual(h.requests.map((r) => r.params.offset), [0, 100, 200]);
      assert.ok(h.requests.every((r) => r.path === `/trading-accounts/${h.account.id}/positions`));
    });
  }
  it('switches immediately discard previous total, cash, holdings and return', (t) => {
    const h = createHomeHarness(); t.after(h.close); h.seed(h.account, { points: [] });
    assert.match(text(h.renderWallet().tree), /10,001,000/);
    for (const mode of ['season', 'general']) {
      h.account = { ...h.account, id: `${mode}-new`, mode };
      const { tree, branch } = h.renderWallet();
      assert.equal(branch.key, h.account.id);
      assert.doesNotMatch(text(tree), /10,001,000/);
      assert.equal(find(tree, 'wallet-principal-summary') === undefined, true);
      assert.equal(elements(tree, 'SectionSkeleton').length, 3);
      assert.ok(h.queries.every((q) => q.queryKey.includes(h.account.id)));
      h.seed(h.account, { points: [] });
      find(h.renderWallet().tree, 'wallet-orders').props.onPress();
      assert.deepEqual(h.navigation.at(-1), ['TradeHistory', { accountId: h.account.id }]);
    }
  });
  it('removes the principal breakdown from Wallet top and unifies 총 손익 and 2-decimal USD display', (t) => {
    const deepText = (node) => elements(node, 'Text').flatMap((child) => child.props.children)
      .filter((part) => typeof part === 'string').join('');
    const h = createHomeHarness('general'); t.after(h.close); h.seed(h.account, { points: [] });
    h.client.setQueryData(QUERY_KEYS.tradingAccount.wallets(h.account.id), {
      tradingAccountId: h.account.id,
      wallets: [
        { id: 'krw', walletScope: 'securities', currencyCode: 'KRW', balanceAmount: '9000000' },
        { id: 'usd', walletScope: 'securities', currencyCode: 'USD', balanceAmount: '0' },
        { id: 'spot', walletScope: 'crypto_spot', currencyCode: 'USD', balanceAmount: '1000' },
        { id: 'futures', walletScope: 'crypto_futures', currencyCode: 'USD', balanceAmount: '429.5' },
      ],
    });
    let wallet = h.renderWallet().tree;
    assert.equal(find(wallet, 'wallet-principal-summary') === undefined, true);
    assert.doesNotMatch(text(wallet), /누적 투자원금|최초 지급금|광고 보상금|투자 손익/);
    assert.equal(deepText(find(wallet, 'home-total-pnl-value')), '0원 (0.00%)');
    assert.equal(deepText(find(wallet, 'home-unrealized-pnl-value')), '-2,345원');
    assert.match(deepText(find(wallet, 'wallet-cash-USD')), /\$0\.00/);
    assert.match(deepText(find(wallet, 'wallet-cash-crypto_spot-USD')), /\$1,000\.00/);
    assert.match(deepText(find(wallet, 'wallet-cash-crypto_futures-USD')), /\$429\.50/);

    // A reward after a gain: server investmentPnlKrw & returnRate match on Home and Wallet.
    const key = QUERY_KEYS.tradingAccount.portfolio(h.account.id);
    const portfolio = h.client.getQueryData<TradingAccountPortfolioDto>(key)!;
    h.client.setQueryData(key, { ...portfolio, summary: { ...portfolio.summary, totalAssetKrw: '14000000',
      returnRate: '16.66666667', cumulativeExternalFundingKrw: '12000000', cumulativeAdRewardKrw: '2000000', investmentPnlKrw: '2000000' } });
    wallet = h.renderWallet().tree;
    assert.equal(deepText(find(wallet, 'home-total-pnl-value')), '+2,000,000원 (+16.67%)');
    assert.equal(deepText(find(h.render().tree, 'home-total-pnl-value')), '+2,000,000원 (+16.67%)');

    // Beginner: cumulative_principal investmentPnlKrw matches on Home and Wallet.
    h.account = { ...h.account, id: 'beginner-1', mode: 'beginner' };
    h.seed(h.account, { points: [] });
    const beginnerKey = QUERY_KEYS.tradingAccount.portfolio(h.account.id);
    const beginnerPortfolio = h.client.getQueryData<TradingAccountPortfolioDto>(beginnerKey)!;
    h.client.setQueryData(beginnerKey, { ...beginnerPortfolio, summary: { ...beginnerPortfolio.summary,
      returnRateMethod: 'cumulative_principal', totalAssetKrw: '9000000', returnRate: '-10', cumulativeExternalFundingKrw: '10000000',
      cumulativeAdRewardKrw: '0', investmentPnlKrw: '-1000000' } });
    wallet = h.renderWallet().tree;
    assert.equal(deepText(find(wallet, 'home-total-pnl-value')), '-1,000,000원 (-10.00%)');
    assert.equal(find(wallet, 'wallet-principal-summary') === undefined, true);

    // Season: investmentPnlKrw is null, total PnL derives from totalAssetKrw - initialFundingKrw (never 0원).
    h.account = { ...h.account, id: 'season-2', mode: 'season' };
    h.seed(h.account, { points: [] });
    const seasonKey = QUERY_KEYS.tradingAccount.portfolio(h.account.id);
    const seasonPortfolio = h.client.getQueryData<TradingAccountPortfolioDto>(seasonKey)!;
    h.client.setQueryData(seasonKey, { ...seasonPortfolio, summary: { ...seasonPortfolio.summary,
      returnRateMethod: 'initial_capital', totalAssetKrw: '9282116', initialFundingKrw: '10000000',
      investmentPnlKrw: null, returnRate: '-7.17884' } });
    wallet = h.renderWallet().tree;
    assert.equal(deepText(find(wallet, 'home-total-pnl-value')), '-717,884원 (-7.18%)');
    assert.equal(deepText(find(h.render().tree, 'home-total-pnl-value')), '-717,884원 (-7.18%)');
    assert.equal(find(wallet, 'wallet-principal-summary') === undefined, true);
    assert.doesNotMatch(text(wallet), /누적 투자원금|투자 손익/);
  });
  it('a learning-locked 이체하기 says why under its label, from the server quest progress', (t) => {
    const h = createHomeHarness(); t.after(h.close);
    h.account = { ...h.account, id: 'beginner-1', mode: 'beginner' };
    h.seed(h.account, { points: [] });
    const caption = () => find(h.renderWallet().tree, 'wallet-transfer-learning-caption');
    /** The 이체 circle as drawn: its fill and opacity, the icon's stroke, and whether the lock mark sits on it. */
    const circle = () => {
      const surface = find(h.renderWallet().tree, 'wallet-transfer-surface');
      const visual = Object.assign({}, ...surface.props.style.filter(Boolean));
      return { fill: visual.backgroundColor, opacity: visual.opacity, stroke: elements(surface, 'Svg')[0].props.stroke,
        lock: elements(surface).filter((node) => typeof node.type === 'function' && node.type.name === 'LearningLock').length };
    };
    h.client.setQueryData(QUERY_KEYS.tradingAccount.quests('beginner-1'), questProgress(0));
    assert.deepEqual(elements(caption(), 'Text').map((node) => node.props.children), ['퀘스트 완료 후 이용 가능합니다.']);
    // Locked: a neutral, dimmed circle with the secondary icon and the lock mark — never the brand accent.
    assert.deepEqual(circle(), { fill: semantic.raised, opacity: 0.45, stroke: semantic.secondary, lock: 1 });
    // QUEST 01 done: 이체 opens and the line goes.
    h.client.setQueryData(QUERY_KEYS.tradingAccount.quests('beginner-1'), questProgress(1));
    assert.equal(caption() === undefined, true);
    assert.deepEqual(circle(), { fill: brandAccent.light.wash, opacity: undefined, stroke: brandAccent.light.ink, lock: 0 });
    // The accent pair of each appearance: the brand blue on a 10 % wash in Light, its lighter tone on a 14 % wash in Dark.
    assert.deepEqual(brandAccent, { light: { ink: '#326FE5', wash: 'rgba(50, 111, 229, 0.10)' }, dark: { ink: '#70AFFF', wash: 'rgba(112, 175, 255, 0.14)' } });
  });
  it('an unavailable total preserves independently known cash and stale/unavailable holdings', (t) => {
    const h = createHomeHarness(); t.after(h.close); h.seed(h.account, { points: [] });
    const portfolioKey = QUERY_KEYS.tradingAccount.portfolio(h.account.id);
    h.client.setQueryData(portfolioKey, { ...h.client.getQueryData(portfolioKey), state: 'unavailable', summary: null });
    const stale = holding('stale');
    Object.assign(stale.valuation, { state: 'stale_cache' });
    const unavailable = holding('unavailable', { valuation: { state: 'unavailable', reason: 'ASSET_PRICE_UNAVAILABLE', message: 'internal' } });
    h.client.setQueryData(QUERY_KEYS.tradingAccount.holdings(h.account.id), { tradingAccountId: h.account.id, positions: [stale, unavailable] });
    h.client.setQueryData(QUERY_KEYS.tradingAccount.wallets(h.account.id), { tradingAccountId: h.account.id, wallets: [{ currencyCode: 'KRW', balanceAmount: '0' }] });
    const { tree } = h.renderWallet();
    assert.equal(find(tree, 'home-total-asset') === undefined, true);
    assert.match(text(find(tree, 'wallet-cash-KRW')), /0원/);
    assert.match(text(find(tree, 'wallet-cash-USD')), /-/);
    assert.equal(find(tree, 'wallet-position-unavailable-value').props.children, '-');
    assert.equal(find(tree, 'wallet-position-unavailable-return').props.children, '-');
    assert.equal(find(tree, 'wallet-position-unavailable-quantity') !== undefined, true);
    assert.equal(find(tree, 'wallet-position-stale-quantity') !== undefined, true);
    assert.match(text(find(tree, 'wallet-position-stale')), /1,120,000원.*\+4.82%.*이전 시세/);
    assert.doesNotMatch(text(tree), /internal/);
  });
  for (const status of ['suspended', 'closed']) {
    it(`${status} disables exchange while preserving readable holdings and history`, (t) => {
      const h = createHomeHarness(); t.after(h.close); h.account.status = status; h.seed(h.account, { points: [] });
      const { tree } = h.renderWallet();
      assert.equal(find(tree, 'wallet-exchange').props.disabled, true);
      assert.equal(find(tree, 'wallet-exchange').props.accessibilityState.disabled, true);
      assert.equal(find(tree, 'wallet-ledger').props.disabled, false);
      assert.equal(find(tree, 'wallet-orders').props.disabled, false);
      find(tree, 'wallet-ledger').props.onPress();
      assert.deepEqual(h.navigation.at(-1), ['WalletTransactions']);
      find(tree, 'wallet-orders').props.onPress();
      assert.deepEqual(h.navigation.at(-1), ['TradeHistory', { accountId: h.account.id }]);
    });
  }
  it('fails closed on integrity errors while transient failures stay local and retryable', (t) => {
    const h = createHomeHarness(); t.after(h.close); h.seed(h.account, { points: [] });
    h.client.setQueryData(QUERY_KEYS.tradingAccount.holdings(h.account.id), { tradingAccountId: h.account.id, positions: [holding('0')] });
    h.renderWallet();
    const query = h.client.getQueryCache().find({ queryKey: QUERY_KEYS.tradingAccount.holdings(h.account.id) });
    query.setState({ status: 'error', error: new HoldingsContractError() });
    const failed = h.renderWallet().tree;
    assert.equal(find(failed, 'home-summary-card') === undefined, true);
    assert.equal(find(failed, 'wallet-composition') === undefined, true);
    assert.equal(find(failed, 'wallet-exchange-item') === undefined, true);
    assert.ok(find(failed, 'wallet-ledger'));
    assert.ok(find(failed, 'wallet-orders'));
    query.setState({ status: 'error', error: new Error('offline') });
    const transient = h.renderWallet().tree;
    assert.ok(find(transient, 'home-summary-card'));
    assert.ok(find(transient, 'wallet-composition'));
    assert.equal(elements(transient, 'ErrorState').length, 1, 'ordinary refresh failure is explicit while preserving previous holdings');
    assert.ok(find(transient, 'wallet-position-0'));
  });
});
