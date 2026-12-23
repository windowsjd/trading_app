import assert from 'node:assert/strict';
import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { createLedgerHarness, elements } from '../../../test/ledgerTestHarness.cjs';
import {
  applyCurrencyFilter,
  applyWalletFilter,
  compatibleLedgerType,
  getKstTodayDateString,
  getLedgerRowDisplay,
  getLedgerTypeFilters,
  isValidKstDateRange,
  isValidKstDateString,
  kstDateStartMs,
  kstNextDateStartMs,
  mergeLedgerPages,
  parseWalletLedgerResponse,
  resolveLedgerPeriodDates,
  shiftKstDays,
  shiftKstMonths,
  walletFilterToQuery,
  WalletLedgerContractError,
} from './transactions.ts';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';

// The backend service test compares its serialized response to THIS SAME file.
const fixture = JSON.parse(readFileSync(new URL('../../../../backend/docs/fixtures/wallet-ledger.json', import.meta.url), 'utf8'));
const page = (currency: 'KRW' | 'USD' | null = 'KRW') => {
  const base = structuredClone(fixture[(currency ?? 'KRW').toLowerCase()].data);
  if (currency === null) {
    base.filters.currency = null;
    base.transactions = [
      ...fixture.krw.data.transactions,
      ...fixture.usd.data.transactions,
    ];
    base.pagination = {
      limit: 20,
      offset: 0,
      total: base.transactions.length,
      returned: base.transactions.length,
      nextOffset: null,
    };
  }
  return base;
};
const listOf = (h: any) => elements(h.render(), 'FlatList')[0];
const labels = (node: any) => elements(node, 'Text').map((element: any) => element.props.children);
function chips(h: any, title: string) {
  const header = listOf(h).props.ListHeaderComponent;
  const group = elements(header, 'View').find((node: any) =>
    Array.isArray(node.props.children) && node.props.children[0]?.props.children === title,
  );
  return elements(group).filter((node: any) => typeof node.type === 'function' && node.props.onPress);
}
function press(h: any, group: string, label: string) {
  const chip = chips(h, group).find((node: any) => node.props.label === label);
  assert.ok(chip, `${group}: ${label}`);
  chip.props.onPress();
  h.render();
}
async function receive(h: any, response: any) {
  h.response = response;
  h.render();
  try {
    const data = await h.options.queryFn({ pageParam: 0 });
    h.query.data = { pages: [data] };
    h.query.isError = false;
  } catch (error) {
    h.query.error = error;
    h.query.isError = true;
  }
  return h.render();
}

