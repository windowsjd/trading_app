/**
 * The league's few colors the appearance palettes have no role for (graph
 * greys, the chat card's wash, a chat bubble), per appearance. Everything else uses the
 * semantic tokens, the brand accent and the member's rise/fall colors.
 */
export const LEAGUE_COLORS = {
  light: { line: '#aab4be', ahead: '#c9d0d8', grid: '#e5e8eb', zero: '#b9c2cb', wash: '#e4ecfc', band: '#f2f4f6', outline: '#dce1e6', bubble: '#f0f2f5' },
  dark: { line: '#6d7884', ahead: '#4d525a', grid: '#33353b', zero: '#59606a', wash: '#1d2a44', band: '#101216', outline: '#44474f', bubble: '#292a2f' },
} as const;
