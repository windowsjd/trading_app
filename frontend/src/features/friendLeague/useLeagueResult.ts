import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Keyboard } from 'react-native';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { getLeagueResult, markLeagueResultSeen } from './api';
import type { LeagueResultDto, LeagueUnseenResult } from './dto';
import { useRefreshLeagues } from './useFriendLeague';

/** A finished round never changes, but for the name of a member who deleted their account. */
const RESULT_STALE_MS = 5 * 60_000;

/**
 * Results that opened by themselves since the app started. The server
 * remembers what was shown (`resultSeen`); this keeps one whose answer it did
 * not get from opening again and again.
 */
const opened = new Set<string>();

export function useLeagueResult(userId: string | null, round: { leagueId: string; roundId: string } | null) {
  return useQuery({
    queryKey: QUERY_KEYS.friendLeague.result(userId ?? '', round?.leagueId ?? '', round?.roundId ?? ''),
    queryFn: ({ signal }) => getLeagueResult(round.leagueId, round.roundId, signal),
    enabled: !!userId && !!round,
    staleTime: RESULT_STALE_MS,
  });
}

/** The result on screen counts as shown: once per round, and older ones of its league with it. */
export function useMarkResultSeen(userId: string | null, data: LeagueResultDto | undefined) {
  const client = useQueryClient();
  const refresh = useRefreshLeagues(userId);
  const sent = useRef(false);
  useEffect(() => {
    if (!userId || !data) return;
    const { league: { leagueId }, round: { roundId } } = data;
    opened.add(`${userId}:${roundId}`);
    if (data.resultSeen || sent.current) return;
    sent.current = true;
    void markLeagueResultSeen(leagueId, roundId).then(() => {
      client.setQueryData<LeagueResultDto>(QUERY_KEYS.friendLeague.result(userId, leagueId, roundId), (known) => known && { ...known, resultSeen: true });
      refresh();
    }, () => { sent.current = false; });
  }, [client, data, refresh, userId]);
}

/**
 * An unopened result opens by itself while 친구 리그 is on screen, one league
 * after another, once there is something to show: one that cannot be read, or
 * that arrives while a message is being written, stays for the next visit.
 */
export function useUnseenResult({ userId, results, active, onOpen }: {
  userId: string | null; results: readonly LeagueUnseenResult[]; active: boolean; onOpen: (result: LeagueUnseenResult) => void;
}) {
  const next = active && userId ? results.find((result) => !opened.has(`${userId}:${result.roundId}`)) ?? null : null;
  const ready = !!useLeagueResult(userId, next).data;
  const open = useRef(onOpen);
  useEffect(() => { open.current = onOpen; });
  const roundId = ready ? next?.roundId : undefined;
  useEffect(() => {
    if (!roundId || Keyboard.isVisible?.()) return;
    opened.add(`${userId}:${roundId}`);
    open.current(results.find((result) => result.roundId === roundId));
    // Once per round; the list itself is read again and again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roundId, userId]);
}
