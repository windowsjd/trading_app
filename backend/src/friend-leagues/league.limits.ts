/**
 * The numbers of friend leagues (docs/friend-league-contract.md). Changing one
 * here changes the behaviour; nothing else repeats them. No imports: the push
 * sources and the socket channel read them without the league code.
 */

export const LEAGUE_NAME_MAX = 20;
export const LEAGUE_MAX_MEMBERS = 50;
export const LEAGUE_MAX_PER_MEMBER = 3;
export const LEAGUE_ROUND_DAYS = 14;
/** Rounds in a row without a single trade after which none starts by itself. */
export const LEAGUE_IDLE_ROUND_LIMIT = 2;

/** A link and its code end this long after they were made. */
export const LEAGUE_LINK_MS = 24 * 3_600_000;
/** An invite sent straight to an app friend waits this long for an answer. */
export const LEAGUE_DIRECT_INVITE_MS = 7 * 24 * 3_600_000;
/** Wrong codes one member may enter in the window before all are refused. */
export const LEAGUE_CODE_TRIES = 10;
export const LEAGUE_CODE_WINDOW_MS = 10 * 60_000;

/** New-message pushes default to on up to this many members. */
export const LEAGUE_SMALL_SIZE = 10;

export const LEAGUE_REFRESH_MS = 5 * 60_000;
/** A fill stamped before the end may commit a moment after it. */
export const LEAGUE_BOUNDARY_GRACE_MS = 60_000;
/** How long an account that cannot be valued holds up its round's result. */
export const LEAGUE_CLOSING_RETRY_MS = 30 * 60_000;
/** Refreshes in a row a new leader must hold before the chat says so. */
export const LEAGUE_LEADER_CONFIRMATIONS = 2;
