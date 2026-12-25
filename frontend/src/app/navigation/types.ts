import type { GuideChapter } from '../../screens/guide/guideTopics';
import type { RecordOrderAccountScope } from '../../features/record/seasonAccountLookup';
import type { OrderFailureKind } from '../../features/notifications/orderFailure';
import type {
  CompositeScreenProps,
  NavigatorScreenParams,
  ParamListBase,
} from '@react-navigation/native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type {
  NativeStackNavigationProp,
  NativeStackScreenProps,
} from '@react-navigation/native-stack';

export type AuthStackParamList = {
  Login: undefined;
  Signup: undefined;
  /** 이용약관 / 개인정보처리방침 from the signup screen's 자세히 보기 (read only). */
  LegalDocument: { document: 'terms' | 'privacy' };
  PasswordReset: { email?: string } | undefined;
  /** After a confirmed 회원탈퇴: the server receipt (no key, no user data). */
  MembershipDeletionResult: {
    status: 'cleanup_pending' | 'completed';
    deletedAt: string;
    completedAt: string | null;
  };
};

export type HomeStackParamList = {
  Home: undefined;
  Portfolio: undefined;
};

export type WalletStackParamList = {
  // 이체 and 환전 are bottom sheets (WalletFundingSheet) over Wallet or an order
  // screen, not routes; a quest guard names them WalletTransfer / WalletFx.
  Wallet: undefined;
  WalletTransactions: { currencyCode?: 'KRW' | 'USD' } | undefined;
};

export type MarketStackParamList = {
  /** `direction`: the new entry the detail's 매수하기 (long) / 매도하기 (short) asked for. */
  Futures: { accountId: string; instrumentId?: string; direction?: 'long' | 'short' };
  /** `accountId`: the member's bound account; guest browsing (no account) omits it. */
  FuturesDetail: { accountId?: string; instrumentId: string };
  Market: { assetType?: import('../../features/market/api').AssetType } | undefined;
  /** `returnTab`: opened from that tab, where back returns (marketTabEntry). */
  AssetDetail: { assetId: string; returnTab?: EntryTab };
  /**
   * `accountId` is REQUIRED, not optional (작업 10 §A-2).
   *
   * An order flow is about exactly one account, decided when the user opened
   * the screen. If the screen instead read "whichever account is selected right
   * now", a switch made while a quote was on screen would silently retarget the
   * next create — the user would press 주문 on numbers quoted for their season
   * account and move money in their general one. Carrying the id in the route
   * makes the target immutable for the life of the screen, and makes a
   * mismatch with the current selection detectable rather than invisible.
   */
  Order: { assetId: string; accountId: string; side?: 'buy' | 'sell' };
};

/**
 * A community feed's entry (2026-11-07): `category` preselects a chip (Home's
 * HOT card opens `hot`); `at` changes per entry so the same category applies
 * again after the member chose another chip.
 */
export type CommunityFeedRouteParams = {
  category?: import('../../features/community/api').CommunityFeedCategory;
  at?: number;
};

/** The post screens both community stacks register under the same names. */
export type CommunityPostRoutes = {
  /** `returnTab`: opened from that tab (Home's community card), where back returns. */
  PostDetail: { postId: string; returnTab?: EntryTab };
  PostCompose: { category?: import('../../features/community/api').CommunityCategory } | undefined;
  /** `general`: opened from the general season's ranking — that season's standing, never season mode's. */
  UserSeasonSummary: { userId: string; general?: boolean };
};

/** 리그's root: `section` switches 랭킹 | 커뮤니티 on the same screen. */
export type LeagueSection = 'ranking' | 'community';

/**
 * 커뮤니티 tab (초보·일반 모드). While a general season runs it is the
 * general account's 리그 and its root takes `section` (unset: 랭킹).
 */
export type CommunityStackParamList = CommunityPostRoutes & {
  Community: (CommunityFeedRouteParams & { section?: LeagueSection }) | undefined;
  /** 지난 시즌 결과: my settled general seasons. */
  GeneralSeasonResults: undefined;
};

