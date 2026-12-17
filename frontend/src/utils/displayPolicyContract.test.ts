import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

function read(sourcePath: string) {
  return readFileSync(path.join(process.cwd(), 'src', sourcePath), 'utf8');
}

const marketRow = read('features/market/MarketAssetRow.tsx');
const marketScreen = read('screens/market/MarketScreen.tsx');
// The search is inline in the Market screen (2026-12-17): the screen and its field.
const marketSearch = read('screens/market/MarketScreen.tsx') + read('screens/market/MarketSearchField.tsx');
const marketSearchQuery = read('features/market/useMarketAssetSearch.ts');
const orderAssetSheet = read('screens/order/OrderAssetSheet.tsx');
const assetDetail = read('screens/asset/AssetDetailScreen.tsx');
const assetChart = read('screens/asset/AssetChartScreen.tsx');
const tradingScreen = read('screens/order/OrderScreen.tsx');
const orderScreen = read('screens/order/OrderPanel.tsx');
const orderMapper = read('features/order/mapper.ts');
const recordMapper = read('features/record/api.ts');
const recordOrderList = read('screens/history/TradeHistoryScreen.tsx');
const seasonAccountHome = read('screens/home/SeasonAccountHome.tsx');
const walletFxScreen = read('screens/wallet/WalletFxSheet.tsx');

describe('numeric asset symbol display contract', () => {
  it('uses shared helpers across market, detail, order and record surfaces', () => {
    assert.match(marketRow, /getAssetSymbolMarketDisplay\(displayItem\)/u);
    assert.match(marketSearch, /<MarketAssetRow\s+item=\{item\}/u);
    assert.match(assetChart, /getTradingPair\(asset\)/u);
    assert.match(read('features/asset/tradingHeader.ts'), /getAssetNameDisplay\(asset\)/u);
    assert.match(orderScreen, /label=\{stockLayout \? side === 'buy' \? '매수 주문' : '매도 주문' : side === 'buy' \? '매수' : '매도'\}/u);
    assert.match(orderMapper, /getAssetNameDisplay\(asset\)/u);
    assert.match(recordMapper, /getAssetSymbolDisplay\(/u);
    assert.match(recordOrderList, /display\.symbol \?/u);
  });

  it('keeps numeric-symbol search wired to the API query', () => {
    // The Market tab's inline search and the order asset sheet share one query; neither builds its own.
    assert.match(marketSearchQuery, /search:\s*trimmedSearchText \|\| undefined/u);
    for (const source of [marketSearch, orderAssetSheet]) {
      assert.match(source, /useMarketAssetSearch\(/u);
      assert.match(source, /placeholder="종목명 또는 심볼 검색"/u);
      assert.match(source, /<MarketAssetRow/u);
    }
    assert.doesNotMatch(orderAssetSheet, /getAssets|useInfiniteQuery/u);
    // The Market screen's own query is the plain list: it never sends a search text itself.
    assert.doesNotMatch(marketSearch, /\bsearch:\s*(query|typed|searchText)/u);
    assert.match(marketSearch, /searchText: query,/u);
  });

  it('does not render raw market-row symbols or dangling separators', () => {
    assert.doesNotMatch(marketRow, /\{displayItem\.symbol\}\s*·/u);
    assert.doesNotMatch(marketSearch, /\{item\.symbol\}\s*·/u);
  });
});

describe('separate asset and account availability display contract', () => {
  it('keeps market list and search independent of account mode', () => {
    assert.doesNotMatch(marketScreen, /accountMode|useTradingAccount/u);
    assert.doesNotMatch(marketRow, /accountMode/u);
    assert.doesNotMatch(marketSearch, /accountMode|useTradingAccount/u);
    assert.match(marketRow, /getMarketException\(displayItem\)/u);
    assert.match(marketSearch, /<MarketAssetRow/u);
    assert.match(read('features/market/marketPresentation.ts'), /getAssetTradingWarning\(item\)/u);
  });

  it('sanitizes asset reasons on detail and order surfaces', () => {
    assert.doesNotMatch(assetDetail, /<OrderPanel/u);
    assert.match(tradingScreen, /<OrderPanel/u);
    assert.match(orderScreen, /getAssetTradingWarning\(/u);
    assert.doesNotMatch(assetDetail, /asset\.tradeBlockedReason\s*\?\?/u);
    assert.doesNotMatch(orderScreen, /asset\.tradeBlockedReason\s*\?\?/u);
  });

  it('uses account-aware capability and API-error messages', () => {
    assert.match(seasonAccountHome, /getCapabilityBlockMessage\(/u);
    assert.match(orderScreen, /!action.request.seasonUi/u);
    assert.match(walletFxScreen, /capabilities\?\.isGeneral === true/u);
    assert.doesNotMatch(seasonAccountHome, /CAPABILITY_BLOCK_MESSAGE\[/u);
  });
});

const datetimeSources = [
  'components/charts/CandlestickChart.tsx',
  'features/order/mapper.ts',
  'features/record/api.ts',
  'features/reward/api.ts',
  'features/wallet/mapper.ts',
  'screens/home/PortfolioScreen.tsx',
  'features/wallet/transactions.ts',
  'screens/record/RecordSeasonDetailScreen.tsx',
  'screens/record/RecordSeasonListScreen.tsx',
  'screens/season/SeasonJoinScreen.tsx',
];

describe('KST timestamp display contract', () => {
  it('routes every current user-facing timestamp surface through the helper', () => {
    for (const sourcePath of datetimeSources) {
      assert.match(read(sourcePath), /formatKstDateTime/u, sourcePath);
    }
    // The FX wallet summary no longer shows the rate capture time; the
    // execution time stays in the success sheet via features/wallet/mapper.ts.
    assert.doesNotMatch(walletFxScreen, /formatKstDateTime|capturedAt\)|수집 시각/u);
    // Quest completion instants remain in progress data, but the card no
    // longer renders a timestamp surface.
    assert.doesNotMatch(read('screens/quest/BeginnerQuestList.tsx'), /formatKstDateTime|완료 ·/u);
  });

  it('keeps date-only fields out of the datetime formatter', () => {
    const homeCharts = read('screens/home/HomeAssetTrend.tsx');
    assert.match(homeCharts, /label: point\.snapshotDate/u);
    assert.doesNotMatch(homeCharts, /formatKstDateTime/u);
    const ranking = read('screens/ranking/RankingScreen.tsx');
    const recordDetail = read('screens/record/RecordSeasonDetailScreen.tsx');
    assert.doesNotMatch(ranking, /formatKstDateTime\([^)]*rankingDate/u);
    assert.doesNotMatch(recordDetail, /formatKstDateTime\([^)]*snapshotDate/u);
  });
});
