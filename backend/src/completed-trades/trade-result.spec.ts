jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));
import { Prisma } from '../generated/prisma/client';
import { entryFeeShare, holdingBefore, parseTradeKey } from './trade-result';

const D = (value: string) => new Prisma.Decimal(value);
const at = (second: number) => new Date(Date.UTC(2027, 0, 5, 1, 0, second));

describe('parseTradeKey', () => {
  it('reads the four kinds of keys the app holds', () => {
    expect(parseTradeKey('spot:asset-1')).toEqual({
      kind: 'spot',
      id: 'asset-1',
    });
    expect(
      parseTradeKey('execution:0190b7a2-0000-7000-8000-000000000001'),
    ).toEqual({
      kind: 'execution',
      id: '0190b7a2-0000-7000-8000-000000000001',
    });
  });

  it.each([
    undefined,
    null,
    7,
    '',
    'order:',
    'ledger:1',
    'order:1:2',
    'order:a b',
    `order:${'x'.repeat(65)}`,
    { kind: 'order', id: '1' },
  ])('refuses %p', (value) => {
    expect(parseTradeKey(value)).toBeNull();
  });
});

describe('holdingBefore', () => {
  const fill = (
    id: string,
    side: 'buy' | 'sell',
    quantity: string,
    gross: string | null,
    second: number,
  ) => ({
    id,
    side,
    quantity: D(quantity),
    grossAmount: gross === null ? null : D(gross),
    executedAt: at(second),
  });
  const read = (
    fills: Array<ReturnType<typeof fill>>,
    orderId: string,
    held: string,
  ) => {
    const before = holdingBefore(fills, orderId, D(held));
    return before && [before.quantity.toFixed(), before.averageBuyPrice];
  };
  const fills = [
    fill('b1', 'buy', '10', '1000', 1),
    fill('s1', 'sell', '4', '480', 2),
    fill('b2', 'buy', '6', '900', 3),
    fill('s2', 'sell', '3', '500', 4),
  ];

  it('is the quantity and the average buy price of what was held then', () => {
    expect(read(fills, 's1', '9')).toEqual(['10', '100.00000000']);
    // 6 left at 100, 6 more at 150.
    expect(read(fills, 's2', '9')).toEqual(['12', '125.00000000']);
  });

  it('starts over once everything was sold', () => {
    const again = [
      fill('b1', 'buy', '10', '1000', 1),
      fill('s1', 'sell', '10', '2000', 2),
      fill('b2', 'buy', '2', '600', 3),
      fill('s2', 'sell', '1', '400', 4),
    ];
    expect(read(again, 's2', '1')).toEqual(['2', '300.00000000']);
  });

  it('proves nothing when the fills do not end at the holding', () => {
    expect(read(fills, 's2', '8')).toBeNull();
    expect(read(fills.slice(1), 's2', '9')).toBeNull();
    expect(read(fills, 'unknown', '9')).toBeNull();
  });

  it('proves nothing when two fills share an instant', () => {
    const tied = [...fills, fill('b3', 'buy', '1', '100', 4)];
    expect(read(tied, 's2', '10')).toBeNull();
  });

  it('has no price for a buy without its amount, until all of it is sold', () => {
    const [b1, ...rest] = fills;
    const missing = [{ ...b1, grossAmount: null }, ...rest];
    expect(read(missing, 's2', '9')).toEqual(['12', null]);
    const over = [
      { ...b1, grossAmount: null },
      fill('s1', 'sell', '10', '1', 2),
      fill('b2', 'buy', '2', '600', 3),
      fill('s2', 'sell', '1', '400', 4),
    ];
    expect(read(over, 's2', '1')).toEqual(['2', '300.00000000']);
  });
});

describe('entryFeeShare', () => {
  const fill = (
    id: string,
    operation: 'open' | 'increase' | 'reduce' | 'close',
    quantity: string,
    fee: string,
    after: string,
  ) => ({
    id,
    operation,
    quantity: D(quantity),
    feeAmount: D(fee),
    positionQuantityAfter: D(after),
  });
  const share = (fills: Array<ReturnType<typeof fill>>, id: string) => {
    const found = entryFeeShare(fills, id);
    return found && [found.fee.toFixed(4), found.held.toFixed()];
  };
  const fills = [
    fill('open', 'open', '1', '10', '1'),
    fill('r1', 'reduce', '0.9', '7', '0.1'),
    fill('add', 'increase', '0.9', '20', '1'),
    fill('r2', 'reduce', '0.5', '6', '0.5'),
    fill('end', 'close', '0.5', '6', '0'),
  ];

  it('takes the closed quantity’s share of the entry fees still held', () => {
    expect(share(fills, 'r1')).toEqual(['9.0000', '1']);
    // 1 left of the first entry and 20 of the second.
    expect(share(fills, 'r2')).toEqual(['10.5000', '1']);
  });

  it('leaves exactly the rest for the last close', () => {
    const parts = ['r1', 'r2', 'end'].map(
      (id) => entryFeeShare(fills, id)!.fee,
    );
    expect(parts.reduce((sum, fee) => sum.add(fee), D('0')).toFixed(8)).toBe(
      '30.00000000',
    );
  });

  it('proves nothing when a stored quantity does not follow', () => {
    expect(share([fills[0], ...fills.slice(2)], 'r2')).toBeNull();
    expect(share(fills, 'unknown')).toBeNull();
  });
});