describe('wallet ledger contract and real screen integration', () => {
  it('renders backend transactions/id through the actual API and screen with default currency 전체 and includeInitialGrant', async () => {
    const h = createLedgerHarness();
    const mixed = page(null);
    mixed.filters.includeInitialGrant = true;
    await receive(h, { success: true, data: mixed });
    const list = listOf(h);
    assert.deepEqual(list.props.data.map(list.props.keyExtractor), ['wtx-fx-source', 'wtx-ad', 'wtx-buy', 'wtx-sell', 'wtx-fx-target']);
    assert.equal(new Set(list.props.data.map(list.props.keyExtractor)).size, 5);
    assert.equal(h.requests[0].path, '/trading-accounts/ta-1/wallet-transactions');
    assert.deepEqual(h.requests[0].params, { includeInitialGrant: 'true', limit: 20, offset: 0 });
    const buy = list.props.renderItem({ item: list.props.data[2] });
    assert.ok(labels(buy).includes('매수'));
    assert.ok(labels(buy).includes('삼성전자 · 005930'));
    assert.ok(labels(buy).includes('10주'));
    assert.ok(labels(buy).includes('- 1,000,000원'));
    assert.ok(labels(buy).includes('잔액 9,000,000원'));
    assert.ok(labels(buy).includes('2026-09-02 09:00'));
    assert.equal(h.requests.length, 1, 'rendering trade rows makes no Order/Asset network calls');
    // No duplicate title inside screen body (header title is 자금 내역).
    assert.equal(labels(list.props.ListHeaderComponent).includes('지갑 원장'), false);
    assert.equal(labels(list.props.ListHeaderComponent).includes('자금 내역'), false);
  });

  it('renders USD sell and FX target using their persisted USD balances, never KRW valuation', async () => {
    const h = createLedgerHarness({ currencyCode: 'USD' });
    const usdData = page('USD');
    usdData.filters.includeInitialGrant = true;
    await receive(h, { success: true, data: usdData });
    const list = listOf(h);
    const sell = labels(list.props.renderItem({ item: list.props.data[0] }));
    assert.ok(sell.includes('매도'));
    assert.ok(sell.includes('Apple · AAPL'));
    assert.ok(sell.includes('2주'));
    assert.ok(sell.includes('+ $450'));
    assert.ok(sell.includes('잔액 $1,200'));
    const fx = labels(list.props.renderItem({ item: list.props.data[1] }));
    assert.ok(fx.includes('환전'));
    assert.ok(fx.includes('잔액 $750'));
    assert.ok(!sell.some((label: unknown) => typeof label === 'string' && label.includes('원')));
  });

  it('renders persisted initial_grant rows with exact label, wallet, amount, balance and distinguishes account_reset', async () => {
    const data = page('KRW');
    data.filters.includeInitialGrant = true;
    data.transactions = [
      {
        id: 'wtx-reset-1',
        walletId: 'wallet-0',
        walletScope: 'securities',
        transfer: null,
        currencyCode: 'KRW',
        direction: 'credit',
        txType: 'account_reset',
        referenceType: 'general_account_reset',
        referenceId: 'reset-1',
        amount: '3000000.00000000',
        balanceAfter: '10000000.00000000',
        occurredAt: '2026-12-23T01:00:00.000Z',
        createdAt: '2026-12-23T01:00:00.000Z',
        asset: null,
        trade: null,
      },
      {
        id: 'wtx-grant-1',
        walletId: 'wallet-0',
        walletScope: 'securities',
        transfer: null,
        currencyCode: 'KRW',
        direction: 'credit',
        txType: 'initial_grant',
        referenceType: 'general_account_open',
        referenceId: 'ta-1',
        amount: '10000000.00000000',
        balanceAfter: '10000000.00000000',
        occurredAt: '2026-12-22T03:00:00.000Z',
        createdAt: '2026-12-22T03:00:00.000Z',
        asset: null,
        trade: null,
      },
    ];
    data.pagination = { limit: 20, offset: 0, total: 2, returned: 2, nextOffset: null };
    const h = createLedgerHarness({ currencyCode: 'KRW' });
    await receive(h, { success: true, data });
    const list = listOf(h);
    const resetLabels = labels(list.props.renderItem({ item: list.props.data[0] }));
    assert.ok(resetLabels.includes('계정 초기화'));
    assert.ok(resetLabels.includes('일반계정 초기화로 잔액 조정'));
    assert.equal(resetLabels.includes('최초 지급금'), false);

    const grantLabels = labels(list.props.renderItem({ item: list.props.data[1] }));
    assert.ok(grantLabels.includes('최초 지급금'));
    assert.ok(grantLabels.includes('+ 10,000,000원'));
    assert.ok(grantLabels.includes('증권 KRW · 입금'));
    assert.ok(grantLabels.includes('잔액 10,000,000원'));
    assert.ok(grantLabels.includes('2026-12-22 12:00'));

    assert.ok(chips(h, '유형').some((chip: any) => chip.props.label === '최초 지급금'));
    press(h, '유형', '최초 지급금');
    assert.deepEqual(
      h.options.queryKey,
      QUERY_KEYS.tradingAccount.walletTransactions('ta-1', {
        currency: 'KRW',
        walletScope: undefined,
        direction: undefined,
        txType: 'initial_grant',
        fromDate: undefined,
        toDate: undefined,
        includeInitialGrant: true,
        limit: 20,
      }),
    );

    // Without includeInitialGrant=true, parser still rejects initial_grant for backward safety.
    assert.throws(
      () => parseWalletLedgerResponse(data, 'ta-1', { currency: 'KRW', includeInitialGrant: false }),
      WalletLedgerContractError,
    );
  });

  it('requires server confirmation of includeInitialGrant when requested, while accepting legitimate empty filtered pages and legacy responses', async () => {
    // 1. Requested includeInitialGrant=true, server omits filters.includeInitialGrant (e.g. version skew) -> fail closed!
    const missingFlag = page(null);
    delete missingFlag.filters.includeInitialGrant;
    assert.throws(
      () => parseWalletLedgerResponse(missingFlag, 'ta-1', { includeInitialGrant: true }),
      WalletLedgerContractError,
    );
    const hMissing = createLedgerHarness();
    const treeMissing = await receive(hMissing, { success: true, data: missingFlag });
    assert.equal(hMissing.query.error instanceof WalletLedgerContractError, true);
    assert.equal(treeMissing.type, 'ErrorState');
    assert.equal(elements(treeMissing, 'FlatList').length, 0);

    // 2. Requested includeInitialGrant=true, server returns false / null / string -> fail closed!
    for (const invalidValue of [false, null, 'true', 1]) {
      const mismatch = page('KRW');
      mismatch.filters.includeInitialGrant = invalidValue;
      assert.throws(
        () => parseWalletLedgerResponse(mismatch, 'ta-1', { currency: 'KRW', includeInitialGrant: true }),
        WalletLedgerContractError,
      );
    }

    // 3. Requested includeInitialGrant=false explicitly -> requires server to echo false (rejects omitted or true).
    const omitForFalse = page('KRW');
    delete omitForFalse.filters.includeInitialGrant;
    assert.throws(
      () => parseWalletLedgerResponse(omitForFalse, 'ta-1', { currency: 'KRW', includeInitialGrant: false }),
      WalletLedgerContractError,
    );
    const trueForFalse = page('KRW');
    trueForFalse.filters.includeInitialGrant = true;
    assert.throws(
      () => parseWalletLedgerResponse(trueForFalse, 'ta-1', { currency: 'KRW', includeInitialGrant: false }),
      WalletLedgerContractError,
    );
    const validFalse = page('KRW');
    validFalse.filters.includeInitialGrant = false;
    assert.equal(
      parseWalletLedgerResponse(validFalse, 'ta-1', { currency: 'KRW', includeInitialGrant: false }).transactions.length,
      validFalse.transactions.length,
    );

    // 4. Requested includeInitialGrant=true with filters that legitimately yield zero initial_grant rows -> valid!
    const filteredNoGrant = page('USD');
    filteredNoGrant.filters = {
      currency: 'USD',
      walletScope: 'crypto_spot',
      walletId: null,
      direction: null,
      txType: null,
      fromDate: '2026-12-23',
      toDate: '2026-12-23',
      includeInitialGrant: true,
    };
    filteredNoGrant.transactions = [];
    filteredNoGrant.pagination = { limit: 20, offset: 0, total: 0, returned: 0, nextOffset: null };
    assert.equal(
      parseWalletLedgerResponse(filteredNoGrant, 'ta-1', {
        currency: 'USD',
        walletScope: 'crypto_spot',
        fromDate: '2026-12-23',
        toDate: '2026-12-23',
        includeInitialGrant: true,
      }).transactions.length,
      0,
    );

    // 5. Legacy call (includeInitialGrant omitted in params): accepts legacy 3-key response or includeInitialGrant=false, rejects true.
    const legacy = page('KRW');
    delete legacy.filters.includeInitialGrant;
    assert.equal(parseWalletLedgerResponse(legacy, 'ta-1', { currency: 'KRW' }).transactions.length, legacy.transactions.length);
    const legacyWithFalse = page('KRW');
    legacyWithFalse.filters.includeInitialGrant = false;
    assert.equal(parseWalletLedgerResponse(legacyWithFalse, 'ta-1', { currency: 'KRW' }).transactions.length, legacyWithFalse.transactions.length);
    const legacyWithTrue = page('KRW');
    legacyWithTrue.filters.includeInitialGrant = true;
    assert.throws(
      () => parseWalletLedgerResponse(legacyWithTrue, 'ta-1', { currency: 'KRW' }),
      WalletLedgerContractError,
    );
  });

  it('shows both transfer legs, their wallet identities and a shared USD route', async () => {
    const data = page('USD');
    data.filters.includeInitialGrant = true;
    const transfer = { sourceWalletId: 'sec-usd', destinationWalletId: 'spot-usd', sourceWalletScope: 'securities', destinationWalletScope: 'crypto_spot' };
    data.transactions = ['debit', 'credit'].map((direction, index) => ({
      ...data.transactions[0], id: 'transfer-leg-' + index, direction,
      txType: 'wallet_transfer', referenceType: 'wallet_transfer', referenceId: 'transfer-1',
      walletId: index === 0 ? 'sec-usd' : 'spot-usd', walletScope: index === 0 ? 'securities' : 'crypto_spot',
      amount: '500.00000000', balanceAfter: index === 0 ? '700.00000000' : '500.00000000',
      asset: null, trade: null, transfer,
    }));
    data.pagination = { ...data.pagination, total: 2, returned: 2, nextOffset: null };
    const h = createLedgerHarness({ currencyCode: 'USD' });
    await receive(h, { success: true, data });
    const list = listOf(h);
    assert.equal(list.props.data.length, 2);
    for (const [index, row] of list.props.data.entries()) {
      const displayed = labels(list.props.renderItem({ item: row }));
      assert.ok(displayed.includes('이체'));
      assert.ok(displayed.includes('증권 USD → 암호화폐 · 현물 USD'));
      assert.ok(displayed.includes(index === 0 ? '증권 USD · 출금' : '암호화폐 현물 · 입금'));
      assert.ok(displayed.includes(index === 0 ? '- $500' : '+ $500'));
      assert.ok(displayed.includes(index === 0 ? '잔액 $700' : '잔액 $500'));
    }
    assert.ok(chips(h, '유형').some((chip: any) => chip.props.label === '이체'));
    press(h, '유형', '이체');
    assert.deepEqual(
      h.options.queryKey,
      QUERY_KEYS.tradingAccount.walletTransactions('ta-1', {
        currency: 'USD',
        walletScope: undefined,
        direction: undefined,
        txType: 'wallet_transfer',
        fromDate: undefined,
        toDate: undefined,
        includeInitialGrant: true,
        limit: 20,
      }),
    );
    const corrupted = structuredClone(data);
    corrupted.transactions[0].walletId = 'spot-usd';
    assert.throws(() => parseWalletLedgerResponse(corrupted, 'ta-1', { currency: 'USD', includeInitialGrant: true }), WalletLedgerContractError);
    assert.equal(compatibleLedgerType('wallet_transfer', 'debit', 'general', 'KRW'), 'all');
  });

  it('offers 전체/KRW/USD defaulting to 전체, honors route USD, and prevents currency/wallet filter conflicts', () => {
    const h = createLedgerHarness({ data: page(null) });
    assert.deepEqual(chips(h, '통화').map((chip: any) => chip.props.label), ['전체', 'KRW', 'USD']);
    assert.equal(chips(h, '통화').find((chip: any) => chip.props.active).props.label, '전체');
    assert.deepEqual(chips(h, '지갑').map((chip: any) => chip.props.label), ['전체', '증권 KRW', '증권 USD', '암호화폐 현물', '암호화폐 선물']);
    assert.equal(chips(h, '지갑').find((chip: any) => chip.props.active).props.label, '전체');

    // Selecting 증권 KRW forces currency to KRW.
    press(h, '지갑', '증권 KRW');
    assert.equal(chips(h, '통화').find((chip: any) => chip.props.active).props.label, 'KRW');
    assert.equal(chips(h, '지갑').find((chip: any) => chip.props.active).props.label, '증권 KRW');

    // Selecting 암호화폐 선물 forces currency to USD.
    press(h, '지갑', '암호화폐 선물');
    assert.equal(chips(h, '통화').find((chip: any) => chip.props.active).props.label, 'USD');
    assert.equal(chips(h, '지갑').find((chip: any) => chip.props.active).props.label, '암호화폐 선물');

    // Selecting incompatible currency KRW resets wallet to 전체.
    press(h, '통화', 'KRW');
    assert.equal(chips(h, '지갑').find((chip: any) => chip.props.active).props.label, '전체');

    // Selecting 암호화폐 현물 -> then 통화 전체 resets wallet to 전체.
    press(h, '지갑', '암호화폐 현물');
    assert.equal(chips(h, '통화').find((chip: any) => chip.props.active).props.label, 'USD');
    press(h, '통화', '전체');
    assert.equal(chips(h, '지갑').find((chip: any) => chip.props.active).props.label, '전체');

    // Route currencyCode='USD' still initializes currency to USD.
    const usd = createLedgerHarness({ currencyCode: 'USD', data: page('USD') });
    usd.render();
    assert.equal(chips(usd, '통화').find((chip: any) => chip.props.active).props.label, 'USD');

    // Account switch produces a separate query key.
    h.account.selectedAccountId = 'ta-2';
    h.render();
    assert.notDeepEqual(h.options.queryKey, usd.options.queryKey);
  });

  it('displays server principal overview at top per account mode without changing on filter changes', () => {
    const generalPortfolio = {
      tradingAccountId: 'ta-1',
      mode: 'general',
      state: 'available',
      summary: {
        totalAssetKrw: '12500000',
        returnRate: '4.17',
        returnRateMethod: 'cumulative_principal',
        initialFundingKrw: '10000000',
        cumulativeExternalFundingKrw: '12000000',
        cumulativeAdRewardKrw: '2000000',
        investmentPnlKrw: '500000',
        performanceEpoch: { sequence: 0, startedAt: '2026-09-01T00:00:00.000Z' },
      },
    };
    const h = createLedgerHarness({ data: page(null), mode: 'general', portfolio: generalPortfolio });
    const principalText = (harness: any) => {
      const header = listOf(harness).props.ListHeaderComponent;
      const node = elements(header).find((el: any) => typeof el.type === 'function' && el.type.name === 'PrincipalOverview');
      assert.equal(node !== undefined, true);
      return labels(node.type(node.props)).join(' ');
    };
    assert.match(principalText(h), /누적 투자원금.*12,000,000원/);
    assert.match(principalText(h), /최초 지급금.*10,000,000원/);
    assert.match(principalText(h), /누적 광고 보상금.*2,000,000원/);

    // Filter changes never alter the displayed account principal summary.
    press(h, '지갑', '암호화폐 현물');
    assert.match(principalText(h), /누적 투자원금.*12,000,000원/);

    // Reset epoch shows 초기화 기준 자금 and reset note.
    h.portfolioQuery.data = {
      ...generalPortfolio,
      summary: {
        ...generalPortfolio.summary,
        cumulativeExternalFundingKrw: '10001000',
        cumulativeAdRewardKrw: '1000',
        performanceEpoch: { sequence: 1, startedAt: '2026-10-20T06:00:00.000Z' },
      },
    };
    assert.match(principalText(h), /초기화 기준 자금.*10,000,000원/);
    assert.match(principalText(h), /2026-10-20 15:00 일반계정 초기화 이후의 성과입니다\./);

    // Beginner mode omits ad reward line.
    const beginner = createLedgerHarness({
      data: page(null),
      mode: 'beginner',
      portfolio: { ...generalPortfolio, mode: 'beginner' },
    });
    const beginnerText = principalText(beginner);
    assert.match(beginnerText, /누적 투자원금.*12,000,000원/);
    assert.doesNotMatch(beginnerText, /광고 보상금/);

    // Season mode uses season opening capital only, never cumulative principal / ad reward.
    const season = createLedgerHarness({
      data: page(null),
      mode: 'season',
      initialCapitalKrw: '10000000',
      portfolio: { tradingAccountId: 'ta-1', mode: 'season', state: 'available', summary: null },
    });
    const seasonText = principalText(season);
    assert.match(seasonText, /최초 지급금.*10,000,000원/);
    assert.doesNotMatch(seasonText, /누적 투자원금|광고 보상금/);
  });

  it('supports period presets and custom KST date range picker without invalid ranges', () => {
    const h = createLedgerHarness({ data: page(null) });
    assert.deepEqual(chips(h, '기간').map((chip: any) => chip.props.label), ['전체', '1주', '1개월', '3개월', '직접 선택']);
    assert.equal(chips(h, '기간').find((chip: any) => chip.props.active).props.label, '전체');

    press(h, '기간', '1주');
    const weekKey = h.options.queryKey;
    assert.match(String(weekKey.at(-1)), /fromDate=\d{4}-\d{2}-\d{2}.*toDate=\d{4}-\d{2}-\d{2}/);

    press(h, '기간', '직접 선택');
    const header = listOf(h).props.ListHeaderComponent;
    const fromButton = elements(header).find((n: any) => n.props.testID === 'ledger-date-from');
    const toButton = elements(header).find((n: any) => n.props.testID === 'ledger-date-to');
    assert.equal(fromButton !== undefined && toButton !== undefined, true);
    fromButton.props.onPress();
    const withSheet = h.render();
    const sheet = elements(withSheet).find((n: any) => n.props.testID === 'ledger-date-picker-sheet');
    assert.equal(sheet !== undefined, true);
    const picker = elements(sheet).find((n: any) => typeof n.type === 'function' && n.type.name === 'KstCalendarPicker');
    assert.equal(picker !== undefined, true);
    const renderedPicker = picker.type(picker.props);
    const { fromDate, toDate } = picker.props.range;
    // Dates after toDate are disabled when picking 시작일.
    const nextDay = shiftKstDays(toDate, 1);
    const dayAfter = elements(renderedPicker).find((n: any) => n.props.testID === `ledger-calendar-day-${nextDay}`);
    if (dayAfter) assert.equal(dayAfter.props.disabled, true);
    // Picking a valid start date updates customRange and resets query pagination key.
    const validStart = fromDate;
    const validDay = elements(renderedPicker).find((n: any) => n.props.testID === `ledger-calendar-day-${validStart}`);
    if (validDay) {
      assert.equal(validDay.props.disabled, false);
      validDay.props.onPress();
      assert.match(String(h.render() && h.options.queryKey.at(-1)), new RegExp(`fromDate=${validStart}`));
    }
  });

  it('shows direction-compatible types and atomically resets an invalid selection to all', () => {
    const h = createLedgerHarness({ currencyCode: 'KRW', data: page('KRW') });
    assert.deepEqual(chips(h, '유형').map((chip: any) => chip.props.label), ['전체', '최초 지급금', '매수', '매도', '환전', '광고 보상']);
    press(h, '방향', '출금');
    assert.deepEqual(chips(h, '유형').map((chip: any) => chip.props.label), ['전체', '매수', '환전']);
    press(h, '유형', '매수');
    assert.deepEqual(
      h.options.queryKey,
      QUERY_KEYS.tradingAccount.walletTransactions('ta-1', {
        currency: 'KRW',
        walletScope: undefined,
        direction: 'debit',
        txType: 'order_buy',
        fromDate: undefined,
        toDate: undefined,
        includeInitialGrant: true,
        limit: 20,
      }),
    );
    press(h, '방향', '입금');
    assert.deepEqual(chips(h, '유형').map((chip: any) => chip.props.label), ['전체', '최초 지급금', '매도', '환전', '광고 보상']);
    assert.equal(chips(h, '유형').find((chip: any) => chip.props.active).props.label, '전체');
    press(h, '유형', '매도');
    press(h, '방향', '출금');
    assert.equal(chips(h, '유형').find((chip: any) => chip.props.active).props.label, '전체');
  });

  it('keeps exchange selected for either direction and limits ad reward and wallet types to real scopes', () => {
    assert.equal(compatibleLedgerType('exchange', 'credit', 'season', 'USD'), 'exchange');
    assert.equal(compatibleLedgerType('exchange', 'debit', 'general', 'KRW'), 'exchange');
    assert.equal(compatibleLedgerType('initial_grant', 'credit', 'season', 'all'), 'initial_grant');
    assert.equal(compatibleLedgerType('initial_grant', 'debit', 'general', 'KRW'), 'all');
    assert.equal(compatibleLedgerType('wallet_transfer', 'all', 'general', 'all'), 'wallet_transfer');
    const h = createLedgerHarness({ currencyCode: 'KRW', data: page('KRW') });
    press(h, '유형', '광고 보상');
    press(h, '통화', 'USD');
    assert.ok(!chips(h, '유형').some((chip: any) => chip.props.label === '광고 보상'));
    assert.equal(chips(h, '유형').find((chip: any) => chip.props.active).props.label, '전체');
    assert.ok(!getLedgerTypeFilters('all', 'season', 'KRW').some((type) => type.key === 'ad_reward'));
    for (const direction of ['all', 'credit', 'debit'] as const) {
      assert.ok(!getLedgerTypeFilters(direction, 'general', 'KRW').some((type) => ['fee', 'adjustment', 'settlement'].includes(type.key)));
    }
  });

  it('merges pages by canonical id, follows nextOffset and retains first trade balanceAfter', () => {
    const first = page('KRW');
    first.transactions = first.transactions.slice(0, 2);
    first.pagination = { limit: 2, offset: 0, total: 3, returned: 2, nextOffset: 2 };
    const second = page('KRW');
    second.transactions = second.transactions.slice(2);
    second.pagination = { limit: 2, offset: 2, total: 3, returned: 1, nextOffset: null };
    parseWalletLedgerResponse(first, 'ta-1', { currency: 'KRW', limit: 2 });
    parseWalletLedgerResponse(second, 'ta-1', { currency: 'KRW', limit: 2, offset: 2 });
    assert.equal(mergeLedgerPages([first, second, first]).length, 3);
    assert.equal(mergeLedgerPages([first, second]).at(-1)!.balanceAfter, '9000000.00000000');
    const h = createLedgerHarness({ currencyCode: 'KRW', data: first });
    h.query.data.pages.push(second);
    assert.equal(listOf(h).props.data.length, 3);
    assert.equal(h.options.getNextPageParam(first), 2);
    assert.equal(h.options.getNextPageParam(second), undefined);
    let fetched = 0;
    h.query.hasNextPage = true;
    h.query.fetchNextPage = () => { fetched += 1; };
    listOf(h).props.onEndReached();
    assert.equal(fetched, 1);
    h.query.isFetchingNextPage = true;
    h.query.isFetching = true;
    listOf(h).props.onEndReached();
    assert.equal(fetched, 1);
    h.query.isFetchingNextPage = false;
    listOf(h).props.onEndReached();
    assert.equal(fetched, 1, 'refresh/background fetch also blocks another page request');
  });

  it('does not silently discard unknown/historical financial rows or mislabel ad funding as profit', () => {
    const historical = page('KRW');
    for (const txType of ['fee', 'adjustment', 'settlement', 'futures_pnl', 'future_financial_type']) {
      const row = { ...historical.transactions[1], txType };
      const data = { ...historical, transactions: [row], pagination: { ...historical.pagination, total: 1, returned: 1 } };
      assert.equal(parseWalletLedgerResponse(data, 'ta-1', { currency: 'KRW' }).transactions.length, 1);
      assert.ok(getLedgerRowDisplay(row).title);
    }
    const h = createLedgerHarness({ currencyCode: 'KRW', data: page('KRW') });
    const list = listOf(h);
    const reward = labels(list.props.renderItem({ item: list.props.data[1] }));
    assert.ok(reward.includes('광고 보상'));
    assert.ok(reward.includes('외부 가상자금 유입'));
    assert.ok(reward.includes('+ 1,000원'));
  });

  it('turns malformed API success into ErrorState without optional shape fallbacks', async () => {
    const broken = [
      (p: any) => { p.items = p.transactions; delete p.transactions; },
      (p: any) => { p.transactions[0].transactionId = p.transactions[0].id; delete p.transactions[0].id; },
      (p: any) => { delete p.filters; },
      (p: any) => { delete p.transactions[0].createdAt; },
      (p: any) => { delete p.transactions[0].referenceId; },
      (p: any) => { p.transactions[0].amount = 1000000; },
      (p: any) => { p.transactions[0].balanceAfter = 'invalid'; },
      (p: any) => { p.transactions[0].currencyCode = 'USD'; },
      (p: any) => { p.transactions[2].asset = null; },
      (p: any) => { p.transactions[0].id = p.transactions[1].id; },
      (p: any) => { p.pagination.returned = 100; },
      (p: any) => { p.pagination.nextOffset = 0; },
      (p: any) => { p.tradingAccountId = undefined; },
    ];
    for (const corrupt of broken) {
      const data = page('KRW');
      data.filters.includeInitialGrant = true;
      corrupt(data);
      const h = createLedgerHarness({ currencyCode: 'KRW' });
      const tree = await receive(h, { success: true, data });
      assert.ok(h.query.error instanceof WalletLedgerContractError);
      assert.equal(tree.type, 'ErrorState');
      assert.equal(elements(tree, 'FlatList').length, 0);
    }
  });

  it('uses empty/error/integrity states correctly for both account modes', async () => {
    for (const mode of ['general', 'season']) {
      const h = createLedgerHarness({ currencyCode: 'KRW', mode });
      const empty = page('KRW');
      empty.filters.includeInitialGrant = true;
      empty.transactions = [];
      empty.pagination = { limit: 20, offset: 0, total: 0, returned: 0, nextOffset: null };
      await receive(h, { success: true, data: empty });
      assert.equal(listOf(h).props.ListEmptyComponent.type, 'EmptyState');
      h.query.isError = true;
      h.query.error = new Error('offline');
      assert.equal(listOf(h).props.data.length, 0, 'failed refresh retains the last good empty response');
      h.query.data = undefined;
      assert.equal(h.render().type, 'ErrorState');
      h.query.error = { response: { status: 500, data: { error: { code: mode === 'general' ? 'GENERAL_ACCOUNT_INTEGRITY' : 'FINANCIAL_SCOPE_REPAIR_REQUIRED' } } } };
      assert.equal(h.render().props.title, '데이터를 안전하게 표시할 수 없습니다.');
      h.account.selectedAccountId = null;
      h.account.isEmpty = true;
      assert.ok(elements(h.render(), 'AccountSwitcher').length);
      assert.equal(h.options.enabled, false);
    }
  });

  it('keeps long asset names, amounts, balance and date on wrapping vertical rows', () => {
    const h = createLedgerHarness({ currencyCode: 'KRW', data: page('KRW') });
    const list = listOf(h);
    const row = structuredClone(list.props.data[2]);
    row.asset.name = '아주 긴 종목 이름 '.repeat(10);
    row.amount = '123456789012.00000000';
    const rendered = list.props.renderItem({ item: row });
    assert.ok(labels(rendered).includes(`${row.asset.name} · 005930`));
    assert.notEqual(rendered.props.style.flexDirection, 'row');
    assert.ok(elements(rendered, 'Text').every((text: any) => text.props.numberOfLines === undefined));
    const currencyChip = chips(h, '통화')[1];
    assert.equal(currencyChip.type(currencyChip.props).props.accessibilityState.selected, true);
  });

  it('puts each figure on the line of what it belongs to; the header names the account without its status', () => {
    const h = createLedgerHarness({ currencyCode: 'KRW', data: page('KRW') });
    const list = listOf(h);
    const header = labels(list.props.ListHeaderComponent);
    assert.equal(header.includes('선택 계정'), true);
    assert.equal(header.some((label: unknown) => typeof label === 'string' && label.includes('운영 중')), false);
    const line = (rendered: any, kind: string) => elements(rendered, 'View').find((node: any) => String(node.props.testID).endsWith(`-${kind}-line`));
    const buy = list.props.renderItem({ item: list.props.data[2] });
    assert.deepEqual(labels(line(buy, 'amount')), ['매수', '- 1,000,000원']);
    assert.deepEqual(labels(line(buy, 'balance')), ['삼성전자 · 005930', '잔액 9,000,000원']);
    const extra = labels(buy).slice(4);
    assert.equal(extra.includes('10주') && extra.includes('증권 KRW · 출금'), true);
    assert.equal(extra.at(-1), '2026-09-02 09:00', 'the time closes the row');
    const fx = list.props.renderItem({ item: list.props.data[0] });
    assert.equal(labels(line(fx, 'balance'))[0], '증권 KRW · 출금');
    assert.equal(labels(fx).filter((label: unknown) => label === '증권 KRW · 출금').length, 1, 'no repeated line');
    for (const kind of ['amount', 'balance']) {
      const style = line(buy, kind).props.style;
      assert.equal(style.flexDirection === 'row' && style.flexWrap === 'wrap', true, kind);
      const [start, end] = elements(line(buy, kind), 'Text').map((text: any) => Object.assign({}, ...[text.props.style].flat()));
      assert.equal(start.flexShrink === 1 && start.minWidth === 0, true);
      assert.equal(end.marginLeft === 'auto' && end.flexShrink === 1, true);
    }
  });
});

