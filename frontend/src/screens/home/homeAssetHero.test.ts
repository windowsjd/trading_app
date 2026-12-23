import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { homeTotalPnlKrw } from '../../features/tradingAccount/homePortfolio.ts';

const require = createRequire(import.meta.url);
const { interactionHarness, React, act } = require('../../../test/interactionTestHarness.cjs');

const find = (renderer: any, testID: string) =>
  renderer.root.findAll((node: any) => typeof node.type === 'string' && node.props.testID === testID)[0];
const textOf = (node: any) =>
  node.findAllByType('Text').flatMap((n: any) => [n.props.children].flat(Infinity))
    .filter((v: any) => typeof v === 'string' || typeof v === 'number').join('');

describe('homeTotalPnlKrw financial accuracy across account modes', () => {
  it('uses server investmentPnlKrw verbatim for general and beginner cumulative_principal summaries', () => {
    assert.equal(
      homeTotalPnlKrw({
        summary: {
          totalAssetKrw: '9282116.00000000',
          returnRateMethod: 'cumulative_principal',
          investmentPnlKrw: '-717884.00000000',
          initialFundingKrw: '10000000.00000000',
        },
      }),
      '-717884.00000000',
    );
    // Missing investmentPnlKrw stays unknown, never 0.
    assert.equal(
      homeTotalPnlKrw({
        summary: {
          totalAssetKrw: '9282116.00000000',
          returnRateMethod: 'cumulative_principal',
          investmentPnlKrw: null,
          initialFundingKrw: '10000000.00000000',
        },
      }),
      null,
    );
  });

  it('computes season total PnL from totalAssetKrw minus initialFundingKrw when investmentPnlKrw is null', () => {
    // Even if rounded returnRate is -7.18%, total PnL is exact -717,884 (never reverse-calculated -718,000).
    assert.equal(
      homeTotalPnlKrw({
        summary: {
          totalAssetKrw: '9282116.00000000',
          returnRateMethod: 'initial_capital',
          investmentPnlKrw: null,
          initialFundingKrw: '10000000.00000000',
        },
      }),
      '-717884.00000000',
    );
    // Falls back to account.initialCapitalKrw if summary.initialFundingKrw is absent.
    assert.equal(
      homeTotalPnlKrw({
        summary: {
          totalAssetKrw: '10500000.00000000',
          returnRateMethod: 'initial_capital',
          investmentPnlKrw: null,
          initialFundingKrw: null,
        },
        initialCapitalKrw: '10000000.00000000',
      }),
      '500000.00000000',
    );
    // Without initial capital, stays null (never 0).
    assert.equal(
      homeTotalPnlKrw({
        summary: {
          totalAssetKrw: '10500000.00000000',
          returnRateMethod: 'initial_capital',
          investmentPnlKrw: null,
          initialFundingKrw: null,
        },
      }),
      null,
    );
  });

  it('uses immutable settled finalResult totalAssetKrw minus initialCapitalKrw and never falls back to live summary', () => {
    assert.equal(
      homeTotalPnlKrw({
        settled: true,
        summary: {
          totalAssetKrw: '999999',
          returnRateMethod: 'initial_capital',
          investmentPnlKrw: '999999',
          initialFundingKrw: '10000000',
        },
        finalResult: {
          state: 'available',
          resultSource: 'season_rankings',
          totalAssetKrw: '25400000',
          returnRate: '154',
          returnRateMethod: 'initial_capital',
          rank: 2,
          tier: 'diamond',
          maxDrawdown: '10',
          totalFillCount: 4,
          reachedReturnAt: null,
          endAt: '2026-10-08T03:00:00.000Z',
          capturedAt: '2026-10-08T03:07:00.000Z',
        },
        initialCapitalKrw: '10000000',
      }),
      '15400000.00000000',
    );
    assert.equal(
      homeTotalPnlKrw({
        settled: true,
        summary: null,
        finalResult: { state: 'unavailable', reason: 'FINAL_RANKING_UNAVAILABLE' },
        initialCapitalKrw: '10000000',
      }),
      null,
    );
  });
});

