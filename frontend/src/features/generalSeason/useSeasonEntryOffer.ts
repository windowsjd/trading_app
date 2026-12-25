import { useEffect, useRef, useState } from 'react';
import { useEntryOverlaySlot } from '../entryOverlay/EntryOverlaySlot';
import { AUTO_OPEN_DELAY_MS, OPEN_GIVE_UP_MS } from '../season/seasonResultRules';

/**
 * Opens 새 시즌 참여 by itself, for Home (2026-12-25). `seasonId` is the season
 * the member still has to choose for. It opens once per season each time
 * general mode is entered — Home mounts again on every account or mode change
 * and every start of the app — and never decides anything: only the server's
 * answer ends the offer. It waits for Home to be in front with nothing open on
 * it, and for the one entry-overlay slot, which it keeps while its screen is
 * open so that no notice opens behind it.
 */
export function useSeasonEntryOffer({ accountId, seasonId, focused, busy, open }: {
  accountId: string | null;
  seasonId: string | null;
  focused: boolean;
  busy: boolean;
  open: () => void;
}) {
  const key = accountId && seasonId ? `${accountId}:${seasonId}` : null;
  const [offered, setOffered] = useState<string | null>(null);
  const [holding, setHolding] = useState(false);
  const wants = !!key && offered !== key && focused && !busy;
  const granted = useEntryOverlaySlot('seasonEntry', wants || holding);
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!wants || !granted) return undefined;
    const timer = setTimeout(() => {
      setOffered(key);
      setHolding(true);
      latest.current();
    }, AUTO_OPEN_DELAY_MS);
    return () => clearTimeout(timer);
  }, [granted, key, wants]);
  // Another mode or account was selected: coming back is entering general mode again.
  useEffect(() => { if (!accountId) setOffered(null); }, [accountId]);
  // Given back when Home is in front again (or if the screen never opened).
  useEffect(() => {
    if (!holding || !focused) return undefined;
    const timer = setTimeout(() => setHolding(false), OPEN_GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [focused, holding]);
}
