import type { LeagueSection } from './types';

export type LeagueSections = { sections: readonly LeagueSection[]; first: LeagueSection };

const RANKED: readonly LeagueSection[] = ['ranking', 'friendLeague', 'community'];
const BEGINNER: readonly LeagueSection[] = ['friendLeague', 'community'];

/**
 * 리그's sections for the selected account (backend/docs/friend-league-contract.md
 * §16). The tab is 리그 in every mode, season or not: a beginner account has no
 * ranking, and the ranking opens first only while there is a season to rank.
 */
export function leagueSections(mode: 'general' | 'beginner' | 'season', generalSeason: boolean): LeagueSections {
  if (mode === 'beginner') return { sections: BEGINNER, first: 'friendLeague' };
  return { sections: RANKED, first: mode === 'season' || generalSeason ? 'ranking' : 'friendLeague' };
}

/** The section a route asks for, when this account has it; else the first one. */
export function openLeagueSection(asked: LeagueSection | undefined, { sections, first }: LeagueSections): LeagueSection {
  return asked && sections.includes(asked) ? asked : first;
}