describe('HomeAssetHero unified layout and unrealized PnL tooltip', () => {
  it('opens speech-bubble tooltip on ? tap, closes on backdrop tap, screen blur, and account change', (t) => {
    let focused = true;
    const listeners: Array<() => void> = [];
    const h = interactionHarness();
    h.dimensions = { width: 320, height: 568, fontScale: 2 };
    const Hero = h.load('src/screens/home/HomeAssetHero.tsx', {
      '../../components/common/ScreenSheetHost': {
        SheetPortal: ({ children }: any) => children,
        useOwnerScreenFocused: () => {
          const [value, setValue] = React.useState(focused);
          React.useEffect(() => {
            const sync = () => setValue(focused);
            listeners.push(sync);
            return () => {
              const idx = listeners.indexOf(sync);
              if (idx >= 0) listeners.splice(idx, 1);
            };
          }, []);
          return value;
        },
      },
    }).default;

    const summary = {
      totalAssetKrw: '9282116.00000000',
      returnRate: '-7.18',
      returnRateMethod: 'cumulative_principal',
      investmentPnlKrw: '-717884.00000000',
      initialFundingKrw: '10000000.00000000',
      unrealizedPnlKrw: '-545454.00000000',
      futuresUnrealizedPnlKrw: '0.00000000',
    };
    const renderHero = (accountId: string) =>
      React.createElement(Hero, { accountId, summary, initialCapitalKrw: '10000000' });

    const r = h.render(renderHero('acc-1'));
    t.after(() => act(() => r.unmount()));

    assert.equal(textOf(find(r, 'home-total-pnl-value')), '-717,884원 (-7.18%)');
    assert.equal(textOf(find(r, 'home-unrealized-pnl-value')), '-545,454원');
    assert.equal(find(r, 'home-unrealized-pnl-tooltip') === undefined, true);

    // Open tooltip on ? press.
    act(() => find(r, 'home-unrealized-pnl-info').props.onPress());
    assert.equal(find(r, 'home-unrealized-pnl-tooltip') !== undefined, true);
    assert.equal(
      textOf(find(r, 'home-unrealized-pnl-tooltip')),
      '현재 보유 중인 종목과 선물 포지션에서 발생한 미실현 손익입니다. 총 손익에는 이미 확정된 손익과 수수료, 환율 변동 등도 반영됩니다.',
    );

    // Close on outside backdrop press.
    act(() => find(r, 'home-unrealized-pnl-tooltip-backdrop').props.onPress());
    assert.equal(find(r, 'home-unrealized-pnl-tooltip') === undefined, true);

    // Open again, then navigate away (screen blur) -> closes automatically.
    act(() => find(r, 'home-unrealized-pnl-info').props.onPress());
    assert.equal(find(r, 'home-unrealized-pnl-tooltip') !== undefined, true);
    act(() => {
      focused = false;
      listeners.forEach((fn) => fn());
    });
    assert.equal(find(r, 'home-unrealized-pnl-tooltip') === undefined, true);

    // Focus back, open again, then switch account -> closes automatically.
    act(() => {
      focused = true;
      listeners.forEach((fn) => fn());
    });
    act(() => find(r, 'home-unrealized-pnl-info').props.onPress());
    assert.equal(find(r, 'home-unrealized-pnl-tooltip') !== undefined, true);
    act(() => r.update(renderHero('acc-2')));
    assert.equal(find(r, 'home-unrealized-pnl-tooltip') === undefined, true);
  });

  it('handles positive, negative, zero, and unknown values without substituting 0 for missing data', (t) => {
    const h = interactionHarness();
    const Hero = h.load('src/screens/home/HomeAssetHero.tsx', {
      '../../components/common/ScreenSheetHost': {
        SheetPortal: ({ children }: any) => children,
        useOwnerScreenFocused: () => true,
      },
    }).default;

    for (const [label, summary, expectedTotal, expectedUnrealized] of [
      [
        'positive',
        { totalAssetKrw: '11250000', returnRate: '12.5', returnRateMethod: 'cumulative_principal', investmentPnlKrw: '1250000', unrealizedPnlKrw: '500000', futuresUnrealizedPnlKrw: '250000' },
        '+1,250,000원 (+12.50%)',
        '+750,000원',
      ],
      [
        'zero',
        { totalAssetKrw: '10000000', returnRate: '0', returnRateMethod: 'cumulative_principal', investmentPnlKrw: '0', unrealizedPnlKrw: '0', futuresUnrealizedPnlKrw: '0' },
        '0원 (0.00%)',
        '0원',
      ],
      [
        'unknown',
        { totalAssetKrw: '10000000', returnRate: null, returnRateMethod: 'cumulative_principal', investmentPnlKrw: null, unrealizedPnlKrw: null, futuresUnrealizedPnlKrw: '0' },
        '알 수 없음',
        '알 수 없음',
      ],
    ] as const) {
      const r = h.render(React.createElement(Hero, { accountId: label, summary }));
      assert.equal(textOf(find(r, 'home-total-pnl-value')), expectedTotal, label);
      assert.equal(textOf(find(r, 'home-unrealized-pnl-value')), expectedUnrealized, label);
      act(() => r.unmount());
    }
    t.after(() => undefined);
  });
});
