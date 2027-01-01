export * from "./tradingMocks";
import { apiClient as original, state } from "./tradingMocks";
import { completedSellTrade, marketResult } from "./marketExecutionFixtures";
// `?share=ready|part|unverified|failed|checking`: what the server answers for the `sell` result's own trade.
const share = new URLSearchParams(location.search).get("share") ?? "ready";
const answer = (data) => ({ data: { success: true, data } });
export const apiClient = {
  ...original,
  async get(path, options) {
    if (/\/completed-trades\/order/.test(path)) {
      if (share === "failed") throw Error("completed trades unavailable");
      if (share === "checking") return new Promise(() => {});
      return answer({
        tradingAccountId: state.accountId,
        trade: share === "unverified" ? null
          : { ...completedSellTrade(), ...(share === "part" ? { key: "order:sell-1", partial: { percent: "30.00000000" } } : {}) },
      });
    }
    if (path.includes("/orders"))
      return {
        data: {
          success: true,
          data: {
            state: "available",
            tradingAccountId: state.accountId,
            orders: ["quantity", "amount", "large", "full", "limit"].map(
              (kind) => ({ ...marketResult(kind).order, orderId: kind }),
            ),
            pagination: {
              limit: 20,
              offset: 0,
              total: 5,
              returned: 5,
              nextOffset: null,
            },
          },
        },
      };
    return original.get(path, options);
  },
};
