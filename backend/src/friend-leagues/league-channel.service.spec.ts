import { WebSocket } from 'ws';
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('./chat-read.service', () => ({ LeagueChatReadService: class {} }));
import { LeagueChannelService } from './league-channel.service';
import type { LeagueEvent } from './league-events.service';

type Sent = Record<string, unknown>;
class Socket {
  readyState: number = WebSocket.OPEN;
  bufferedAmount = 0;
  readonly sent: Sent[] = [];
  send(text: string) {
    this.sent.push(JSON.parse(text) as Sent);
  }
  types() {
    return this.sent.map((message) => message.type);
  }
}

function room(members: string[]) {
  let listener: (event: LeagueEvent | { type: 'reconnected' }) => void;
  const active = new Set(members);
  const state = { lastSeq: 5, truncated: false, fails: false };
  const reads: Array<{ users: string[]; after: number; upTo: number }> = [];
  const gates: Array<() => void> = [];
  const membership = jest.fn(
    async ({ where }: { where: { userId: string } }) => {
      // The position belongs to the moment of the read, not of the answer.
      const { lastSeq } = state;
      await Promise.resolve();
      return active.has(where.userId)
        ? { league: { chat: { lastSeq } } }
        : null;
    },
  );
  const forReaders = jest.fn(
    async (
      _leagueId: string,
      users: string[],
      range: { after: number; upTo: number },
    ) => {
      reads.push({ users: [...users].sort(), ...range });
      if (gates.length > 0) await new Promise<void>((go) => gates.push(go));
      if (state.fails) throw new Error('database');
      return {
        truncated: state.truncated,
        readers: new Map(
          users
            .filter((userId) => active.has(userId))
            .map((userId) => [userId, [{ seq: range.upTo, readBy: userId }]]),
        ),
      };
    },
  );
  const service = new LeagueChannelService(
    { friendLeagueMember: { findFirst: membership } } as never,
    { forReaders } as never,
    {
      subscribe: (next: typeof listener) => {
        listener = next;
        return () => {};
      },
    } as never,
  );
  service.onModuleInit();
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    service,
    active,
    state,
    reads,
    membership,
    forReaders,
    settle,
    async tell(event: LeagueEvent | { type: 'reconnected' }) {
      listener(event);
      await settle();
    },
    async open(userId: string, leagueId = 'l1') {
      const socket = new Socket();
      await service.handle(socket as never, userId, {
        type: 'subscribe',
        leagueId,
      });
      return socket;
    },
  };
}
const message = (seq: number): LeagueEvent => ({
  type: 'message',
  leagueId: 'l1',
  seq,
});