describe('KST date range & wallet coupling helpers', () => {
  it('computes KST dates, presets, month clamps, and exact UTC boundaries', () => {
    // 2026-12-22T15:30:00Z is already 2026-12-23 00:30 KST!
    const now = Date.parse('2026-12-22T15:30:00.000Z');
    assert.equal(getKstTodayDateString(now), '2026-12-23');
    assert.deepEqual(resolveLedgerPeriodDates('all', { fromDate: '2026-12-01', toDate: '2026-12-23' }, now), {});
    assert.deepEqual(resolveLedgerPeriodDates('1w', { fromDate: '2026-12-01', toDate: '2026-12-23' }, now), { fromDate: '2026-12-17', toDate: '2026-12-23' });
    assert.deepEqual(resolveLedgerPeriodDates('1m', { fromDate: '2026-12-01', toDate: '2026-12-23' }, now), { fromDate: '2026-11-23', toDate: '2026-12-23' });
    assert.deepEqual(resolveLedgerPeriodDates('3m', { fromDate: '2026-12-01', toDate: '2026-12-23' }, now), { fromDate: '2026-09-23', toDate: '2026-12-23' });
    assert.equal(shiftKstDays('2026-03-01', -1), '2026-02-28');
    assert.equal(shiftKstMonths('2026-03-31', -1), '2026-02-28');
    assert.equal(shiftKstMonths('2024-03-31', -1), '2024-02-29');
    assert.equal(isValidKstDateString('2026-02-30'), false);
    assert.equal(isValidKstDateRange('2026-12-20', '2026-12-10'), false);
    assert.equal(resolveLedgerPeriodDates('custom', { fromDate: '2026-12-20', toDate: '2026-12-10' }), null);
    assert.equal(kstDateStartMs('2026-12-23'), Date.parse('2026-12-22T15:00:00.000Z'));
    assert.equal(kstNextDateStartMs('2026-12-23'), Date.parse('2026-12-23T15:00:00.000Z'));
  });

  it('couples currency and wallet filters consistently without invalid combinations', () => {
    assert.deepEqual(applyWalletFilter('all', 'securities_krw'), { currency: 'KRW', wallet: 'securities_krw' });
    assert.deepEqual(applyWalletFilter('KRW', 'crypto_spot'), { currency: 'USD', wallet: 'crypto_spot' });
    assert.deepEqual(applyWalletFilter('KRW', 'crypto_futures'), { currency: 'USD', wallet: 'crypto_futures' });
    assert.deepEqual(applyCurrencyFilter('crypto_spot', 'KRW'), { currency: 'KRW', wallet: 'all' });
    assert.deepEqual(applyCurrencyFilter('securities_krw', 'USD'), { currency: 'USD', wallet: 'all' });
    assert.deepEqual(applyCurrencyFilter('crypto_futures', 'all'), { currency: 'all', wallet: 'all' });
    assert.deepEqual(walletFilterToQuery('all', 'all'), { currency: undefined, walletScope: undefined });
    assert.deepEqual(walletFilterToQuery('USD', 'crypto_futures'), { currency: 'USD', walletScope: 'crypto_futures' });
  });
});

