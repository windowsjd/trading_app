jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import type { FuturesDirection } from '../generated/prisma/client';
import {
  assessExposure,
  limitEntryCancelNotice,
  repriceExposure,
  type FuturesExposure,
} from './futures-effective-leverage';
import { futuresDecimal as d } from './futures-math';

const RATE = 1_000;
/** Amounts in 만 원 at the Mark; contracts are priced 100 USD unless given. */
const position = (
  man: number,
  {
    instrumentId = 'btc',
    direction = 'long' as FuturesDirection,
    mark = 100,
  } = {},
) => ({
  instrumentId,
  direction,
  quantity: d(String((man * 10_000) / RATE / mark)),
  averageEntryPrice: d(String(mark)),
  markPrice: d(String(mark)),
});
const account = (
  totalMan: number,
  positions: ReturnType<typeof position>[] = [],
): FuturesExposure => ({
  totalAssetKrw: d(String(totalMan * 10_000)),
  usdKrwRate: d(String(RATE)),
  positions,
});
const usd = (man: number) => d(String((man * 10_000) / RATE));
const limit = (
  man: number,
  price: number,
  direction: FuturesDirection = 'long',
  instrumentId = 'btc',
) => ({
  instrumentId,
  direction,
  quantity: usd(man).div(price),
  limitPrice: d(String(price)),
});

describe('the effective-leverage cap', () => {
  it('allows 50,000,000 on total assets of 10,000,000 and nothing more', () => {
    expect(assessExposure(account(1_000), usd(5_000)).exceeded).toBe(false);
    expect(
      assessExposure(account(1_000), usd(5_000).add('0.00000001')).exceeded,
    ).toBe(true);
    expect(assessExposure(account(1_000)).remainingUsd.toFixed(8)).toBe(
      '50000.00000000',
    );
  });

  it('adds long and short, and every contract', () => {
    const held = account(1_000, [
      position(2_000),
      position(1_500, { direction: 'short' }),
      position(1_000, { instrumentId: 'eth', mark: 2_500 }),
    ]);
    const { exceeded, remainingUsd } = assessExposure(held, usd(500));
    expect([exceeded, remainingUsd.toFixed(2)]).toEqual([false, '0.00']);
    expect(assessExposure(held, usd(501)).exceeded).toBe(true);
    expect(assessExposure(held).remainingUsd.toFixed(2)).toBe('5000.00');
  });

  it('leaves nothing to a position a loss has pushed past the cap', () => {
    const over = assessExposure(account(700, [position(4_200)]));
    expect([over.exceeded, over.remainingUsd.toFixed(8)]).toEqual([
      true,
      '0.00000000',
    ]);
    // Back under it, the difference is open again.
    expect(
      assessExposure(account(700, [position(3_000)])).remainingUsd.toFixed(2),
    ).toBe('5000.00');
  });

  it('allows nothing on total assets of zero or below', () => {
    for (const total of [0, -10]) {
      const { exceeded, remainingUsd } = assessExposure(account(total), '1');
      expect([exceeded, remainingUsd.toFixed(0)]).toEqual([true, '0']);
    }
  });

  it('rounds the remaining amount down', () => {
    const exposure = { ...account(1), usdKrwRate: d('1300') };
    // 50,000 KRW / 1,300 = 38.461538461…
    expect(assessExposure(exposure).remainingUsd.toFixed(8)).toBe(
      '38.46153846',
    );
  });

  it('moves the total and both directions of the repriced contract only', () => {
    const repriced = repriceExposure(
      account(1_000, [
        position(3_000),
        position(1_000, { direction: 'short' }),
        position(500, { instrumentId: 'eth', mark: 50 }),
      ]),
      'btc',
      d('90'),
    );
    // Long −300, short +100.
    expect(repriced.totalAssetKrw.toFixed(0)).toBe('8000000');
    expect(repriced.positions.map((row) => row.markPrice.toFixed(0))).toEqual([
      '90',
      '90',
      '50',
    ]);
  });
});

describe('the cancel notice of a limit entry', () => {
  // 10,000,000 of total assets and a long of 30,000,000 at 100.
  const held = account(1_000, [position(3_000)]);
  const notice = (
    entry: ReturnType<typeof limit>,
    { exposure = held, others = 0 } = {},
  ) => limitEntryCancelNotice(exposure, entry, usd(others), d('100'));

  it('is registrable today at 4.5 times', () => {
    expect(assessExposure(held, usd(1_500)).exceeded).toBe(false);
  });

  it('says it will be canceled at 90, and may be at 97', () => {
    // 90: total 7,000,000, positions 42,000,000 → 6 times.
    expect(notice(limit(1_500, 90))).toBe('immediate');
    // 97: total 9,100,000, positions 44,100,000 → about 4.85 times.
    expect(notice(limit(1_500, 97))).toBe('possible');
  });

  it('agrees with the check of the fill on the account as it then is', () => {
    for (const [man, price] of [
      [1_500, 90],
      [1_500, 97],
      [500, 95],
      [2_000, 93],
    ]) {
      const entry = limit(man, price);
      const atFill = repriceExposure(held, 'btc', entry.limitPrice);
      const refused = assessExposure(
        atFill,
        entry.quantity.mul(entry.limitPrice),
      ).exceeded;
      expect([man, price, notice(entry) === 'immediate']).toEqual([
        man,
        price,
        refused,
      ]);
    }
  });

  it('is silent below 4 times and only possible at exactly 4 and exactly 5', () => {
    const flat = account(1_000);
    const at = (man: number) =>
      notice(limit(man, 100), { exposure: flat, others: 0 });
    expect([at(3_999), at(4_000), at(5_000), at(5_001)]).toEqual([
      null,
      'possible',
      'possible',
      'immediate',
    ]);
  });

  it('counts the other pending entries for "possible" only', () => {
    const flat = account(1_000);
    const entry = limit(1_000, 100);
    expect(notice(entry, { exposure: flat })).toBeNull();
    expect(notice(entry, { exposure: flat, others: 2_999 })).toBeNull();
    expect(notice(entry, { exposure: flat, others: 3_000 })).toBe('possible');
    // Past 5 times only together with the others: still not certain.
    expect(notice(entry, { exposure: flat, others: 9_000 })).toBe('possible');
  });

  it('follows the positions as they are taken and reduced', () => {
    const entry = limit(1_500, 97);
    const now = (man: number) =>
      notice(entry, { exposure: account(1_000, [position(man)]) });
    expect([now(3_500), now(3_000), now(1_000)]).toEqual([
      'immediate',
      'possible',
      null,
    ]);
  });

  it('uses the price now for an entry the price has already passed', () => {
    // A long limit of 150 fills at 100; its positions are worth no more then.
    expect(notice(limit(4_500, 150), { exposure: account(1_000) })).toBeNull();
    const short = limit(4_000, 80, 'short');
    // 50,000,000 at 100, not the 40,000,000 its limit price would say.
    expect(notice(short, { exposure: account(1_000) })).toBe('possible');
    expect(
      notice(limit(4_001, 80, 'short'), { exposure: account(1_000) }),
    ).toBe('immediate');
  });
});
