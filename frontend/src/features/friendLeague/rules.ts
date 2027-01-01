import { textWidth } from './graphLayout.ts';
import { withParticle } from './korean.ts';
import type {
  LeagueAccountOption, LeagueAccountsDto, LeagueHeadline, LeagueInvitePreviewDto, LeagueOverviewDto, LeagueRound, LeagueStanding, LeagueStatus,
} from './dto.ts';

/**
 * What the league screens say. Every figure is the server's: the app only
 * chooses words and decimals (backend/docs/friend-league-contract.md §13).
 */
export const LEAGUE_NAME_MAX = 20;
export const LEAGUE_ROUND_DAYS = 14;
const DAY_MS = 86_400_000;
const KST_MS = 9 * 3_600_000;
const WEEKDAYS = '일월화수목금토';

export const leagueNameLength = (value: string) => [...value.trim().replace(/\s+/g, ' ')].length;
export const isLeagueName = (value: string) => leagueNameLength(value) >= 1 && leagueNameLength(value) <= LEAGUE_NAME_MAX;

// ---------------------------------------------------------------- dates (Korea)

/** YYYY-MM-DD in Korea at this instant. */
export const kstDay = (time: number) => new Date(time + KST_MS).toISOString().slice(0, 10);
export const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
/** 1월 10일 */
export const dayText = (day: string) => `${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일`;
/** 1/10 */
export const shortDay = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
export const weekdayText = (day: string) => `${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]}요일`;
export const daysLeftText = (days: number) => (days > 0 ? `${days}일 남음` : '오늘 마감');
/** The last day of a round that starts now: fourteen days, today included. */
export const firstRoundEnd = (now: number) => addDays(kstDay(now), LEAGUE_ROUND_DAYS - 1);

// ---------------------------------------------------------------- rates

/** Percent hundredths of a server figure ("4.40" → 440). */
const hundredths = (rate: string) => Math.round(Number(rate) * 100);

/** +4.4% · -0.8% · 0.0%; two places where one would hide a difference. */
export function rateText(rate: string, places: 1 | 2 = 1): string {
  const value = hundredths(rate);
  const step = places === 1 ? 10 : 1;
  // Half away from zero, on integers: 4.45 → 4.5, never 4.4 from a float.
  const rounded = Math.sign(value) * Math.floor((Math.abs(value) + step / 2) / step) * step;
  if (rounded === 0) return `${(0).toFixed(places)}%`;
  return `${rounded > 0 ? '+' : '-'}${(Math.abs(rounded) / 100).toFixed(places)}%`;
}
export const rateDirection = (rate: string | null): 'rise' | 'fall' | 'flat' => {
  const value = rate === null ? 0 : hundredths(rate);
  return value > 0 ? 'rise' : value < 0 ? 'fall' : 'flat';
};

/**
 * Every ranked member's return as the list shows it: one decimal, and two for
 * neighbours whose figures would look equal or lie closer than 0.1%p. Members
 * who share a rank really are equal, so they do not count as neighbours.
 */
export function standingRates(standings: readonly Pick<LeagueStanding, 'entryId' | 'returnRate'>[]): Map<string, string> {
  const ranked = standings.filter((row): row is { entryId: string; returnRate: string } => row.returnRate !== null);
  const close = ranked.map((row, index) => {
    const next = ranked[index + 1];
    if (!next) return false;
    const gap = Math.abs(hundredths(row.returnRate) - hundredths(next.returnRate));
    return gap > 0 && (gap < 10 || rateText(row.returnRate) === rateText(next.returnRate));
  });
  // A tie carries its neighbour's precision through: 1, 1, 3 with a 0.05 gap shows all three at two places.
  const same = (index: number) => ranked[index + 1] && ranked[index].returnRate === ranked[index + 1].returnRate;
  const precise = ranked.map((_, index) => close[index] || !!close[index - 1]);
  for (let index = ranked.length - 2; index >= 0; index -= 1) if (same(index)) precise[index] = precise[index] || precise[index + 1];
  for (let index = 1; index < ranked.length; index += 1) if (same(index - 1)) precise[index] = precise[index] || precise[index - 1];
  return new Map(ranked.map((row, index) => [row.entryId, rateText(row.returnRate, precise[index] ? 2 : 1)]));
}