describe('ledger executed quantity contract', () => {
  it('preserves fractional and large Decimal strings and uses stock/crypto units', () => {
    for (const [quantity, display] of [['0.50000000', '0.5'], ['0.00001000', '0.00001'], ['9007199254740993.12345678', '9007199254740993.12345678']]) {
      const data = page('KRW');
      const row = data.transactions.find((item: any) => item.txType === 'order_buy');
      row.trade.quantity = quantity;
      const parsed = parseWalletLedgerResponse(data, 'ta-1', { currency: 'KRW' });
      assert.equal(getLedgerRowDisplay(parsed.transactions.at(-1)!).quantity, `${display}주`);
      row.asset.assetType = 'crypto'; row.asset.symbol = 'BTC';
      assert.equal(getLedgerRowDisplay(row).quantity, `${display} BTC`);
    }
  });
  it('rejects absent, zero, malformed quantity and unknown asset types at the API boundary', () => {
    for (const mutate of [
      (row: any) => { delete row.trade; }, (row: any) => { row.trade = null; },
      ...[0, '0.00000000', '-1', 'NaN', '1e-5', '0.000000001'].map((quantity) => (row: any) => { row.trade.quantity = quantity; }),
      (row: any) => { delete row.asset.assetType; },
    ]) {
      const data = page('KRW'); mutate(data.transactions.at(-1));
      assert.throws(() => parseWalletLedgerResponse(data, 'ta-1', { currency: 'KRW' }), WalletLedgerContractError);
    }
  });
  it('does not show trade quantity for FX or ad rewards, and rejects unexpected metadata', () => {
    const data = page('KRW');
    for (const row of data.transactions.slice(0, 2)) assert.equal(getLedgerRowDisplay(row).quantity, null);
    data.transactions[0].trade = { quantity: '1.00000000' };
    assert.throws(() => parseWalletLedgerResponse(data, 'ta-1', { currency: 'KRW' }), WalletLedgerContractError);
  });
});