/** 리그 tab (시즌 모드). */
export type RankingStackParamList = CommunityPostRoutes & {
  Ranking: (CommunityFeedRouteParams & { section?: LeagueSection }) | undefined;
};

export type GuideStackParamList = {
  Guide: undefined;
  MarketBasics: undefined;
  OrderBookLesson: undefined;
  Liquidity: undefined;
  Candles: undefined;
  OrderTypes: undefined;
  StockCharacteristics: undefined;
  EtfIndex: undefined;
  GuideChapter: { chapter: GuideChapter };
};

export type RecordStackParamList = {
  RecordSeasonList: undefined;
  RecordSeasonDetail: { seasonId: string };
  RecordProfitAnalysis: { seasonId: string };
};

export type MyStackParamList = {
  Overall: undefined;
  Record: NavigatorScreenParams<RecordStackParamList> | undefined;
  /** `tab: 'requests'` opens 받은 요청 (friend-request push); `pushAt`
   * changes per tap so a repeated tap selects it again. */
  Friends: { tab?: 'requests'; pushAt?: number } | undefined;
  /** `noticeId` opens and scrolls to that notice (links from guides, pushes). */
  Notices: { noticeId?: string; pushAt?: number } | undefined;
  Inquiry: undefined;
  /** 문의 관리 (operator/admin): one inquiry and its official answer. */
  InquiryAnswer: { inquiryId: string };
  UserSeasonSummary: { userId: string };
  My: undefined;
  /** 내 뱃지: my settled seasons' final tier, rank and return. */
  Badges: undefined;
  Reward: undefined;
  Settings: undefined;
  /** Read-only documents, pushed over Settings without changing the account. */
  LegalDocument: AuthStackParamList['LegalDocument'];
  /** 회원탈퇴 (안내 → 본인 확인 → 최종 확인). */
  MembershipDeletion: undefined;
  /** 관리자 전용 콘솔 (admin only; the server checks the role on every request). */
  AdminConsole: undefined;
  /** 관리자 전용 콘솔 › 공지사항 관리: notices with status, 게시하기 / 철회하기. */
  AdminNotices: undefined;
  /** 관리자 전용 콘솔 › 공지 작성 (미리보기, 초안 저장, 게시하기). */
  AdminNoticeEditor: undefined;
  /** 관리자 전용 콘솔 › 신고내역 관리: filed community reports, read only. */
  AdminReports: undefined;
  AdminReport: { reportId: string };
};

/** 투자모드: guest browsing's introduction of the three investment modes. */
export type ModesStackParamList = {
  Modes: undefined;
  /** Available while browsing without signing in. */
  LegalDocument: AuthStackParamList['LegalDocument'];
};

export type MainTabParamList = {
  /** Beginner mode: kept as a route (the quest guide is bound to it) but hidden from the tab bar; Home's 퀘스트 opens it. */
  QuestTab: NavigatorScreenParams<GuideStackParamList>;
  HomeTab: NavigatorScreenParams<HomeStackParamList> | undefined;
  MarketTab: NavigatorScreenParams<MarketStackParamList> | undefined;
  /** Guests see it in the tab bar; general mode hides it there and opens it from Home's 가이드. */
  GuideTab: NavigatorScreenParams<GuideStackParamList> | undefined;
  /** Season mode's 리그 (랭킹 | 커뮤니티). */
  RankingTab: NavigatorScreenParams<RankingStackParamList> | undefined;
  /** 커뮤니티 (beginner and general modes); 리그 while a general season runs. */
  CommunityTab: NavigatorScreenParams<CommunityStackParamList> | undefined;
  WalletTab: NavigatorScreenParams<WalletStackParamList> | undefined;
  MyTab: NavigatorScreenParams<MyStackParamList> | undefined;
  /** Guest browsing only: it takes MY's place (no account to show there). */
  ModesTab: NavigatorScreenParams<ModesStackParamList> | undefined;
};

/** A 거래 내역 › 선물 view a push or notice asks for (see TradeHistory). */
export type FuturesHistoryView = 'executions' | 'exits' | 'liquidations';

/** A tab a Market-tab screen can be opened from. */
export type EntryTab = Exclude<keyof MainTabParamList, 'MarketTab'>;

