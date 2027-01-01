import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { WebSocket } from 'ws';
import { isEntityId } from '../community/community-text';
import { PrismaService } from '../prisma/prisma.service';
import {
  FRIEND_LEAGUE_CHANNEL,
  type FriendLeagueChannelHandler,
} from '../realtime/friend-league-channel';
import { LeagueChatReadService } from './chat-read.service';
import { LeagueEventsService } from './league-events.service';
import { LEAGUE_MAX_PER_MEMBER } from './league.limits';

/** The rooms a member can be in, and a little more while one is swapped. */
const MAX_LEAGUES_PER_SOCKET = LEAGUE_MAX_PER_MEMBER + 2;
/** More new messages than this are read over HTTP, in pages. */
const MAX_MESSAGES_PER_PUSH = 20;
/** A socket this far behind is skipped: its app reads what it missed. */
const MAX_BUFFERED_BYTES = 1_048_576;

type Subscription = { userId: string; ready: boolean };
type Room = {
  sockets: Map<WebSocket, Subscription>;
  /** The newest message number heard of, and the newest one sent out. */
  heard: number;
  sent: number;
  sending: boolean;
};

/**
 * The `friend_league` channel of the app's one WebSocket
 * (docs/friend-league-contract.md §8.4). Membership is read when a room is
 * opened and again before every batch of messages, and a removal closes the
 * room on every server at once. A batch is read once for the whole room and
 * shaped per reader, so fifty open screens cost the same few queries as one.
 * Nothing here is needed to read the chat: the app compares message numbers
 * and reads over HTTP whatever did not arrive. The price channels share
 * nothing with it but the socket.
 */