const NATIVE_COUNT = ['', '한', '두', '세', '네'];
/** 한 계단 상승: against yesterday's stored rank. */
export function movementText({ rank, previousRank }: Pick<LeagueStanding, 'rank' | 'previousRank'>): string | null {
  if (rank === null || previousRank === null || rank === previousRank) return null;
  const steps = Math.abs(rank - previousRank);
  return `${NATIVE_COUNT[steps] ? `${NATIVE_COUNT[steps]} ` : steps}계단 ${rank < previousRank ? '상승' : '하락'}`;
}

/** The quiet words beside a name: 초보모드, then what the row's state is. A finished round has no yesterday to compare with. */
export function standingNotes(row: LeagueStanding, finished = false): string[] {
  return [
    row.accountMode === 'beginner' ? '초보모드' : null,
    row.left ? '나감' : row.rank === null ? (finished ? '거래 없음' : '아직 거래 없음') : finished ? null : movementText(row),
  ].filter((note): note is string => note !== null);
}

/** The whole row for a screen reader. */
export function standingSpoken(row: LeagueStanding, rate: string | undefined, finished = false): string {
  return [
    row.rank === null ? null : `${row.rank}위`, row.isMe ? `나, ${row.nickname}` : row.nickname,
    ...standingNotes(row, finished), rate ?? null,
  ].filter(Boolean).join(', ');
}