export type RootStackParamList = {
  /** `market`/`futuresView` preselect the 현물|선물 and 포지션 진입|포지션 종료
   * views (push taps); the account stays the route's own subject. `executions`
   * (an entry fill, or any fill from an older push) opens 포지션 진입; `exits`
   * (a reduce/close fill) and `liquidations` open 포지션 종료. */
  TradeHistory: RecordOrderAccountScope & {
    market?: 'spot' | 'futures';
    futuresView?: FuturesHistoryView;
    /** Changes per push tap, so a repeated tap selects its view again. */
    pushAt?: number;
  };
  /** 주문 실패·만료: the one failure row an order_failure push names. */
  OrderFailure: {
    accountId: string;
    kind: OrderFailureKind;
    failureId: string;
    /** Changes per push tap, so a repeated tap reads the row again. */
    pushAt?: number;
  };
  AssetChart: { assetId: string };
  /** Full-screen 4h chart of one futures contract (the futures screen's chart
   * button). `accountId` only reads that account's contract list for the
   * current Futures Last line; the candles are account-free market data. */
  FuturesChart: {
    accountId: string;
    instrumentId: string;
    symbol: string;
    displayPriceDecimals: number | null;
  };
  Splash: undefined;
  AuthStack: NavigatorScreenParams<AuthStackParamList> | undefined;
  /**
   * Every fresh authentication lands here to choose 일반 투자 vs 시즌 투자
   * (작업 13 §2). Also serves the "owns no account yet" state, so there is no
   * separate account-setup route.
   */
  ModeSelection: undefined;
  MainTabs: NavigatorScreenParams<MainTabParamList> | undefined;
  SeasonJoin: undefined;
  /**
   * 시즌최종결과 of one season: settlement's stored result for me (never a
   * current-price read). Showing a result records my first view of it.
   */
  SeasonFinalResult: { seasonId: string };
  /** 새 시즌 참여: the selected general account's 이어가기 / 초기화 for the running general season. */
  GeneralSeasonEntry: undefined;
  SeasonAccountHistory: { accountId: string };
};

type RootScreenProps<RouteName extends keyof RootStackParamList> =
  NativeStackScreenProps<RootStackParamList, RouteName>;

type TabScreenProps<RouteName extends keyof MainTabParamList> =
  BottomTabScreenProps<MainTabParamList, RouteName>;

type StackScreenProps<
  StackParamList extends ParamListBase,
  RouteName extends keyof StackParamList,
> = NativeStackScreenProps<StackParamList, RouteName>;

export type RootNavigationProp =
  NativeStackNavigationProp<RootStackParamList>;

export type SplashScreenProps = RootScreenProps<'Splash'>;

export type LoginScreenProps = NativeStackScreenProps<
  AuthStackParamList,
  'Login'
>;

export type PasswordResetScreenProps = NativeStackScreenProps<AuthStackParamList, 'PasswordReset'>;
export type MembershipDeletionResultScreenProps = NativeStackScreenProps<AuthStackParamList, 'MembershipDeletionResult'>;

export type SignupScreenProps = NativeStackScreenProps<
  AuthStackParamList,
  'Signup'
>;

export type LegalDocumentScreenProps =
  | NativeStackScreenProps<AuthStackParamList, 'LegalDocument'>
  | NativeStackScreenProps<MyStackParamList, 'LegalDocument'>
  | NativeStackScreenProps<ModesStackParamList, 'LegalDocument'>;

export type SeasonJoinScreenProps = RootScreenProps<'SeasonJoin'>;

export type SeasonFinalResultScreenProps = RootScreenProps<'SeasonFinalResult'>;

export type GeneralSeasonEntryScreenProps = RootScreenProps<'GeneralSeasonEntry'>;

export type ModeSelectionScreenProps = RootScreenProps<'ModeSelection'>;

export type MainTabsScreenProps = RootScreenProps<'MainTabs'>;

export type HomeScreenProps = CompositeScreenProps<
  StackScreenProps<HomeStackParamList, 'Home'>,
  CompositeScreenProps<TabScreenProps<'HomeTab'>, RootScreenProps<'MainTabs'>>
>;

