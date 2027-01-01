import type { LeagueResultDto, LeagueRound, LeagueStanding } from './dto.ts';
import { withParticle } from './korean.ts';
import { standingRates, winnersText } from './rules.ts';

/**
 * A finished round: what its winner screen (19), my result (20) and the shared
 * card (21) say. The ranking, the returns and the winner's sentence are the
 * server's (backend/docs/friend-league-contract.md §6).
 */
export const winnersOf = (standings: readonly LeagueStanding[]) => standings.filter((row) => row.rank === 1);

/** Nobody or one member traded: there is no winner to celebrate, only the result (20). */
export const hasWinnerScreen = (rankedCount: number) => rankedCount > 1;

/** 채팅방에서 축하하기: words put into the input, never sent by themselves. Null: I won, or nobody did. */
export function cheerDraft(standings: readonly LeagueStanding[]): string | null {
  const winners = winnersOf(standings);
  if (winners.some((row) => row.isMe)) return null;
  const names = winnersText(winners.map((row) => row.nickname));
  return names && `${names} 우승 축하해!`;
}

/** 20's title. */
export function resultLines({ round, headline, standings }: Pick<LeagueResultDto, 'round' | 'headline' | 'standings'>): string[] {
  if (round.rankedCount === 0) return ['이번 리그에는', '거래한 사람이 없어요'];
  // I joined the league after this round.
  if (!headline) {
    const winners = winnersOf(standings).map((row) => row.nickname);
    return [withParticle(winnersText(winners) ?? '', '가'), winners.length > 1 ? '함께 우승했어요' : '우승했어요'];
  }
  if (headline.kind === 'not_traded') return ['이번 리그에는', '거래하지 않았어요'];
  if (headline.kind === 'leading') return ['이번 리그', headline.tied ? '공동 우승했어요' : '우승했어요'];
  const tied = standings.filter((row) => row.rank === headline.rank).length > 1;
  const mine = `나는 ${tied ? '공동 ' : ''}${headline.rank}위`, rival = withParticle(headline.nickname, '와'), gap = `${headline.gap}%p 차이였어요`;
  // In a large league the comparison is with the place above me, not the winner: it says so, on a line of its own.
  return headline.target === 'above' ? [mine, `바로 위 ${rival}`, gap] : [mine, `${rival} ${gap}`];
}

export type ResultCardRow = { entryId: string; rank: number; nickname: string; rate: string; returnRate: string; isMe: boolean };
const CARD_ROWS = 5;

/** 전체 순위 on the card: the first five, or the first four and me when I came after them. */
function cardRows(standings: readonly LeagueStanding[]): ResultCardRow[] {
  const rates = standingRates(standings);
  const ranked = standings.flatMap(({ entryId, rank, nickname, returnRate, isMe }) => (
    rank === null || returnRate === null ? [] : [{ entryId, rank, nickname, rate: rates.get(entryId) ?? '', returnRate, isMe }]));
  const mine = ranked.findIndex((row) => row.isMe);
  return mine < CARD_ROWS ? ranked.slice(0, CARD_ROWS) : [...ranked.slice(0, CARD_ROWS - 1), ranked[mine]];
}

/** 내 순위만 needs a place of my own. */
export const canShareMine = (standings: readonly LeagueStanding[]) => standings.some((row) => row.isMe && row.rank !== null);

const dot = (day: string) => `${Number(day.slice(5, 7))}.${Number(day.slice(8, 10))}`;
/** 12.28 - 1.10 */
const cardPeriod = ({ startDate, endDate }: Pick<LeagueRound, 'startDate' | 'endDate'>) => `${dot(startDate)} - ${dot(endDate)}`;

export type ResultCardScope = 'all' | 'mine';
export type ResultCard = {
  leagueName: string;
  period: string;
  /** 전체 순위; empty on a card of mine alone, which carries nobody else's name. */
  rows: ResultCardRow[];
  mine: { row: ResultCardRow; place: string } | null;
};

/** What 21 draws. Without a place of my own it is everyone's card. */
export function resultCard({ league, round, standings }: Pick<LeagueResultDto, 'league' | 'round' | 'standings'>, scope: ResultCardScope): ResultCard {
  const rows = cardRows(standings), me = scope === 'mine' ? rows.find((row) => row.isMe) : undefined;
  return {
    leagueName: league.name, period: cardPeriod(round), rows: me ? [] : rows,
    mine: me ? { row: me, place: `${standings.length}명 중 ${me.rank}위` } : null,
  };
}

/** The whole card in words. */
export const resultCardSpoken = ({ leagueName, rows, mine }: ResultCard) => (mine
  ? `${leagueName} 내 순위 공유 카드. ${mine.row.nickname}, ${mine.place}, ${mine.row.rate}`
  : `${leagueName} 최종 순위 공유 카드. ${rows.map((row) => `${row.rank}위 ${row.nickname} ${row.rate}`).join(', ')}`);
