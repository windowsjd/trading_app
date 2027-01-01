import type { QueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';

/**
 * After a block or its end: what the community, the league chats and the
 * friends' lists show of that person is read again. A block by nickname also
 * ended a friendship, so the portfolios and rankings seen as a friend are too.
 */
export function refreshAfterBlock(client: QueryClient) {
  for (const { all } of [QUERY_KEYS.blocks, QUERY_KEYS.community, QUERY_KEYS.friendLeague, QUERY_KEYS.friends]) {
    void client.invalidateQueries({ queryKey: all });
  }
  void client.invalidateQueries({
    predicate: ({ queryKey }) => queryKey[0] === 'ranking' && (queryKey[1] === 'user-season-summary' || queryKey[3] === 'friends'),
  });
}
