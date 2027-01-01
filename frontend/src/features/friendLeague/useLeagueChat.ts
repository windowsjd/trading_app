import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { createIdempotencyKey } from '../../utils/idempotency';
import { getChatMessages, markChatRead, sendChatPhotos, sendChatText } from './api';
import {
  cardOf, stillOutgoing, withCardMessages, withDeleted, withMessages, withNewer, withOlder,
  type ChannelEvent, type ChatCard, type ChatLog, type Outgoing, type OutgoingPhoto,
} from './chat';
import type { LeagueOverviewDto } from './dto';
import { useLeagueChannel } from './useLeagueChannel';

export const CHAT_PAGE = 30;
const CATCH_UP_PAGE = 50;
/** More than this behind: the newest page is read instead of everything between. */
const CATCH_UP_PAGES = 4;
/** Without the socket the open room asks for new messages this often. */
const CHAT_POLL_MS = 15_000;
const CATCH_UP_RETRY_MS = 5_000;
/** Reading is told at once, then at most this often (a push goes out only for messages older than 5 s). */
const READ_EVERY_MS = 3_000;
/** Everyone in a league hears of a change together: each app reads it at its own moment. */
const SPREAD_MS = 8_000;
const NONE: readonly Outgoing[] = [];

/** Changes the league screen's chat card in the cache; how old the standings are stays as it was. */
function patchCard(client: QueryClient, userId: string, leagueId: string, edit: (card: ChatCard) => ChatCard) {
  const key = QUERY_KEYS.friendLeague.overview(userId, leagueId);
  const updatedAt = client.getQueryState(key)?.dataUpdatedAt;
  client.setQueryData<LeagueOverviewDto>(key, (data) => data && { ...data, chat: edit(data.chat) }, { updatedAt });
}

/** Runs `refresh` once, somewhere within the next seconds. */
function useSpread(refresh: () => void): () => void {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; });
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); timer.current = null; }, []);
  return useCallback(() => {
    timer.current ??= setTimeout(() => { timer.current = null; latest.current(); }, Math.random() * SPREAD_MS);
  }, []);
}

/** The league on screen: its chat card and standings follow the socket. */
export function useLeagueCard({ userId, leagueId, active, onChanged, onGone }: {
  userId: string | null; leagueId: string | null; active: boolean; onChanged: () => void; onGone: () => void;
}) {
  const client = useQueryClient();
  const changed = useSpread(onChanged);
  const onEvent = useCallback((event: ChannelEvent) => {
    if (!userId || !leagueId) return;
    if (event.kind === 'gone') { onGone(); return; }
    if (event.kind === 'updated') { changed(); return; }
    const key = QUERY_KEYS.friendLeague.overview(userId, leagueId);
    const card = client.getQueryData<LeagueOverviewDto>(key)?.chat;
    // Not read yet, or being read now: that answer has it.
    if (!card) return;
    if (event.kind === 'messages') {
      const next = withCardMessages(card, event);
      if (next) patchCard(client, userId, leagueId, () => next);
      else void client.invalidateQueries({ queryKey: key });
      return;
    }
    const stale = event.kind === 'sync' || (event.kind === 'subscribed' && (event.lastSeq ?? 0) > card.lastSeq)
      || (event.kind === 'deleted' && card.messages.some((message) => message.messageId === event.messageId));
    if (stale) void client.invalidateQueries({ queryKey: key });
  }, [changed, client, leagueId, onGone, userId]);
  useLeagueChannel(leagueId, active && !!userId, onEvent);
}

// ---------------------------------------------------------------- sending

/** One after the other per room, so that messages arrive in the order they were sent. */
const queues = new Map<string, Promise<void>>();

function editOutgoing(client: QueryClient, userId: string, leagueId: string, edit: (items: readonly Outgoing[]) => readonly Outgoing[]) {
  client.setQueryData<readonly Outgoing[]>(QUERY_KEYS.friendLeague.outgoing(userId, leagueId), (items) => edit(items ?? NONE));
}

