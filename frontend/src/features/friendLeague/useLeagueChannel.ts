import { useEffect, useRef, useState } from 'react';
import { buildWsUrl } from '../../constants/env';
import { getRealtimeSocketManager } from '../../services/ws/sharedRealtimeSocket';
import { toChannelEvent, type ChannelEvent } from './chat';

/**
 * One league's events on the app's shared socket. `live` is true while the
 * server has confirmed the subscription; whatever happens while it is not is
 * read over HTTP by the screen (the socket never carries the only copy).
 */
export function useLeagueChannel(leagueId: string | null, enabled: boolean, onEvent: (event: ChannelEvent) => void): boolean {
  const [live, setLive] = useState(false);
  const listener = useRef(onEvent);
  useEffect(() => { listener.current = onEvent; });
  useEffect(() => {
    const url = buildWsUrl('/api/v1/ws');
    if (!enabled || !leagueId || !url) return undefined;
    const release = getRealtimeSocketManager(url).subscribe({ channel: 'friend_league', leagueId }, (event) => {
      if (event.kind === 'status') { if (event.status !== 'connected') setLive(false); return; }
      if (event.kind !== 'message') return;
      const read = toChannelEvent(event.payload);
      if (!read) return;
      if (read.kind === 'subscribed') setLive(true);
      if (read.kind === 'gone') setLive(false);
      listener.current(read);
    });
    return () => { release(); setLive(false); };
  }, [enabled, leagueId]);
  return live;
}
