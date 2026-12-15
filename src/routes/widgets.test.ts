import { expect, it, vi } from "vitest";
import { snapshot } from "./widgets.js";

const selection = { uid: 1, chat: 2, watch: ["sample"], balance: true, theme: "blue" as const };
it("limits a widget to selected data, removes private fields and preserves unavailable prices", async () => {
  const market = {
    watch: async () => [{ address:"sample", symbol:"SOL", pool:"sample", priceUsd:"122.44", ch24h:null }],
    candles: async () => [{c:4},{c:0},{c:5}],
    explore: async () => { throw new Error("unavailable"); }
  };
  const calls = { forConversation:async () => [{ symbol:"SOL", calledAt:new Date(10), callerName:"private", note:"private" }] };
  const sharing = { myPortfolio:async () => ({ totalValueUsd:"215", fetchedAt:new Date(50), walletAddress:"private" }),
    activeWallets:async () => [{id:2}] };
  const history = {widgetDay:async () => ({changePct:"1.5",changeUsd:"3.2"})};
  const data = await snapshot(selection,{market,calls,sharing} as never,history as never);
  expect(data.coins).toEqual([{address:"sample",period:"+25.00%",symbol:"SOL",price:"$122.44",change:"—",line:[4,5]}]);
  expect(data.trending).toBeNull();
  expect(data.account).toMatchObject({total:"$215.00",change:"+1.50%"});
  expect(data.pins).toEqual([{symbol:"SOL",at:10,action:"call"}]);
  expect(JSON.stringify(data)).not.toContain("private");
});
it("does not query private sources when the user leaves them off", async () => {
  const load = vi.fn();
  const ctx = { calls:{forConversation:load},sharing:{myPortfolio:load},market:null };
  await snapshot({...selection,chat:null,balance:false},ctx as never,null);
  expect(load).not.toHaveBeenCalled();
});
