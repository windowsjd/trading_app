import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { getFuturesEntryLimit } from './api';
import { draftCancelNotice, ENTRY_LIMIT_REFRESH_MS, futuresEntryCap, type FuturesLimitDraft } from './entryLimit';

/** A draft being typed is asked about once it rests. */
const DRAFT_SETTLE_MS = 300;

/**
 * The account's room under the 5x cap, and what would happen to this limit
 * draft when its price is reached — both the server's answers, followed while
 * the order form is on screen. An account without the cap is asked once.
 * One screen instance serves one account (it is keyed by it).
 */
export function useFuturesEntryLimit({ accountId, enabled, draft }: {
  accountId: string;
  enabled: boolean;
  draft: FuturesLimitDraft | null;
}) {
  const typed = draft ? JSON.stringify([draft.instrumentId, draft.direction, draft.quantity, draft.limitPrice]) : null;
  const [asked, setAsked] = useState<{ key: string; draft: FuturesLimitDraft } | null>(null);
  const latest = useRef(draft);
  latest.current = draft;
  useEffect(() => {
    if (!typed) { setAsked(null); return undefined; }
    const timer = setTimeout(() => { if (latest.current) setAsked({ key: typed, draft: latest.current }); }, DRAFT_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const uncapped = useRef(false);
  const order = !uncapped.current && asked && asked.key === typed ? asked : null;
  const query = useQuery({
    queryKey: QUERY_KEYS.tradingAccount.futures.entryLimit(accountId, order?.key ?? null),
    queryFn: ({ signal }) => getFuturesEntryLimit(accountId, order?.draft ?? null, signal),
    enabled,
    // The room does not depend on the draft: it stays while another one is asked about.
    placeholderData: keepPreviousData,
    refetchInterval: (read) => (enabled && read.state.data?.state !== 'not_applicable' ? ENTRY_LIMIT_REFRESH_MS : false),
    retry: false,
  });
  if (query.data?.state === 'not_applicable') uncapped.current = true;
  return {
    cap: futuresEntryCap(query.data, { pending: enabled && query.isPending, failed: query.isError }),
    cancelNotice: query.isError ? null : draftCancelNotice(query.data, draft),
  };
}