describe('LeagueChannelService', () => {
  it('opens a room for a member and for nobody else', async () => {
    const h = room(['mic']);
    const mic = await h.open('mic');
    expect(mic.sent).toEqual([
      {
        type: 'subscribed',
        channel: 'friend_league',
        leagueId: 'l1',
        lastSeq: 5,
      },
    ]);
    const outsider = await h.open('outsider');
    expect(outsider.sent).toEqual([
      {
        type: 'subscription_error',
        channel: 'friend_league',
        leagueId: 'l1',
        code: 'FRIEND_LEAGUE_NOT_FOUND',
      },
    ]);
    await h.tell(message(6));
    await h.tell({ type: 'updated', leagueId: 'l1' });
    expect(outsider.sent).toHaveLength(1);
    expect(mic.types()).toEqual([
      'subscribed',
      'friend_league_messages',
      'friend_league_updated',
    ]);
  });

  it('reads new messages once for the room and shapes them per reader', async () => {
    const h = room(['mic', 'minsu']);
    const sockets = [
      await h.open('mic'),
      await h.open('mic'),
      await h.open('minsu'),
    ];
    await h.tell(message(6));
    expect(h.reads).toEqual([
      { users: ['mic', 'minsu'], after: 5, upTo: 6, limit: 20 },
    ]);
    expect(sockets[0].sent[1]).toMatchObject({ after: 5, upTo: 6 });
    expect(
      sockets.map(
        (socket) =>
          (socket.sent[1].messages as Array<{ readBy: string }>)[0].readBy,
      ),
    ).toEqual(['mic', 'mic', 'minsu']);
    // An event that arrives late or twice reads nothing again.
    await h.tell(message(6));
    await h.tell(message(4));
    expect(h.reads).toHaveLength(1);
  });

  it('checks membership before every delivery and closes the room of others', async () => {
    const h = room(['mic', 'minsu']);
    const [mic, minsu] = [await h.open('mic'), await h.open('minsu')];
    // The removal event was lost: the next batch still finds out.
    h.active.delete('minsu');
    await h.tell(message(6));
    expect(minsu.sent[1]).toEqual({
      type: 'unsubscribed',
      channel: 'friend_league',
      leagueId: 'l1',
      reason: 'not_member',
    });
    await h.tell(message(7));
    expect(minsu.sent).toHaveLength(2);
    expect(mic.sent).toHaveLength(3);
    expect(h.reads[1].users).toEqual(['mic']);
  });

  it('closes every open room of a removed member at once', async () => {
    const h = room(['mic', 'minsu']);
    const [phone, tablet, mic] = [
      await h.open('minsu'),
      await h.open('minsu'),
      await h.open('mic'),
    ];
    await h.tell({ type: 'member_removed', leagueId: 'l1', userId: 'minsu' });
    for (const socket of [phone, tablet])
      expect(socket.sent[1]).toMatchObject({
        type: 'unsubscribed',
        reason: 'not_member',
      });
    await h.tell(message(6));
    await h.tell({
      type: 'message_deleted',
      leagueId: 'l1',
      messageId: 'm1',
    });
    expect(phone.sent).toHaveLength(2);
    expect(mic.types()).toEqual([
      'subscribed',
      'friend_league_messages',
      'friend_league_message_deleted',
    ]);
  });

  it('never loses a removal or a message that happens while a room opens', async () => {
    const h = room(['mic']);
    const socket = new Socket();
    const opening = h.service.handle(socket as never, 'mic', {
      type: 'subscribe',
      leagueId: 'l1',
    });
    // The position was read as 5, then message 6 was announced.
    await h.tell(message(6));
    await opening;
    expect(socket.sent[0]).toMatchObject({ type: 'subscribed', lastSeq: 6 });

    const removed = new Socket();
    const second = h.service.handle(removed as never, 'mic', {
      type: 'subscribe',
      leagueId: 'l1',
    });
    void h.tell({ type: 'member_removed', leagueId: 'l1', userId: 'mic' });
    await second;
    expect(removed.types()).toEqual(['unsubscribed']);
    await h.tell(message(7));
    expect(removed.sent).toHaveLength(1);
  });

  it('asks the app to read for itself when it cannot deliver', async () => {
    const h = room(['mic']);
    const mic = await h.open('mic');
    h.state.fails = true;
    await h.tell(message(6));
    h.state.fails = false;
    h.state.truncated = true;
    await h.tell(message(60));
    await h.tell({ type: 'reconnected' });
    // The messages of a deleted account went all at once.
    await h.tell({ type: 'resync', leagueId: 'l1' });
    expect(mic.sent.slice(1)).toEqual([
      { type: 'friend_league_sync', leagueId: 'l1' },
      { type: 'friend_league_sync', leagueId: 'l1' },
      { type: 'friend_league_sync', leagueId: 'l1' },
      { type: 'friend_league_sync', leagueId: 'l1' },
    ]);
  });

  it('forgets closed sockets and skips one that is far behind', async () => {
    const h = room(['mic', 'minsu']);
    const [gone, slow, mic] = [
      await h.open('minsu'),
      await h.open('mic'),
      await h.open('mic'),
    ];
    gone.readyState = WebSocket.CLOSED;
    slow.bufferedAmount = 2_000_000;
    await h.tell(message(6));
    expect(h.reads[0].users).toEqual(['mic']);
    expect([gone.sent.length, slow.sent.length, mic.sent.length]).toEqual([
      1, 1, 2,
    ]);
    h.service.drop(mic as never);
    h.service.drop(slow as never);
    await h.tell(message(7));
    // Nobody is left: nothing is read any more.
    expect(h.reads).toHaveLength(1);
  });

  it('refuses malformed and endless subscriptions', async () => {
    const h = room(['mic']);
    const socket = new Socket();
    const send = (body: Record<string, unknown>) =>
      h.service.handle(socket as never, 'mic', body);
    await send({ type: 'subscribe' });
    await send({ type: 'subscribe', leagueId: { id: 'l1' } });
    await send({ type: 'read', leagueId: 'l1' });
    expect(socket.sent.map(({ code }) => code)).toEqual([
      'INVALID_SUBSCRIPTION',
      'INVALID_SUBSCRIPTION',
      'INVALID_SUBSCRIPTION',
    ]);
    for (let index = 0; index < 5; index += 1)
      await send({ type: 'subscribe', leagueId: `l${index}` });
    await send({ type: 'subscribe', leagueId: 'l9' });
    expect(socket.sent[socket.sent.length - 1]).toMatchObject({
      code: 'TOO_MANY_SUBSCRIPTIONS',
    });
    expect(h.membership).toHaveBeenCalledTimes(5);
    await send({ type: 'unsubscribe', leagueId: 'l0' });
    await send({ type: 'subscribe', leagueId: 'l9' });
    expect(socket.sent[socket.sent.length - 1]).toMatchObject({
      type: 'subscribed',
      leagueId: 'l9',
    });
  });
});
