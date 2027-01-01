// A key identifies the cached shape, not just the endpoint. Resources used by
// both query hooks have explicit infinite factories; their resource/account
// prefixes stay intact for existing mutation invalidation and session teardown.
/** The last part of a market list's key that holds only the member's favorites. */
const FAVORITES_ONLY = 'favorites-only';
export const isFavoritesOnlyKey = (key: readonly unknown[]) => key[0] === 'market' && key.at(-1) === FAVORITES_ONLY;

export const QUERY_KEYS = {
  me: ['me'] as const,
  inquiries: {
    all: ['inquiries'] as const,
    /** The signed-in author's own pages; keyed by user like the push switches. */
    mine: (userId: string) => ['inquiries', 'me', userId] as const,
    /** 문의 관리 (operator/admin) reads, keyed by the signed-in operator so
     * another session never reads them; removed when the role is lost. */
    operator: (userId: string) => ['inquiries', 'operator', userId] as const,
    operatorList: (userId: string, filter: string) => ['inquiries', 'operator', userId, 'list', filter] as const,
    operatorDetail: (userId: string, inquiryId: string) => ['inquiries', 'operator', userId, 'detail', inquiryId] as const,
  },
  notifications: {
    /** The signed-in user's push switches; keyed by user so another user's
     * session can never read them, independent of the teardown clear. */
    preferences: (userId: string) => ['notifications', 'preferences', userId] as const,
  },
  /**
   * 커뮤니티 (2026-11-07). Every read is the signed-in member's view (`mine`,
   * `likedByMe`, an operator's fields), so each key carries that user. The
   * feed and comment lists are infinite; the post, bootstrap and Home's HOT
   * and latest previews are single reads with their own factories.
   */
  community: {
    all: ['community'] as const,
    bootstrap: (userId: string) => ['community', 'bootstrap', userId] as const,
    feed: (userId: string, category: string) => ['community', 'feed', userId, category, 'infinite'] as const,
    hotPreview: (userId: string) => ['community', 'hot-preview', userId] as const,
    /** Home's fallback while the HOT list is empty: 전체's first posts. */
    latestPreview: (userId: string) => ['community', 'latest-preview', userId] as const,
    post: (userId: string, postId: string) => ['community', 'post', userId, postId] as const,
    comments: (userId: string, postId: string, sort: string) => ['community', 'comments', userId, postId, sort, 'infinite'] as const,
    /** Operator account management (계정 관리) of one member. */
    operatorUser: (userId: string, targetUserId: string) => ['community', 'operator-user', userId, targetUserId] as const,
  },
  /** 차단한 사용자: whom the member blocked, in the community and in league chats. */
  blocks: {
    all: ['blocks'] as const,
    list: (userId: string) => ['blocks', userId] as const,
  },
  /** 친구 리그: the member's leagues, whichever account is selected. */
  friendLeague: {
    all: ['friendLeague'] as const,
    list: (userId: string) => ['friendLeague', userId, 'list'] as const,
    home: (userId: string) => ['friendLeague', userId, 'home'] as const,
    accounts: (userId: string) => ['friendLeague', userId, 'accounts'] as const,
    /** My own link and code of a league, while 친구 초대 is open. */
    inviteLink: (userId: string, leagueId: string) => ['friendLeague', userId, 'inviteLink', leagueId] as const,
    /** One invitation as looked up before joining (a code, a link's token or a direct invitation's id). */
    invitation: (userId: string, invitation: string) => ['friendLeague', userId, 'invitation', invitation] as const,
    /** Everything read of one league. */
    league: (userId: string, leagueId: string) => ['friendLeague', userId, 'league', leagueId] as const,
    overview: (userId: string, leagueId: string) => ['friendLeague', userId, 'league', leagueId, 'overview'] as const,
    rounds: (userId: string, leagueId: string) => ['friendLeague', userId, 'league', leagueId, 'rounds'] as const,
    result: (userId: string, leagueId: string, roundId: string) => ['friendLeague', userId, 'league', leagueId, 'rounds', roundId] as const,
    members: (userId: string, leagueId: string) => ['friendLeague', userId, 'league', leagueId, 'members'] as const,
    /** App friends who can be invited. */
    friends: (userId: string, leagueId: string) => ['friendLeague', userId, 'league', leagueId, 'friends'] as const,
    /** The room, kept current by the socket: outside `league`, so refreshing the standings does not read it again. */
    chat: (userId: string, leagueId: string) => ['friendLeague', userId, 'chat', leagueId] as const,
    /** My messages on their way or failed (this phone only). */
    outgoing: (userId: string, leagueId: string) => ['friendLeague', userId, 'outgoing', leagueId] as const,
    media: (userId: string, leagueId: string) => ['friendLeague', userId, 'media', leagueId] as const,
  },
  /** Operator-published important notices (공지사항, alongside the app's own). */
  notices: {
    important: ['notices', 'important'] as const,
    /** The signed-in member's unconfirmed popup notices (read once per app entry). */
    popup: (userId: string) => ['notices', 'popup', userId] as const,
    /** 관리자 전용 콘솔 › 공지사항 관리: every notice with its status (admin's own cache). */
    admin: (userId: string) => ['notices', 'admin', userId] as const,
  },
  /** 앱 업데이트 안내: the store's answer for this install (Google Play on Android, the App Store manifest on iOS). */
  appRelease: (platform: string) => ['appRelease', platform] as const,
  friends: {
    all: ['friends'] as const,
    list: ['friends', 'list', 'infinite'] as const,
    requests: ['friends', 'requests', 'infinite'] as const,
    search: (nickname: string) => ['friends', 'search', nickname, 'infinite'] as const,
    /** The signed-in member's relationship with one user, by id (under `all`: every friend change refreshes it). */
    relationship: (userId: string) => ['friends', 'relationship', userId] as const,
  },

  season: {
    current: ['season', 'current'] as const,
    list: (params?: { status?: string; limit?: number; offset?: number }) =>
      [
        'season',
        'list',
        params?.status ?? 'all',
        params?.limit ?? null,
        params?.offset ?? 0,
      ] as const,
  },

  wallet: {
    all: ['wallet'] as const,
    balances: ['wallet', 'balances'] as const,
    transactionsAll: ['wallet', 'transactions'] as const,
    transactions: (params?: {
      currency?: string;
      direction?: string;
      txType?: string;
      limit?: number;
      offset?: number;
    }) =>
      [
        'wallet',
        'transactions',
        params?.currency ?? 'all',
        params?.direction ?? 'all',
        params?.txType ?? 'all',
        params?.limit ?? null,
        params?.offset ?? 0,
      ] as const,
    fxRate: (
      params:
        | string
        | {
            baseCurrency?: string;
            quoteCurrency?: string;
            refresh?: boolean;
          },
    ) => {
      if (typeof params === 'string') {
        return ['wallet', 'fx-rate', params] as const;
      }

      return [
        'wallet',
        'fx-rate',
        params.baseCurrency ?? 'USD',
        params.quoteCurrency ?? 'KRW',
        params.refresh ?? false,
      ] as const;
    },
    fxHistory: (cursor?: string | null) =>
      ['wallet', 'fx-history', cursor ?? null] as const,
  },

  /** 관리자 전용 콘솔 › 신고내역 관리, per administrator; `all` clears every one when the role is gone. */
  adminReports: {
    all: ['admin', 'reports'] as const,
    list: (userId: string) => ['admin', 'reports', userId, 'list'] as const,
    detail: (userId: string, reportId: string) => ['admin', 'reports', userId, 'detail', reportId] as const,
    /** Reports from the league chats. */
    chatList: (userId: string) => ['admin', 'reports', userId, 'chat-list'] as const,
    chatDetail: (userId: string, reportId: string) => ['admin', 'reports', userId, 'chat-detail', reportId] as const,
  },

  market: {
    /** The signed-in member's stars: no account in the key, cleared with the session. */
    favorites: () => ['market', 'favorites'] as const,
    /** All listed US stocks in one sort: the Korean-name search's source (useMarketAssetSearch). */
    koreanNameIndex: (params: { assetType: 'us_stock' | 'domestic_stock'; sortBy: 'turnover' | 'changeRate'; sortOrder: 'asc' | 'desc'; favoritesOnly?: boolean }) =>
      ['market', 'korean-name-index', params.assetType, params.sortBy, params.sortOrder,
        ...(params.favoritesOnly ? [FAVORITES_ONLY] : [])] as const,
    assetPreview: (params: {
      assetType: string;
      sortBy: 'turnover' | 'changeRate';
      sortOrder: 'asc' | 'desc';
      withPrice: boolean;
      limit: number;
      offset: number;
    }) => [...QUERY_KEYS.market.assets(params), 'preview'] as const,
    assets: (params: {
      sortBy?: 'turnover' | 'changeRate';
      sortOrder?: 'asc' | 'desc';
      assetType?: string;
      search?: string;
      market?: string;
      currencyCode?: string;
      withPrice?: boolean;
      limit?: number;
      offset?: number;
      favoritesOnly?: boolean;
    }) =>
      [
        'market',
        'assets',
        params.assetType ?? 'all',
        params.search ?? '',
        params.market ?? '',
        params.currencyCode ?? '',
        params.withPrice ?? false,
        params.limit ?? null,
        params.offset ?? 0,
        ...(params.sortBy ? [params.sortBy, params.sortOrder ?? 'desc'] : []),
        ...(params.favoritesOnly ? [FAVORITES_ONLY] : []),
      ] as const,
  },

  // Futures CONTRACT market data (not account-scoped): shared by every
  // trading account and never invalidated by account mutations.
  futuresMarket: {
    candles: (
      instrumentId: string,
      params: { range: string; interval: string; limit: number },
    ) =>
      [
        'futuresMarket',
        'candles',
        instrumentId,
        params.range,
        params.interval,
        params.limit,
      ] as const,
    /** The futures detail's 전일대비 read, per previous UTC day (a new day is a new read). */
    previousDayCandles: (instrumentId: string, previousDayStart: number) =>
      ['futuresMarket', 'previousDayCandles', instrumentId, previousDayStart] as const,
    /** The contract list as market data (guest browsing): no account in the key. */
    instruments: () => ['futuresMarket', 'instruments'] as const,
  },

  asset: {
    detail: (assetId: string) => ['asset', 'detail', assetId] as const,
    candles: (
      assetId: string,
      params: { range: string; interval: string; limit?: number },
    ) =>
      [
        'asset',
        'candles',
        assetId,
        params.range,
        params.interval,
        params.limit ?? null,
      ] as const,
    price: (assetId: string) => ['asset', 'price', assetId] as const,
  },

  position: {
    all: ['positions'] as const,
    list: (params?: {
      assetType?: string;
      assetId?: string;
      limit?: number;
      offset?: number;
    }) =>
      [
        'positions',
        'list',
        params?.assetType ?? 'all',
        params?.assetId ?? null,
        params?.limit ?? null,
        params?.offset ?? 0,
      ] as const,
  },

  portfolio: {
    all: ['portfolio'] as const,
    overview: ['portfolio', 'overview'] as const,
    positions: (params?: {
      assetType?: string;
      limit?: number;
      offset?: number;
    }) =>
      [
        'portfolio',
        'positions',
        params?.assetType ?? 'all',
        params?.limit ?? null,
        params?.offset ?? 0,
      ] as const,
    equity: (range: string) => ['portfolio', 'equity', range] as const,
  },

  order: {
    myList: (params?: Record<string, unknown>) =>
      ['order', 'my-list', params ?? {}] as const,
  },

  ranking: {
    all: ['ranking'] as const,
    /**
     * The leaderboard of ONE season. `seasonId` sits first because a screen that
     * names its season (Home, for the selected account) and a screen that means
     * "whatever season is current" (the public ranking tab) are asking different
     * questions, and two seasons sharing one cache entry would let the first
     * screen paint the other season's rank next to this season's name.
     * `null` is the current-season request and is a distinct entry, not a
     * wildcard.
     */
    list: (params: {
      scope: string;
      seasonId?: string | null;
      rankType?: string;
      rankingDate?: string | null;
      capturedAt?: string | null;
      limit?: number;
      offset?: number;
    }) =>
      [
        'ranking',
        'list',
        params.seasonId ?? null,
        params.scope,
        params.rankType ?? 'auto',
        params.rankingDate ?? null,
        params.capturedAt ?? null,
        params.limit ?? null,
        params.offset ?? 0,
      ] as const,
    // Single responses and InfiniteData must never occupy the same entry.
    // `window` names one loaded stretch of the 전체 list (where it started:
    // my row, the top or the bottom); a new one never reuses another's pages.
    infiniteList: (params: Parameters<typeof QUERY_KEYS.ranking.list>[0], window?: string) =>
      [...QUERY_KEYS.ranking.list(params), 'infinite', ...(window ? [window] : [])] as const,
    /**
     * Rows at one offset of a known set (the 순위 안내 slot). Its own entry
     * shape, never `list`: the ranking tab tells its publication and list
     * reads apart by key. The `ranking` prefix keeps it under `ranking.all`.
     */
    slice: (params: {
      seasonId?: string | null;
      rankType?: string;
      rankingDate?: string | null;
      capturedAt?: string | null;
      offset: number;
      limit: number;
    }) =>
      [
        'ranking',
        'slice',
        params.seasonId ?? null,
        params.rankType ?? 'auto',
        params.rankingDate ?? null,
        params.capturedAt ?? null,
        params.offset,
        params.limit,
      ] as const,
    userSeasonSummary: (userId: string) =>
      ['ranking', 'user-season-summary', userId] as const,
    /**
     * My final-ranking eligibility in one season (최종 랭킹 참가 기준). Under
     * `ranking.all`, so the season-UI invalidation after a fill re-reads it.
     */
    qualification: (seasonId: string) =>
      ['ranking', 'qualification', seasonId] as const,
  },

  record: {
    all: ['record'] as const,
    seasons: (params?: { limit?: number; offset?: number }) =>
      [
        'record',
        'seasons',
        params?.limit ?? null,
        params?.offset ?? 0,
      ] as const,
    infiniteSeasons: (params?: { limit?: number; offset?: number }) =>
      [...QUERY_KEYS.record.seasons(params), 'infinite'] as const,
    /** 내 뱃지: my settled seasons' final results (user-scoped, like seasons). */
    seasonBadges: (limit: number) =>
      ['record', 'season-badges', limit] as const,
    seasonDetail: (seasonId: string) =>
      ['record', 'season-detail', seasonId] as const,
    /** 시즌최종결과: my settled result for one season and whether I saw it. */
    seasonFinalResult: (seasonId: string) =>
      ['record', 'season-final-result', seasonId] as const,
    seasonEquity: (params: {
      seasonId: string;
      limit?: number;
      offset?: number;
    }) =>
      [
        'record',
        'season-equity',
        params.seasonId,
        params.limit ?? null,
        params.offset ?? 0,
      ] as const,
    seasonOrders: (
      params: {
        seasonId: string;
        limit?: number;
        offset?: number;
        side?: string;
      },
    ) =>
      [
        'record',
        'season-orders',
        params.seasonId,
        params.side ?? 'all',
        params.limit ?? null,
        params.offset ?? 0,
      ] as const,
    seasonExchanges: (
      params: {
        seasonId: string;
        limit?: number;
        offset?: number;
      },
    ) =>
      [
        'record',
        'season-exchanges',
        params.seasonId,
        params.limit ?? null,
        params.offset ?? 0,
      ] as const,
  },

  reward: {
    rewards: ['reward', 'rewards'] as const,
    badges: ['reward', 'badges'] as const,
  },

  /**
   * ACCOUNT-SCOPED financial cache keys (작업 9 §B-4).
   *
   * Every key below carries the `accountId` itself — not the mode, not "season
   * vs general". Mode is not an identity: a user can hold several season
   * accounts across seasons, and two of them keyed only by `'season'` would
   * share one cache entry. The first screen would then paint the other
   * account's positions and call them yours.
   *
   * The accountId is placed immediately after the resource name so that
   * `['tradingAccount', 'portfolio', accountId]` is a valid invalidation prefix
   * for everything about ONE account's portfolio, at every range — and, just as
   * importantly, so no prefix that includes an accountId can ever match a
   * different account's entries. A mutation on account A therefore cannot
   * invalidate account B's perfectly good cache.
   *
   * Filters are normalised through `normalizeFilterKey` so `undefined`, `''`,
   * and an omitted field all collapse to the same token. Two calls that mean
   * the same query must not produce two cache entries — that is how a screen
   * ends up refetching forever and how a mutation misses the entry it should
   * have refreshed.
   */
  tradingAccount: {
    protections: {
      all: (id: string) => ['tradingAccount', 'protections', id] as const,
      pending: (id: string) => ['tradingAccount', 'protections', id, 'pending'] as const,
      history: (id: string) => ['tradingAccount', 'protections', id, 'history'] as const,
      list: (id: string, domain: 'spot' | 'futures', assetId: string, history = false) => ['tradingAccount', 'protections', id, domain, assetId, history] as const,
    },
    /**
     * 일반모드 시즌 (2026-12-25): the general account's season, never mixed with
     * season mode's `season`/`ranking` keys. Under `tradingAccount`, so the
     * session teardown removes it with every other account read.
     */
    generalSeason: {
      all: (id: string) => ['tradingAccount', 'generalSeason', id] as const,
      current: (id: string) => ['tradingAccount', 'generalSeason', id, 'current'] as const,
      rankingAll: (id: string) => ['tradingAccount', 'generalSeason', id, 'ranking'] as const,
      ranking: (id: string, params: Parameters<typeof QUERY_KEYS.ranking.list>[0]) =>
        ['tradingAccount', 'generalSeason', id, 'ranking', ...QUERY_KEYS.ranking.list(params).slice(1)] as const,
      infiniteRanking: (id: string, params: Parameters<typeof QUERY_KEYS.ranking.list>[0], window?: string) =>
        ['tradingAccount', 'generalSeason', id, 'ranking', ...QUERY_KEYS.ranking.infiniteList(params, window).slice(1)] as const,
      userSummary: (id: string, userId: string) => ['tradingAccount', 'generalSeason', id, 'user-summary', userId] as const,
      /** My final-ranking eligibility, as `ranking.qualification`; re-read after a fill. */
      qualificationAll: (id: string) => ['tradingAccount', 'generalSeason', id, 'qualification'] as const,
      qualification: (id: string, seasonId: string) => ['tradingAccount', 'generalSeason', id, 'qualification', seasonId] as const,
      /** My finished general seasons, whichever account is selected (as `record.seasons`); keyed by the member. */
      resultsAll: ['tradingAccount', 'generalSeasonResults'] as const,
      results: (userId: string) => ['tradingAccount', 'generalSeasonResults', userId] as const,
    },
    /** Whether 새 시즌 참여 has anything to choose: one opening's answer, apart from the season's own keys so no refresh asks again. */
    seasonEntryUntouched: (id: string, seasonId: string) => ['tradingAccount', 'seasonEntryUntouched', id, seasonId] as const,
    /** 통합 대기목록의 종료 이력: every ended kind's newest page, read on request. */
    pendingHistory: (id: string) => ['tradingAccount', 'pendingHistory', id] as const,
    /** 발동·체결 알림 feed reads (the cursor lives in device storage, not here). */
    pendingOrderEvents: (id: string) => ['tradingAccount', 'pendingOrderEvents', id] as const,
    /** 거래 완료: the account's confirmed completed trades (수익 공유). */
    completedTrades: (id: string) => ['tradingAccount', 'completedTrades', id] as const,
    /** One sale's or close's own result, read after it executed (never an earlier list). */
    tradeResult: (id: string, tradeKey: string) => ['tradingAccount', 'completedTrades', id, 'result', tradeKey] as const,
    conditionalBuy: {
      all: (id: string) => ['tradingAccount', 'conditionalBuyOrders', id] as const,
      list: (id: string, filters: { history: boolean; limit: number; assetId?: string }) =>
        ['tradingAccount', 'conditionalBuyOrders', id, 'list', normalizeFilterKey(filters)] as const,
      /** Every row the owner can still cancel, all pages. */
      open: (id: string) => ['tradingAccount', 'conditionalBuyOrders', id, 'open', 'complete'] as const,
      /** Ended history, paged. */
      ended: (id: string) => ['tradingAccount', 'conditionalBuyOrders', id, 'ended'] as const,
    },
    /** SELL intents: conditions and independent stop-loss/take-profit. */
    conditionalSell: {
      all: (id: string) => ['tradingAccount', 'conditionalSellOrders', id] as const,
      /** Live rows (watching/triggered): order-form gate + fill watcher. */
      list: (id: string, filters: { history: boolean; limit: number }) =>
        ['tradingAccount', 'conditionalSellOrders', id, 'list', normalizeFilterKey(filters)] as const,
      /** Every row the owner can still cancel of one kind, all pages. */
      open: (id: string, kind: 'condition' | 'protection') =>
        ['tradingAccount', 'conditionalSellOrders', id, 'open', kind, 'complete'] as const,
      /** Ended history of one kind, paged. */
      ended: (id: string, kind: 'condition' | 'protection') =>
        ['tradingAccount', 'conditionalSellOrders', id, 'ended', kind] as const,
    },
    /** 손절가/익절가 plans on pending entries (one entry, or the account's). */
    entryTpSl: {
      all: (id: string) => ['tradingAccount', 'entryTpSl', id] as const,
      entry: (id: string, entryType: string, entryId: string) =>
        ['tradingAccount', 'entryTpSl', id, 'entry', entryType, entryId] as const,
      list: (id: string, state: 'open' | 'ended') => ['tradingAccount', 'entryTpSl', id, 'list', state] as const,
    },
    /** Read-only server create gates (limit / LOC) for one account. */
    orderCapabilities: (id: string) => ['tradingAccount', 'orderCapabilities', id] as const,
    futures: {
      all: (id: string) => ['tradingAccount', 'futures', id] as const,
      instruments: (id: string) => ['tradingAccount', 'futures', id, 'instruments'] as const,
      positions: (id: string) => ['tradingAccount', 'futures', id, 'positions'] as const,
      pending: (id: string) => ['tradingAccount', 'futures', id, 'pending'] as const,
      /** Room under the 5x cap, with one limit draft's cancel notice (`draft` null: the room only). */
      entryLimits: (id: string) => ['tradingAccount', 'futures', id, 'entry-limit'] as const,
      entryLimit: (id: string, draft: string | null) => ['tradingAccount', 'futures', id, 'entry-limit', draft] as const,
      history: (id: string, phase: 'entry' | 'exit', offset: number) => ['tradingAccount', 'futures', id, 'position-history', phase, offset] as const,
      finalSettlement: (id: string) => ['tradingAccount', 'futures', id, 'final-settlement'] as const,
      conditionalEntries: (id: string, state: 'open' | 'ended') => ['tradingAccount', 'futures', id, 'conditional-entries', state] as const,
      /** Independent 손절가/익절가 settings on open lifetimes. */
      tpSl: (id: string, state: 'open' | 'ended') => ['tradingAccount', 'futures', id, 'tp-sl', state] as const,
    },
    /** Everything account-scoped; the logout-time clear target. */
    all: ['tradingAccount'] as const,

    /**
     * The owned-account list is per USER, not per account — and the userId is
     * IN the key (작업 11 §3.1).
     *
     * A single `['tradingAccount','list']` entry is shared state between two
     * people on one device. Logout clears the cache, but the list is also the
     * first thing the app reads after a login, and any path that seeds or
     * refetches it before the previous entry is gone hands user B the accounts
     * of user A — which then selects an account B does not own and issues
     * account-scoped reads against it. Keying by user makes that impossible
     * rather than merely unlikely: B's key has never been written.
     */
    list: (userId: string) => ['tradingAccount', 'list', userId] as const,
    /**
     * Prefix for "the account list, whoever it belongs to". For invalidation
     * only — from a callsite that has no userId to hand (joining a season, for
     * instance). It must never be used as a queryKey.
     */
    listAll: ['tradingAccount', 'list'] as const,
    detail: (accountId: string) =>
      ['tradingAccount', 'detail', accountId] as const,
    /** Beginner quest progress, derived server-side from this account's ledger. */
    quests: (accountId: string) =>
      ['tradingAccount', 'quests', accountId] as const,

    futuresCollateral: (accountId: string) =>
      ['tradingAccount', 'futures', accountId, 'collateral'] as const,

    portfolioAll: (accountId: string) =>
      ['tradingAccount', 'portfolio', accountId] as const,
    portfolio: (accountId: string) =>
      ['tradingAccount', 'portfolio', accountId, 'overview'] as const,
    portfolioEquity: (accountId: string, range: string, granularity?: 'daily') =>
      ['tradingAccount', 'portfolio', accountId, 'equity', range, ...(granularity ? [granularity] : [])] as const,

    walletsAll: (accountId: string) =>
      ['tradingAccount', 'wallets', accountId] as const,
    wallets: (accountId: string) =>
      ['tradingAccount', 'wallets', accountId, 'balances'] as const,
    walletTransactions: (
      accountId: string,
      filters?: Record<string, unknown>,
    ) =>
      [
        'tradingAccount',
        'wallets',
        accountId,
        'transactions',
        normalizeFilterKey(filters),
      ] as const,

    positionsAll: (accountId: string) =>
      ['tradingAccount', 'positions', accountId] as const,
    holdings: (accountId: string) =>
      [...QUERY_KEYS.tradingAccount.positionsAll(accountId), 'holdings'] as const,
    positions: (accountId: string, filters?: Record<string, unknown>) =>
      [
        'tradingAccount',
        'positions',
        accountId,
        'list',
        normalizeFilterKey(filters),
      ] as const,
    infinitePositions: (accountId: string, filters?: Record<string, unknown>) =>
      [...QUERY_KEYS.tradingAccount.positions(accountId, filters), 'infinite'] as const,

    ordersAll: (accountId: string) =>
      ['tradingAccount', 'orders', accountId] as const,
    pendingOrders: (accountId: string) =>
      [...QUERY_KEYS.tradingAccount.ordersAll(accountId), 'pending', 'complete'] as const,
    orders: (accountId: string, filters?: Record<string, unknown>) =>
      [
        'tradingAccount',
        'orders',
        accountId,
        'list',
        normalizeFilterKey(filters),
      ] as const,
    orderDetail: (accountId: string, orderId: string) =>
      ['tradingAccount', 'orders', accountId, 'detail', orderId] as const,
    /** The failure row an order_failure push names (read-only). */
    orderFailure: (accountId: string, kind: string, id: string) =>
      ['tradingAccount', 'orderFailure', accountId, kind, id] as const,

    quote: (accountId: string, quoteId: string) =>
      ['tradingAccount', 'quotes', accountId, quoteId] as const,

    adRewardsAll: (accountId: string) =>
      ['tradingAccount', 'adRewards', accountId] as const,
    adRewardEligibility: (accountId: string) =>
      ['tradingAccount', 'adRewards', accountId, 'eligibility'] as const,
    // Under adRewardsAll: a claim or a reset refreshes both answers.
    accountResetEligibility: (accountId: string) =>
      ['tradingAccount', 'adRewards', accountId, 'accountReset'] as const,
    adRewardClaims: (accountId: string, filters?: Record<string, unknown>) =>
      [
        'tradingAccount',
        'adRewards',
        accountId,
        'claims',
        normalizeFilterKey(filters),
      ] as const,
  },
} as const;

/**
 * Stable, order-independent serialisation of a filter object.
 *
 * `undefined`, `null`, and `''` all mean "not filtered", so they must produce
 * ONE token rather than three sibling cache entries for the same query. Keys
 * are sorted because object literal order is a property of the call site, not
 * of the query it describes.
 */
export function normalizeFilterKey(
  filters?: Record<string, unknown> | null,
): string {
  if (!filters) return '';

  const entries = Object.entries(filters)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => [key, String(value)] as const)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));

  return entries.map(([key, value]) => `${key}=${value}`).join('&');
}
