import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import IORedis from 'ioredis';
import { readRedisConfig } from '../redis/redis.config';
import { RedisService } from '../redis/redis.service';

export const FRIEND_LEAGUE_PUBSUB_CHANNEL = 'friend-league:events';

/**
 * What a league tells the servers that have its members' open sockets. Ids and
 * a message number only: content is read from the database for each reader, so
 * membership and blocks always apply. Nothing depends on delivery — an app
 * that missed an event reads everything after the last number it has.
 */
export type LeagueEvent =
  /** Messages up to `seq` exist. */
  | { type: 'message'; leagueId: string; seq: number }
  /** One message was deleted. */
  | { type: 'message_deleted'; leagueId: string; messageId: string }
  /** Standings, members or the round changed. */
  | { type: 'updated'; leagueId: string }
  /** Many messages went at once: open rooms read again. */
  | { type: 'resync'; leagueId: string }
  /** `userId` is no longer a member: every server drops their subscription. */
  | { type: 'member_removed'; leagueId: string; userId: string };

type Listener = (event: LeagueEvent | { type: 'reconnected' }) => void;

const RECONNECT_MIN_MS = 500;
const RECONNECT_MAX_MS = 30_000;

/**
 * League events across server instances, over the same Redis pub/sub pattern
 * as live prices but on a channel (and subscriber connection) of their own, so
 * chat traffic never queues in front of a price. Publishing never throws and
 * is never awaited by a write that already committed.
 */
@Injectable()
export class LeagueEventsService implements OnModuleInit, OnModuleDestroy {
  private client: IORedis | null = null;
  private readonly listeners = new Set<Listener>();

  constructor(private readonly redis: RedisService) {}

  onModuleInit(): void {
    const config = readRedisConfig();
    if (!config.url) return;
    const client = new IORedis(config.url, {
      lazyConnect: true,
      connectTimeout: config.connectTimeoutMs,
      commandTimeout: config.commandTimeoutMs,
      enableOfflineQueue: false,
      maxRetriesPerRequest: null,
      retryStrategy: (attempt) =>
        Math.min(
          RECONNECT_MAX_MS,
          RECONNECT_MIN_MS * 2 ** Math.min(attempt, 8),
        ),
    });
    this.client = client;
    client.on('ready', () => {
      void client
        .subscribe(FRIEND_LEAGUE_PUBSUB_CHANNEL)
        // Events may have been missed while disconnected: rooms read again.
        .then(() => this.dispatch({ type: 'reconnected' }))
        .catch(() => {});
    });
    client.on('message', (channel, message) => {
      if (channel !== FRIEND_LEAGUE_PUBSUB_CHANNEL) return;
      const event = parseLeagueEvent(message);
      if (event) this.dispatch(event);
    });
    client.on('error', () => {});
    void client.connect().catch(() => {});
  }

  async onModuleDestroy(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.listeners.clear();
    if (!client) return;
    try {
      await client.unsubscribe(FRIEND_LEAGUE_PUBSUB_CHANNEL);
      await client.quit();
    } catch {
      client.disconnect();
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Call after the commit. Without Redis the event still reaches this
   * instance's own sockets. */
  publish(...events: LeagueEvent[]): void {
    for (const event of events) {
      if (this.client?.status !== 'ready') {
        this.dispatch(event);
        continue;
      }
      void this.redis
        .publish(FRIEND_LEAGUE_PUBSUB_CHANNEL, JSON.stringify(event))
        .catch(() => this.dispatch(event));
    }
  }

  private dispatch(event: LeagueEvent | { type: 'reconnected' }): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // One listener never keeps the others from the event.
      }
    }
  }
}

export function parseLeagueEvent(message: string): LeagueEvent | null {
  let value: Record<string, unknown> | null;
  try {
    value = JSON.parse(message) as Record<string, unknown> | null;
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const { type, leagueId } = value;
  if (typeof leagueId !== 'string' || !leagueId) return null;
  if (type === 'updated' || type === 'resync') return { type, leagueId };
  if (type === 'message' && Number.isSafeInteger(value.seq))
    return { type, leagueId, seq: value.seq as number };
  if (type === 'message_deleted' && typeof value.messageId === 'string')
    return { type, leagueId, messageId: value.messageId };
  if (type === 'member_removed' && typeof value.userId === 'string')
    return { type, leagueId, userId: value.userId };
  return null;
}
