// 일반모드 시즌 at the hook boundary. By default the server answered and no
// season is approved: every screen must then be exactly as before the feature.
const INACTIVE = { state: 'inactive', season: null, next: null, me: null, reset: null, adFundingClosed: false };

/** `useGeneralSeason` for a screen test; a season makes 리그 open like the real rule. */
function generalSeasonModule(current = INACTIVE, { accountId = 'general-account', query = {} } = {}) {
  const league = current?.state === 'active' || current?.state === 'settling';
  return {
    __esModule: true,
    default: 'GeneralSeasonSync',
    useGeneralSeason: () => ({
      accountId, current, league,
      query: { data: current ?? undefined, isLoading: false, isFetching: false, isError: false, error: null, refetch: async () => ({}), ...query },
    }),
  };
}
module.exports = { INACTIVE, generalSeasonModule };
