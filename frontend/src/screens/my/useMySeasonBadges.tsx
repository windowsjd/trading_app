import { useEffect, useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { getMySeasonRecords } from '../../features/record/api';
import { toSeasonBadges } from '../../features/record/seasonBadges';

/** The records contract's largest page: one page holds any realistic season history. */
export const SEASON_BADGES_PAGE_LIMIT = 100;

/**
 * Shared settled-season badge archive read used by both `MyBadgesScreen` and
 * the MY tab quick card (`MyScreen` / `OverallScreen`). Reads every page of
 * `seasonStatus: 'settled'` under a single React Query cache entry so badge
 * counts and badge detail cards always agree and never drop older seasons.
 */
export function useMySeasonBadges() {
  const query = useInfiniteQuery({
    queryKey: QUERY_KEYS.record.seasonBadges(SEASON_BADGES_PAGE_LIMIT),
    queryFn: ({ pageParam }) =>
      getMySeasonRecords({
        seasonStatus: 'settled',
        limit: SEASON_BADGES_PAGE_LIMIT,
        offset: pageParam,
      }),
    getNextPageParam: (lastPage) => lastPage.pagination.nextOffset ?? undefined,
    initialPageParam: 0,
  });

  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = query;

  // Every page is read: a card or count hidden on a later page would look like a lost season.
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);

  const badges = useMemo(
    () =>
      toSeasonBadges(
        query.data?.pages.flatMap((page) => page?.items ?? []) ?? [],
      ),
    [query.data],
  );

  // Publish the total count only once every settled page has loaded without error,
  // so a multi-page fetch never flashes an undercounted partial total.
  const isComplete = Boolean(query.data) && !hasNextPage && !isError;
  const badgeCount = isComplete ? badges.length : null;

  return { query, badges, badgeCount, isComplete };
}