@Injectable()
export class LeagueChannelService
  implements FriendLeagueChannelHandler, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(LeagueChannelService.name);
  private readonly rooms = new Map<string, Room>();
  private stop: (() => void) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly chat: LeagueChatReadService,
    private readonly events: LeagueEventsService,
  ) {}

  onModuleInit(): void {
    this.stop = this.events.subscribe((event) => {
      if (event.type === 'reconnected') {
        // Anything may have been missed while Redis was away.
        for (const [leagueId, room] of this.rooms) {
          room.sent = room.heard;
          this.broadcast(leagueId, { type: 'friend_league_sync', leagueId });
        }
        return;
      }
      const { leagueId } = event;
      const room = this.rooms.get(leagueId);
      if (!room) return;
      if (event.type === 'message') {
        room.heard = Math.max(room.heard, event.seq);
        void this.deliver(leagueId, room);
      } else if (event.type === 'member_removed') {
        for (const [client, { userId }] of room.sockets)
          if (userId === event.userId) this.expel(client, leagueId);
      } else if (event.type === 'message_deleted')
        this.broadcast(leagueId, {
          type: 'friend_league_message_deleted',
          leagueId,
          messageId: event.messageId,
        });
      else
        this.broadcast(leagueId, {
          type:
            event.type === 'resync'
              ? 'friend_league_sync'
              : 'friend_league_updated',
          leagueId,
        });
    });
  }

  onModuleDestroy(): void {
    this.stop?.();
    this.rooms.clear();
  }

  /** One `subscribe` or `unsubscribe` of the authenticated `userId`. */
  async handle(
    client: WebSocket,
    userId: string,
    message: { type?: unknown; leagueId?: unknown },
  ): Promise<void> {
    const { type, leagueId } = message;
    if (
      !isEntityId(leagueId) ||
      (type !== 'subscribe' && type !== 'unsubscribe')
    )
      return this.refuse(client, null, 'INVALID_SUBSCRIPTION');
    if (type === 'unsubscribe') {
      this.remove(client, leagueId);
      this.send(client, {
        type: 'unsubscribed',
        channel: FRIEND_LEAGUE_CHANNEL,
        leagueId,
      });
      return;
    }
    const others = [...this.rooms].filter(
      ([id, room]) => id !== leagueId && room.sockets.has(client),
    ).length;
    if (others >= MAX_LEAGUES_PER_SOCKET)
      return this.refuse(client, leagueId, 'TOO_MANY_SUBSCRIPTIONS');

    const room = this.rooms.get(leagueId) ?? {
      sockets: new Map<WebSocket, Subscription>(),
      heard: 0,
      sent: 0,
      sending: false,
    };
    this.rooms.set(leagueId, room);
    // In the room before the read: a message or a removal from here on is
    // either in what is read or heard as an event.
    const subscription: Subscription = { userId, ready: false };
    room.sockets.set(client, subscription);
    let member: { league: { chat: { lastSeq: number } | null } } | null;
    try {
      member = await this.prisma.friendLeagueMember.findFirst({
        where: {
          leagueId,
          userId,
          status: 'active',
          user: { status: 'active' },
        },
        select: { league: { select: { chat: { select: { lastSeq: true } } } } },
      });
    } catch (error) {
      this.remove(client, leagueId, subscription);
      throw error;
    }
    if (room.sockets.get(client) !== subscription) return;
    if (!member) {
      this.remove(client, leagueId, subscription);
      return this.refuse(client, leagueId, 'FRIEND_LEAGUE_NOT_FOUND');
    }
    const lastSeq = Math.max(member.league.chat?.lastSeq ?? 0, room.heard);
    const first = ![...room.sockets.values()].some((other) => other.ready);
    room.heard = lastSeq;
    if (first) room.sent = lastSeq;
    subscription.ready = true;
    // The app reads over HTTP whatever it does not have up to `lastSeq`.
    this.send(client, {
      type: 'subscribed',
      channel: FRIEND_LEAGUE_CHANNEL,
      leagueId,
      lastSeq,
    });
    void this.deliver(leagueId, room);
  }

  /** The socket closed. */
  drop(client: WebSocket): void {
    for (const leagueId of [...this.rooms.keys()])
      this.remove(client, leagueId);
  }

  private async deliver(leagueId: string, room: Room): Promise<void> {
    if (room.sending) return;
    room.sending = true;
    try {
      while (room.sent < room.heard) {
        const range = {
          after: room.sent,
          upTo: room.heard,
          limit: MAX_MESSAGES_PER_PUSH,
        };
        const open = this.openSockets(leagueId, room);
        const read =
          open.length === 0
            ? null
            : await this.chat
                .forReaders(
                  leagueId,
                  [...new Set(open.map(([, { userId }]) => userId))],
                  range,
                )
                .catch(() => {
                  this.logger.warn(
                    JSON.stringify({ event: 'friend_league_push_failed' }),
                  );
                  return null;
                });
        room.sent = Math.max(room.sent, range.upTo);
        for (const [client, subscription] of open) {
          if (room.sockets.get(client) !== subscription) continue;
          const messages = read?.readers.get(subscription.userId);
          if (read && !messages) this.expel(client, leagueId);
          else if (!messages || read?.truncated)
            this.send(client, { type: 'friend_league_sync', leagueId });
          else
            // `after`..`upTo`: the numbers this covers. An app that has not
            // read up to `after` missed something and reads over HTTP.
            this.send(client, {
              type: 'friend_league_messages',
              leagueId,
              after: range.after,
              upTo: range.upTo,
              messages,
            });
        }
      }
    } finally {
      room.sending = false;
    }
  }

  private openSockets(
    leagueId: string,
    room: Room,
  ): Array<[WebSocket, Subscription]> {
    for (const client of [...room.sockets.keys()])
      if (client.readyState !== WebSocket.OPEN) this.remove(client, leagueId);
    return [...room.sockets].filter(([, subscription]) => subscription.ready);
  }

  private broadcast(leagueId: string, payload: unknown): void {
    const room = this.rooms.get(leagueId);
    if (!room) return;
    for (const [client] of this.openSockets(leagueId, room))
      this.send(client, payload);
  }

  /** Not a member any more: nothing about the league follows. */
  private expel(client: WebSocket, leagueId: string): void {
    this.remove(client, leagueId);
    this.send(client, {
      type: 'unsubscribed',
      channel: FRIEND_LEAGUE_CHANNEL,
      leagueId,
      reason: 'not_member',
    });
  }

  private remove(
    client: WebSocket,
    leagueId: string,
    only?: Subscription,
  ): void {
    const room = this.rooms.get(leagueId);
    if (!room || (only && room.sockets.get(client) !== only)) return;
    room.sockets.delete(client);
    if (room.sockets.size === 0) this.rooms.delete(leagueId);
  }

  private refuse(
    client: WebSocket,
    leagueId: string | null,
    code: string,
  ): void {
    this.send(client, {
      type: 'subscription_error',
      channel: FRIEND_LEAGUE_CHANNEL,
      leagueId,
      code,
    });
  }

  private send(client: WebSocket, payload: unknown): void {
    if (
      client.readyState !== WebSocket.OPEN ||
      client.bufferedAmount > MAX_BUFFERED_BYTES
    )
      return;
    try {
      client.send(JSON.stringify(payload));
    } catch {
      this.drop(client);
    }
  }
}
