import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { isFavoritesOnlyKey, QUERY_KEYS } from '../../constants/queryKeys';
import { getSessionGeneration, isCurrentSession } from '../../services/api/sessionOwnership';
import { Alert } from '../../theme/native';
import { isGuestBrowsing } from '../auth/guestBrowsing.ts';
import { getMarketFavorites, setMarketFavorite, type FavoriteKind, type MarketFavoritesDto } from './favoritesApi';

const LIST = { asset: 'assetIds', futures: 'futuresInstrumentIds' } as const;

function withFavorite(favorites: MarketFavoritesDto, kind: FavoriteKind, id: string, on: boolean): MarketFavoritesDto {
  const others = favorites[LIST[kind]].filter((entry) => entry !== id);
  return { ...favorites, [LIST[kind]]: on ? [...others, id] : others };
}

/**
 * The member's favorites and their stars. The server holds them per member
 * (never per trading account), so they follow the member to another account,
 * a restart and another device; the cache goes with the session.
 *
 * A tap shows at once and the server confirms it. One request per product is
 * in flight: more taps meanwhile only change what is wanted, and when the
 * answer is not the last tap the next request sends it, so the server always
 * ends on what the star shows. A failure puts the server's own state back.
 */
export function useMarketFavorites(focused: boolean) {
  const guest = isGuestBrowsing();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: QUERY_KEYS.market.favorites(),
    queryFn: ({ signal }) => getMarketFavorites(signal),
    // Another device may have changed them: a return to the list reads again.
    enabled: !guest && focused,
  });
  /** The last tap per product until the server has it. */
  const wanted = useRef(new Map<string, { kind: FavoriteKind; id: string; on: boolean }>());
  const sending = useRef(new Set<string>());
  const [revision, setRevision] = useState(0);
  const [signInAsked, setSignInAsked] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const shown = useMemo(() => {
    if (!query.data) return null;
    let favorites = query.data;
    wanted.current.forEach(({ kind, id, on }) => { favorites = withFavorite(favorites, kind, id, on); });
    return { asset: new Set(favorites.assetIds), futures: new Set(favorites.futuresInstrumentIds) };
    // `revision` stands for the taps kept in the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.data, revision]);
  const latest = useRef(shown);
  latest.current = shown;

  const warned = useRef(false);
  const warn = useCallback((message: string) => {
    // Several stars failing together (offline) are one message.
    if (!mounted.current || warned.current) return;
    warned.current = true;
    const done = () => { warned.current = false; };
    Alert.alert('즐겨찾기', message, [{ text: '확인', onPress: done }], { cancelable: true, onDismiss: done });
  }, []);

  /** The favorites-only lists are the server's pages: a change moves their offsets. */
  const refreshLists = useCallback((added: boolean) => {
    const predicate = ({ queryKey }: { queryKey: readonly unknown[] }) => isFavoritesOnlyKey(queryKey);
    // A list not on screen starts over instead of opening without the new favorite.
    if (added) client.removeQueries({ type: 'inactive', predicate });
    void client.invalidateQueries({ predicate });
  }, [client]);

  const send = useCallback(async (key: string) => {
    if (sending.current.has(key)) return;
    sending.current.add(key);
    const session = getSessionGeneration();
    try {
      for (let next = wanted.current.get(key); next; next = wanted.current.get(key)) {
        const sent = next;
        await setMarketFavorite(sent.kind, sent.id, sent.on);
        // A read that started before this answer may still carry the old state.
        await client.cancelQueries({ queryKey: QUERY_KEYS.market.favorites() });
        if (!isCurrentSession(session)) return;
        client.setQueryData<MarketFavoritesDto>(QUERY_KEYS.market.favorites(),
          (current) => current && withFavorite(current, sent.kind, sent.id, sent.on));
        if (wanted.current.get(key)?.on === sent.on) {
          wanted.current.delete(key);
          refreshLists(sent.on);
        }
      }
    } catch {
      if (!isCurrentSession(session)) return;
      wanted.current.delete(key);
      // No answer is not a refusal: the server is asked what it holds now.
      void client.invalidateQueries({ queryKey: QUERY_KEYS.market.favorites() });
      refreshLists(true);
      warn('즐겨찾기를 저장하지 못했습니다. 잠시 후 다시 시도해주세요.');
    } finally {
      sending.current.delete(key);
      // Taps of a session that ended are never drawn over the next member's favorites.
      if (!isCurrentSession(session)) wanted.current.clear();
      if (mounted.current) setRevision((value) => value + 1);
    }
  }, [client, refreshLists, warn]);

  const refetch = query.refetch;
  const toggle = useCallback((kind: FavoriteKind, id: string) => {
    if (guest) {
      setSignInAsked(true);
      return;
    }
    const current = latest.current;
    if (!current) {
      // Not known yet, so a tap cannot mean "add" or "remove": read them first.
      void refetch({ cancelRefetch: false }).then((result) => {
        if (result.isError) warn('즐겨찾기를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
      });
      return;
    }
    const key = `${kind}:${id}`;
    const on = !(wanted.current.get(key)?.on ?? current[kind].has(id));
    wanted.current.set(key, { kind, id, on });
    setRevision((value) => value + 1);
    void send(key);
  }, [guest, refetch, send, warn]);

  return {
    guest,
    /** null: not known (loading, failed, or a guest). */
    assetIds: shown?.asset ?? null,
    futuresIds: shown?.futures ?? null,
    isError: query.isError && !query.data,
    refetch,
    toggleAsset: useCallback((id: string) => toggle('asset', id), [toggle]),
    toggleFutures: useCallback((id: string) => toggle('futures', id), [toggle]),
    /** A guest's tap on a star or the filter: sign in to keep favorites. */
    askSignIn: useCallback(() => setSignInAsked(true), []),
    signInAsked,
    closeSignIn: useCallback(() => setSignInAsked(false), []),
  };
}

export type MarketFavorites = ReturnType<typeof useMarketFavorites>;

/** A row's star; null while not known, which is never drawn as "not a favorite". */
export const favoriteState = (favorites: MarketFavorites, ids: ReadonlySet<string> | null, id: string): boolean | null =>
  favorites.guest ? false : ids ? ids.has(id) : null;
