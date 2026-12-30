// 일반모드 시즌 at the hook boundary. By default the server answered and no
// season is approved: every screen must then be exactly as before the feature.
const INACTIVE = { state: 'inactive', season: null, next: null, me: null, entry: null, reset: null, previous: null, latestSettled: null, adFundingClosed: false };

/** `useGeneralSeason` for a screen test; a season makes 리그 open like the real rule. */
function generalSeasonModule(current = INACTIVE, { accountId = 'general-account', query = {}, results = { results: [], settling: [] } } = {}) {
  const league = current?.state === 'active' || current?.state === 'settling';
  return {
    __esModule: true,
    default: 'GeneralSeasonSync',
    GENERAL_SEASON_STALE_MS: 30_000,
    syncCurrentFromGeneralRanking: () => undefined,
    useGeneralSeason: () => ({
      accountId, current, league,
      query: { data: current ?? undefined, isLoading: false, isFetching: false, isError: false, error: null, refetch: async () => ({}), ...query },
    }),
    useSeasonEntryRequired: () => current?.state === 'active' && current.me?.state === 'entry_required',
    useGeneralSeasonResults: () => ({ data: results, isError: false, isFetching: false, error: null, refetch: async () => ({}) }),
  };
}
module.exports = { INACTIVE, generalSeasonModule };