/**
 * Sends for as long as the app runs, also after the screen is left. The room
 * keeps one message per clientRequestId, so an unknown outcome is safe to
 * send again.
 */
export function useChatSender(userId: string | null, leagueId: string, onError?: (error: unknown) => void) {
  const client = useQueryClient();
  const failed = useRef(onError);
  useEffect(() => { failed.current = onError; });
  const deliver = useCallback((item: Outgoing) => {
    if (!userId) return;
    const room = `${userId}|${leagueId}`;
    const isIt = (other: Outgoing) => other.clientRequestId === item.clientRequestId;
    const run = async () => {
      try {
        const message = item.photos.length
          ? await sendChatPhotos(leagueId, item)
          : await sendChatText(leagueId, { clientRequestId: item.clientRequestId, body: item.body ?? '' });
        client.setQueryData<ChatLog>(QUERY_KEYS.friendLeague.chat(userId, leagueId), (log) => log && withMessages(log, [message]));
        patchCard(client, userId, leagueId, (card) => withCardMessages(card, { after: message.seq - 1, upTo: message.seq, messages: [message] }) ?? card);
        editOutgoing(client, userId, leagueId, (items) => items.filter((other) => !isIt(other)));
      } catch (error) {
        editOutgoing(client, userId, leagueId, (items) => items.map((other) => (isIt(other) ? { ...other, state: 'failed', error } : other)));
        failed.current?.(error);
      }
    };
    const next = (queues.get(room) ?? Promise.resolve()).then(run);
    queues.set(room, next);
    void next.then(() => { if (queues.get(room) === next) queues.delete(room); });
  }, [client, leagueId, userId]);

  const send = useCallback((message: { body: string } | { photos: OutgoingPhoto[] }) => {
    if (!userId) return;
    const item: Outgoing = {
      clientRequestId: createIdempotencyKey('league_message'), body: null, photos: [], at: Date.now(), state: 'sending', error: null, ...message,
    };
    // Kept while the app runs: a failed message waits to be sent again or deleted.
    client.setQueryDefaults(QUERY_KEYS.friendLeague.outgoing(userId, leagueId), { gcTime: Infinity });
    editOutgoing(client, userId, leagueId, (items) => [...items, item]);
    deliver(item);
  }, [client, deliver, leagueId, userId]);

  const retry = useCallback((item: Outgoing) => {
    if (!userId || item.state !== 'failed') return;
    const again: Outgoing = { ...item, state: 'sending', error: null };
    editOutgoing(client, userId, leagueId, (items) => items.map((other) => (other.clientRequestId === item.clientRequestId ? again : other)));
    deliver(again);
  }, [client, deliver, leagueId, userId]);

  const discard = useCallback((item: Outgoing) => {
    if (userId) editOutgoing(client, userId, leagueId, (items) => items.filter((other) => other.clientRequestId !== item.clientRequestId));
  }, [client, leagueId, userId]);
  return { send, retry, discard };
}

export function useOutgoing(userId: string | null, leagueId: string): readonly Outgoing[] {
  const query = useQuery<readonly Outgoing[]>({
    queryKey: QUERY_KEYS.friendLeague.outgoing(userId ?? '', leagueId), queryFn: () => NONE, enabled: false, gcTime: Infinity,
  });
  return query.data ?? NONE;
}

// ---------------------------------------------------------------- the open room

/**
 * The newest page, and again everything older that is on screen: a message
 * deleted while the app was away must not stay. What the socket brought in
 * the meantime is kept.
 */
