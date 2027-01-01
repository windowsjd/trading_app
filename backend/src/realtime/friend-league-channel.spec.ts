import { EventEmitter } from 'node:events';

jest.mock('../generated/prisma/client', () => ({
  ...jest.requireActual<object>('../generated/prisma/enums'),
  PrismaClient: class PrismaClient {},
  Prisma: jest.requireActual<object>('@prisma/client/runtime/client'),
}));

import { AssetTickerGateway } from './asset-ticker.gateway';
import { BinanceRealtimePriceEventBus } from '../providers/binance/binance-realtime-price-event-bus.service';
import { KisRealtimePriceEventBus } from '../providers/kis/kis-realtime-price-event-bus.service';
import { MarketPriceEventService } from '../providers/market-price-event.service';

class Socket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  readonly sent: Array<Record<string, unknown>> = [];
  send(raw: string) {
    this.sent.push(JSON.parse(raw) as Record<string, unknown>);
  }
  close = jest.fn();
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

function setup(handler?: { handle: jest.Mock; drop: jest.Mock }) {
  const prisma = {
    user: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ status: 'active', tokenVersion: 0 }),
    },
  };
  const gateway = new AssetTickerGateway(
    ...([
      prisma,
      { verifyAsync: jest.fn().mockResolvedValue({ sub: 'user-1', tv: 0 }) },
      { get: jest.fn().mockReturnValue('test-secret') },
      { getAssetPrice: jest.fn() },
      { get: jest.fn() },
      new MarketPriceEventService(
        new KisRealtimePriceEventBus(),
        new BinanceRealtimePriceEventBus(),
      ),
    ] as unknown as ConstructorParameters<typeof AssetTickerGateway>),
  );
  if (handler) Object.assign(gateway, { friendLeagues: handler });
  const socket = new Socket();
  const connect = (authorization: string | undefined = 'Bearer token') =>
    gateway.handleConnection(
      socket as never,
      { url: '/', headers: { authorization } } as never,
    );
  return { gateway, socket, connect, prisma };
}

describe('friend_league on the shared socket', () => {
  const frame = (type: string) =>
    JSON.stringify({ type, channel: 'friend_league', leagueId: 'league-1' });

  it('hands the frame over with the user the token belongs to, never one the frame names', async () => {
    const handler = { handle: jest.fn(), drop: jest.fn() };
    const { socket, connect } = setup(handler);
    await connect();
    socket.emit(
      'message',
      Buffer.from(
        JSON.stringify({
          type: 'subscribe',
          channel: 'friend_league',
          leagueId: 'league-1',
          userId: 'someone-else',
        }),
      ),
    );
    await settled();
    expect(handler.handle).toHaveBeenCalledTimes(1);
    const [from, userId, frame] = handler.handle.mock.calls[0] as unknown[];
    expect(from === socket).toBe(true);
    expect(userId).toBe('user-1');
    expect(frame).toMatchObject({
      type: 'subscribe',
      leagueId: 'league-1',
    });
  });

  it('forgets the socket when it closes', async () => {
    const handler = { handle: jest.fn(), drop: jest.fn() };
    const { gateway, socket, connect } = setup(handler);
    await connect();
    gateway.handleDisconnect(socket as never);
    expect(handler.drop).toHaveBeenCalledTimes(1);
    const [dropped] = handler.drop.mock.calls[0] as unknown[];
    expect(dropped === socket).toBe(true);
  });

  it('never reaches the leagues without a valid token', async () => {
    const handler = { handle: jest.fn(), drop: jest.fn() };
    const { socket, connect, prisma } = setup(handler);
    prisma.user.findUnique.mockResolvedValue(null);
    await connect();
    socket.emit('message', Buffer.from(frame('subscribe')));
    await settled();
    expect(handler.handle).not.toHaveBeenCalled();
    expect(socket.close).toHaveBeenCalledWith(1008, 'Unauthorized');
  });

  it('a failing league channel answers that socket only and keeps it open', async () => {
    const handler = {
      handle: jest.fn().mockRejectedValue(new Error('database away')),
      drop: jest.fn(),
    };
    const { socket, connect } = setup(handler);
    await connect();
    socket.emit('message', Buffer.from(frame('subscribe')));
    await settled();
    expect(socket.close).not.toHaveBeenCalled();
    expect(socket.sent.map((message) => message.type)).toEqual(['error']);
    expect(JSON.stringify(socket.sent)).not.toContain('database away');
  });
});
