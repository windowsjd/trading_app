import type { WebSocket } from 'ws';

/** The name of the members-only channel on the shared socket. */
export const FRIEND_LEAGUE_CHANNEL = 'friend_league';

/** Who serves it. The price gateway knows only this interface: it hands over
 * the messages of authenticated sockets and says when one is gone. */
export const FRIEND_LEAGUE_CHANNEL_HANDLER = Symbol(
  'FRIEND_LEAGUE_CHANNEL_HANDLER',
);
export interface FriendLeagueChannelHandler {
  handle(
    client: WebSocket,
    userId: string,
    message: { type?: unknown; leagueId?: unknown },
  ): Promise<void>;
  drop(client: WebSocket): void;
}
