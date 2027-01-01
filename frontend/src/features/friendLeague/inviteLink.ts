/**
 * 친구 리그 초대 링크 (backend docs/friend-league-contract.md §9), pure. A link
 * reaches the app as its own address or, where the phone trusts the server's
 * domain (app.json, AndroidManifest.xml), as the https one it was sent as. The
 * token is all the app takes from it: who sent it, to which league and whether
 * it still runs is the server's to say.
 */
const LINK = /^(?:leagueoftrading:\/\/league-invite|https:\/\/[^/?#\s]+\/l)\/([A-Za-z0-9_-]{43})\/?(?:[?#].*)?$/i;

export function inviteTokenOf(url: string | null | undefined): string | null {
  return LINK.exec(url?.trim() ?? '')?.[1] ?? null;
}

/** An invitation opened before 05 could be shown (signed out, no mode chosen, a guide under way). */
export type PendingInvite = { token: string; at: number };
/** As long as a link can last on the server. */
const PENDING_MS = 24 * 60 * 60 * 1_000;

/** What was kept on this device, unless it is unreadable or its link has ended by now. */
export function parsePendingInvite(value: string | null, now: number): PendingInvite | null {
  if (!value) return null;
  try {
    const { token, at } = JSON.parse(value) as Partial<PendingInvite>;
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token) || typeof at !== 'number') return null;
    return Math.abs(now - at) < PENDING_MS ? { token, at } : null;
  } catch {
    return null;
  }
}
