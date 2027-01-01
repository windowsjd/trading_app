// 수익 공유 fixture transport: the member's profile is seeded in the query cache;
// the sheet reads only the leagues they are in (none here: friendLeagueBrowser.cjs
// draws 친구 리그 채팅방에 공유). Any other read is a fixture bug.
export const apiClient = {
  get: async (path) => {
    if (path === '/friend-leagues') return { data: { success: true, data: { leagues: [], maxLeagues: 3, maxMembers: 50, invites: [], unseenResults: [], hasFormerResults: false } } };
    throw new Error(`Unexpected fixture read: ${path}`);
  },
  post: async (path) => { throw new Error(`Unexpected fixture write: ${path}`); },
};
export const API_TIMEOUT_MS = 15000;
export const useRootNavigation = () => ({ navigate: () => { throw new Error('Unexpected fixture navigation'); } });
