/**
 * How the season's tiers are divided, as the first-season explanation shows
 * it: the top share of ranked members, Bronze being everyone else. Display
 * only — the server alone decides a tier. These are the values of
 * `backend/src/ranking/ranking-tier.policy.ts` (TIER_CUTOFF_RULES) and the
 * app's only copy of them: when the server's change, change these with them.
 */
export const TIER_RATIOS = [
  { tier: 'bronze', topPercent: null },
  { tier: 'silver', topPercent: 70 },
  { tier: 'gold', topPercent: 40 },
  { tier: 'platinum', topPercent: 23 },
  { tier: 'diamond', topPercent: 11 },
  { tier: 'master', topPercent: 4 },
] as const;