async function readRoom(client: QueryClient, userId: string, leagueId: string, removed: ReadonlySet<string>, signal: AbortSignal): Promise<ChatLog> {
  const key = QUERY_KEYS.friendLeague.chat(userId, leagueId);
  const from = client.getQueryData<ChatLog>(key)?.messages[0]?.seq ?? Infinity;
  let log: ChatLog = await getChatMessages(leagueId, { limit: CHAT_PAGE }, signal);
  for (let page = 0; page < CATCH_UP_PAGES && log.hasMore && (log.messages[0]?.seq ?? 0) > from; page += 1) {
    log = withOlder(log, await getChatMessages(leagueId, { before: log.messages[0].seq, limit: CATCH_UP_PAGE }, signal));
  }
  const newer = client.getQueryData<ChatLog>(key)?.messages.filter((message) => message.seq > log.lastSeq) ?? [];
  return [...removed].reduce(withDeleted, withMessages(log, newer));
}

/** `active`: the room is on screen and the app is in front. */
export function useLeagueChat({ userId, leagueId, active, onGone, onChanged }: {
  userId: string | null; leagueId: string; active: boolean; onGone: () => void; onChanged: () => void;
}) {
  const client = useQueryClient();
  const key = useMemo(() => QUERY_KEYS.friendLeague.chat(userId ?? '', leagueId), [leagueId, userId]);
  const removed = useRef(new Set<string>());
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => readRoom(client, userId ?? '', leagueId, removed.current, signal),
    enabled: !!userId,
    // Opened again: the newest page is read each time, over what is already there.
    staleTime: 0,
  });
  const log = query.data;
  const loaded = !!log;

  // ---- new messages: from the socket, and over HTTP whatever it did not bring
  /** The newest number the server has told of. */
  const known = useRef(0);
  const filling = useRef(false);
  const again = useRef<ReturnType<typeof setTimeout> | null>(null);
  const catchUp = useCallback(async (look = false) => {
    if (filling.current) return;
    filling.current = true;
    if (again.current) clearTimeout(again.current);
    again.current = null;
    try {
      for (let page = 0; ; page += 1) {
        const current = client.getQueryData<ChatLog>(key);
        if (!current || (current.lastSeq >= known.current && !(look && page === 0))) return;
        if (page === CATCH_UP_PAGES) {
          // Far behind: the newest page, and the rest when scrolled to.
          client.setQueryData<ChatLog>(key, await getChatMessages(leagueId, { limit: CHAT_PAGE }));
          return;
        }
        const newer = await getChatMessages(leagueId, { after: current.lastSeq, limit: CATCH_UP_PAGE });
        client.setQueryData<ChatLog>(key, (now) => now && (now.lastSeq === current.lastSeq ? withNewer(now, newer) : withMessages(now, newer.messages)));
        // The server has no more than this: there is nothing left to wait for.
        if (!newer.hasMore) { known.current = Math.min(known.current, Math.max(current.lastSeq, newer.lastSeq)); return; }
      }
    } catch {
      again.current = setTimeout(() => { again.current = null; void catchUp(); }, CATCH_UP_RETRY_MS);
    } finally {
      filling.current = false;
    }
  }, [client, key, leagueId]);
  useEffect(() => () => { if (again.current) clearTimeout(again.current); }, []);

  const changed = useSpread(onChanged);
  const onEvent = useCallback((event: ChannelEvent) => {
    switch (event.kind) {
      case 'subscribed':
      case 'messages': {
        known.current = Math.max(known.current, event.kind === 'messages' ? event.upTo : event.lastSeq ?? 0);
        if (event.kind === 'messages') client.setQueryData<ChatLog>(key, (now) => now && withMessages(now, event.messages, event));
        void catchUp();
        return;
      }
      case 'deleted':
        removed.current.add(event.messageId);
        client.setQueryData<ChatLog>(key, (now) => now && withDeleted(now, event.messageId));
        return;
      case 'sync': void client.invalidateQueries({ queryKey: key }); return;
      case 'updated': changed(); return;
      default: onGone();
    }
  }, [catchUp, changed, client, key, onGone]);
  const live = useLeagueChannel(leagueId, active && !!userId, onEvent);

  // The first page arrived after the socket told of newer ones.
  useEffect(() => { if (loaded) void catchUp(); }, [catchUp, loaded]);
  // A new line about who is here or about a round: the league itself is read again too,
  // also when the socket's `updated` was missed behind another screen or without a socket.
  const toldUpTo = useRef<number | null>(null);
  useEffect(() => {
    if (!log) return;
    const from = toldUpTo.current;
    if (from !== null && log.messages.some((message) => message.kind === 'system' && message.seq > from)) changed();
    toldUpTo.current = Math.max(from ?? 0, log.lastSeq);
  }, [changed, log]);
  useEffect(() => {
    if (!active || live || !loaded) return undefined;
    const timer = setInterval(() => { void catchUp(true); }, CHAT_POLL_MS);
    return () => clearInterval(timer);
  }, [active, catchUp, live, loaded]);
  // Back in front: what was missed or deleted meanwhile is read again.
  const { refetch } = query;
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) void refetch();
    wasActive.current = active;
  }, [active, refetch]);

  // ---- what was on screen is read, here and on the card behind this room
  const reading = useRef<{ want: number; told: number; at: number; timer: ReturnType<typeof setTimeout> | null }>({ want: 0, told: 0, at: 0, timer: null });
  const tellRead = useCallback(() => {
    const state = reading.current;
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
    if (state.want <= state.told) return;
    state.told = state.want;
    state.at = Date.now();
    markChatRead(leagueId, state.want).then(
      (lastReadSeq) => client.setQueryData<ChatLog>(key, (now) => now && { ...now, lastReadSeq: Math.max(now.lastReadSeq, lastReadSeq) }),
      () => { state.told = 0; },
    );
  }, [client, key, leagueId]);
  useEffect(() => {
    if (!active || !userId || !log) return;
    patchCard(client, userId, leagueId, (card) => cardOf(card, log));
    const state = reading.current;
    state.told = Math.max(state.told, log.lastReadSeq);
    state.want = Math.max(state.want, log.lastSeq);
    if (state.want <= state.told || state.timer) return;
    const wait = Math.min(READ_EVERY_MS, state.at + READ_EVERY_MS - Date.now());
    if (wait > 0) state.timer = setTimeout(tellRead, wait);
    else tellRead();
  }, [active, client, leagueId, log, tellRead, userId]);
  useEffect(() => { if (!active) tellRead(); }, [active, tellRead]);
  useEffect(() => tellRead, [tellRead]);

  // ---- older messages, one page at a time
  const [older, setOlder] = useState<'idle' | 'loading' | 'failed'>('idle');
  const loadingOlder = useRef(false);
  const loadOlder = useCallback(async () => {
    const current = client.getQueryData<ChatLog>(key);
    if (loadingOlder.current || !current?.hasMore || !current.messages.length) return;
    loadingOlder.current = true;
    setOlder('loading');
    try {
      const page = await getChatMessages(leagueId, { before: current.messages[0].seq, limit: CHAT_PAGE });
      client.setQueryData<ChatLog>(key, (now) => now && withOlder(now, page));
      setOlder('idle');
    } catch {
      setOlder('failed');
    } finally {
      loadingOlder.current = false;
    }
  }, [client, key, leagueId]);
  // Left: the next visit starts from the newest page.
  useEffect(() => () => {
    client.setQueryData<ChatLog>(key, (now) => (now && now.messages.length > CHAT_PAGE
      ? { ...now, messages: now.messages.slice(-CHAT_PAGE), hasMore: true } : now));
  }, [client, key]);

  const outgoing = useOutgoing(userId, leagueId);
  const waiting = useMemo(() => stillOutgoing(outgoing, log), [log, outgoing]);
  useEffect(() => {
    if (userId && waiting !== outgoing) editOutgoing(client, userId, leagueId, () => waiting);
  }, [client, leagueId, outgoing, userId, waiting]);

  return { log, query, outgoing: waiting, older, loadOlder };
}