export type PortfolioScreenProps = CompositeScreenProps<
  StackScreenProps<HomeStackParamList, 'Portfolio'>,
  CompositeScreenProps<TabScreenProps<'HomeTab'>, RootScreenProps<'MainTabs'>>
>;

export type WalletScreenProps = CompositeScreenProps<
  StackScreenProps<WalletStackParamList, 'Wallet'>,
  CompositeScreenProps<TabScreenProps<'WalletTab'>, RootScreenProps<'MainTabs'>>
>;

export type WalletTransactionsScreenProps = CompositeScreenProps<
  StackScreenProps<WalletStackParamList, 'WalletTransactions'>,
  CompositeScreenProps<TabScreenProps<'WalletTab'>, RootScreenProps<'MainTabs'>>
>;

export type MarketScreenProps = CompositeScreenProps<
  StackScreenProps<MarketStackParamList, 'Market'>,
  CompositeScreenProps<TabScreenProps<'MarketTab'>, RootScreenProps<'MainTabs'>>
>;

export type AssetDetailScreenProps = CompositeScreenProps<
  StackScreenProps<MarketStackParamList, 'AssetDetail'>,
  CompositeScreenProps<TabScreenProps<'MarketTab'>, RootScreenProps<'MainTabs'>>
>;

export type OrderScreenProps = CompositeScreenProps<
  StackScreenProps<MarketStackParamList, 'Order'>,
  CompositeScreenProps<TabScreenProps<'MarketTab'>, RootScreenProps<'MainTabs'>>
>;

export type GuideScreenProps = CompositeScreenProps<
  StackScreenProps<GuideStackParamList, 'Guide'>,
  CompositeScreenProps<TabScreenProps<'GuideTab'>, RootScreenProps<'MainTabs'>>
>;

export type RankingScreenProps = CompositeScreenProps<
  StackScreenProps<RankingStackParamList, 'Ranking'>,
  CompositeScreenProps<TabScreenProps<'RankingTab'>, RootScreenProps<'MainTabs'>>
>;

export type UserSeasonSummaryScreenProps = CompositeScreenProps<
  StackScreenProps<RankingStackParamList, 'UserSeasonSummary'>,
  CompositeScreenProps<TabScreenProps<'RankingTab'>, RootScreenProps<'MainTabs'>>
>;

export type RecordSeasonListScreenProps = CompositeScreenProps<
  StackScreenProps<RecordStackParamList, 'RecordSeasonList'>,
  CompositeScreenProps<
    StackScreenProps<MyStackParamList, 'Record'>,
    CompositeScreenProps<TabScreenProps<'MyTab'>, RootScreenProps<'MainTabs'>>
  >
>;

export type RecordSeasonDetailScreenProps = CompositeScreenProps<
  StackScreenProps<RecordStackParamList, 'RecordSeasonDetail'>,
  RootScreenProps<'MainTabs'>
>;

export type RecordProfitAnalysisScreenProps = CompositeScreenProps<
  StackScreenProps<RecordStackParamList, 'RecordProfitAnalysis'>,
  RootScreenProps<'MainTabs'>
>;

export type MyScreenProps = CompositeScreenProps<
  StackScreenProps<MyStackParamList, 'My'>,
  CompositeScreenProps<TabScreenProps<'MyTab'>, RootScreenProps<'MainTabs'>>
>;

export type MyBadgesScreenProps = CompositeScreenProps<
  StackScreenProps<MyStackParamList, 'Badges'>,
  CompositeScreenProps<TabScreenProps<'MyTab'>, RootScreenProps<'MainTabs'>>
>;

export type FuturesScreenProps = CompositeScreenProps<
  StackScreenProps<MarketStackParamList, 'Futures'>,
  CompositeScreenProps<TabScreenProps<'MarketTab'>, RootScreenProps<'MainTabs'>>
>;

export type FuturesDetailScreenProps = CompositeScreenProps<
  StackScreenProps<MarketStackParamList, 'FuturesDetail'>,
  CompositeScreenProps<TabScreenProps<'MarketTab'>, RootScreenProps<'MainTabs'>>
>;

export type FuturesChartScreenProps = RootScreenProps<'FuturesChart'>;