/** A nickname beside a line of the graph: about six Hangul wide (the full one is in the list). */
export function shortName(name: string): string {
  if (textWidth(name, 1) <= 6) return name;
  const chars = [...name];
  while (chars.length > 1 && textWidth(chars.join(''), 1) > 5.4) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

// ---------------------------------------------------------------- sentences

/** The big title of the league screen, one line per entry. */
export function headlineLines(headline: LeagueHeadline | null): string[] {
  if (!headline || headline.kind === 'not_traded') return ['첫 거래를 하면', '순위에 올라요'];
  if (headline.kind === 'leading') {
    const first = headline.tied ? '지금 공동 1위예요' : '지금 1위예요';
    return headline.next ? [first, `${headline.next.rank}위 ${withParticle(headline.next.nickname, '와')} ${headline.next.gap}%p 차이`] : [first];
  }
  return [`${headline.target === 'leader' ? '1위' : '바로 위'} ${headline.nickname}까지`, `${headline.gap}%p 남았어요`];
}

/** The home card's one line. */
export function homeCardTitle(headline: LeagueHeadline | null, status: LeagueStatus): string {
  if (status !== 'active') return '리그가 쉬고 있어요';
  if (!headline || headline.kind === 'not_traded') return '첫 거래를 하면 순위에 올라요';
  if (headline.kind === 'leading') {
    const rank = headline.tied ? '공동 1위' : '1위';
    return headline.next ? `${rank}, ${withParticle(headline.next.nickname, '와')} ${headline.next.gap}%p 차이` : `지금 ${rank}예요`;
  }
  return `${headline.rank}위, ${withParticle(headline.nickname, '와')} ${headline.gap}%p 차이`;
}

/** 2주 리그 · 1월 10일 일요일 마감, 5일 남음 — with my place in a large league. */
export function leagueSubtitle(data: Pick<LeagueOverviewDto, 'large' | 'standings'> & { round: LeagueRound }): string {
  const { round } = data;
  const deadline = round.daysLeft > 0
    ? `${dayText(round.endDate)}${data.large ? '' : ` ${weekdayText(round.endDate)}`} 마감, ${daysLeftText(round.daysLeft)}` : '오늘 밤 12시 마감';
  if (!data.large) return `2주 리그 · ${deadline}`;
  const mine = data.standings.find((row) => row.isMe);
  const total = data.standings.length;
  return `${mine?.rank ? `${total}명 중 ${mine.rank}위` : `${total}명 참가 중`} · ${deadline}`;
}

/** 2027년 1월 4일 ~ 1월 17일; the end's year only where it differs. */
export function roundPeriod({ startDate, endDate }: Pick<LeagueRound, 'startDate' | 'endDate'>): string {
  const year = (day: string) => `${day.slice(0, 4)}년 `;
  return `${year(startDate)}${dayText(startDate)} ~ ${startDate.slice(0, 4) === endDate.slice(0, 4) ? '' : year(endDate)}${dayText(endDate)}`;
}

/** 민수 · 민수, 지훈 · 민수 외 2명 */
export function winnersText(names: readonly string[]): string | null {
  if (!names.length) return null;
  return names.length < 3 ? names.join(', ') : `${names[0]} 외 ${names.length - 1}명`;
}

export const INVITE_CODE_LENGTH = 6;
/** What a typed or pasted code means: capitals of the code's own alphabet (no 0, O, 1, I, L), at most six. */
export const inviteCode = (typed: string) => typed.toUpperCase().replace(/[^A-HJKMNP-Z2-9]/g, '').slice(0, INVITE_CODE_LENGTH);

/** What an invitation says in a messenger (06); there the link's place is held by "(초대 링크)". */
export const inviteText = ({ nickname, leagueName, url = '(초대 링크)' }: { nickname: string; leagueName: string; url?: string }) => [
  `${nickname}님이 '${leagueName}'에 초대했어요. ${LEAGUE_ROUND_DAYS / 7}주 동안 수익률로 겨뤄봐요!`, url, '앱이 없다면 설치한 뒤 이 링크를 다시 눌러주세요.',
] as const;

/** A pair used again says how long it still runs. */
export function inviteLifeText(seconds: number): string {
  const minutes = Math.max(1, Math.floor(seconds / 60));
  if (minutes >= 24 * 60 - 5) return '링크와 코드는 24시간 동안 쓸 수 있어요.';
  return `링크와 코드는 ${minutes >= 60 ? `${Math.floor(minutes / 60)}시간` : `${minutes}분`} 뒤에 끝나요.`;
}

/** 민수님의 초대 · 5명 참가 중 · 5일 남음 */
export function inviteLine(preview: LeagueInvitePreviewDto): string {
  return [
    preview.inviterNickname ? `${preview.inviterNickname}님의 초대` : null, `${preview.league.memberCount}명 참가 중`,
    preview.league.status === 'paused' ? '쉬는 중' : preview.daysLeft === null ? '곧 시작' : daysLeftText(preview.daysLeft),
  ].filter(Boolean).join(' · ');
}

/** 5명 · 5일 남음 */
export function leagueMemberLine(league: { memberCount: number; daysLeft: number | null; status: LeagueStatus }): string {
  return `${league.memberCount}명 · ${league.status !== 'active' ? '쉬는 중' : league.daysLeft === null ? '곧 시작' : daysLeftText(league.daysLeft)}`;
}

// ---------------------------------------------------------------- accounts

export const ACCOUNT_TITLE = { general: '일반모드 계좌', beginner: '초보모드 계좌' } as const;

/** Why an account can or cannot be chosen, in one line. */
export function accountNote(option: LeagueAccountOption, seasonRunning: boolean): string {
  if (!option.tradingAccountId) return `${option.mode === 'general' ? '일반모드' : '초보모드'}를 시작하면 고를 수 있어요`;
  if (option.mode === 'beginner') return '시즌 참여 없이 바로 거래할 수 있어요';
  if (option.seasonEntryRequired) return '시즌에 참여해야 거래할 수 있어요';
  return seasonRunning ? '시즌에 참여한 계좌예요' : '지금 쓰는 일반모드 계좌예요';
}

/** The account chosen at first: the one in use, else the first the member has. */
export function initialAccount(data: LeagueAccountsDto, selectedAccountId: string | null, lockedId: string | null = null): string | null {
  const owned = data.accounts.flatMap((option) => option.tradingAccountId ?? []);
  if (lockedId) return owned.includes(lockedId) ? lockedId : null;
  return selectedAccountId && owned.includes(selectedAccountId) ? selectedAccountId : owned[0] ?? null;
}
