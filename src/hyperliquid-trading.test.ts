import { describe, expect, it, vi, afterEach } from "vitest";
import { loadConfig } from "./config.js";
import { HL_PAY } from "./routes/hyperliquid.js";
// @ts-expect-error the browser's own file, plain JavaScript
import * as H from "./web/hyperliquid.js";

const KEY = "0x" + "11".repeat(32), ME = "0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a";
const m = { coin: "BTC", asset: 3, dec: 5, max: 40, mark: 87412, funding: 0.0000125 }, book = [[{ px: "87410", sz: "5" }], [{ px: "87413", sz: "0.001" }, { px: "87420", sz: "5" }]];
const plan = (o = {}) => H.plan({ m, book, long: true, usd: 50, lev: 5, cap: 250, ...o });

describe("trading on Hyperliquid", () => {
  it("signs exactly like Hyperliquid's own toolkit", () => {
    // Made with @nktkas/hyperliquid. A change in the order of a single field breaks it.
    const a = H.orderAction({ asset: 3, dec: 4, long: true, px: "87849", sz: "0.0028", tp: 95000, sl: 82000, limit: null }, "0x" + "ab".repeat(16));
    expect(H.signAction(KEY, a, 1798096467187, 1798096487187)).toEqual({ r: "0x4367e235117d90a50526d3efc3e2624dc71afaae08ed4222f988231557b5994e", s: "0x6c9ded5deb34b9afbc92714c753390206338b826661609c22b078f339686d444", v: 27 });
    expect(H.addressOf(KEY)).toBe(ME);
  });
  it("sends USDC only to the sender's own account, through Circle's contracts", () => {
    const t = H.depositTx("base", ME, 50_000_000n, 300_000n, false);
    expect(t.to).toBe(H.MESSENGER);
    expect(t.data).toBe("0x779b432d0000000000000000000000000000000000000000000000000000000002faf0800000000000000000000000000000000000000000000000000000000000000013000000000000000000000000b21d281dedb17ae5b501f6aa8256fe38c4e45757000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda02913000000000000000000000000b21d281dedb17ae5b501f6aa8256fe38c4e4575700000000000000000000000000000000000000000000000000000000000493e000000000000000000000000000000000000000000000000000000000000003e800000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000000038636374702d666f7277617264000000000000000000000000000000000000001819e7e376e7c213b7e7e7e46cc70a5dd086daff2a000000000000000000000000");
    expect(H.depositTx("ethereum", ME, 50_000_000n, 1n, true).data).toContain(ME.slice(2) + "ffffffff");
    expect(() => H.depositTx("base", ME, 100n, 100n, false)).toThrow();
    expect(() => H.depositTx("base", "0x12", 5_000_000n, 1n, false)).toThrow();
    // The server's list and the browser's are the same contracts.
    for (const n of ["base", "ethereum", "hyperevm"] as const) expect(HL_PAY[n]).toEqual([H.PAY[n].usdc, n === "hyperevm" ? H.CORE_WALLET : H.MESSENGER]);
  });
  it("takes money out only to the same wallet", () => {
    const { action, typed } = H.takeOut(ME, "base", 60, "", 1);
    expect(action).toMatchObject({ type: "sendToEvmWithData", destinationRecipient: ME, destinationChainId: 6, amount: "60", data: "0x", sourceDex: "" });
    expect(typed.message).toMatchObject({ destinationRecipient: ME, amount: "60" });
    expect(() => H.takeOut(ME, "polygon", 60, "", 1)).toThrow();
  });
  it("approves a key that ends by itself", () => {
    expect(H.approveKey(ME, 123, 9).action).toEqual({ type: "approveAgent", signatureChainId: "0x2105", hyperliquidChain: "Mainnet", agentAddress: ME, agentName: "Maces valid_until 123", nonce: 9 });
  });
  it("is closed where Hyperliquid's terms leave people out, and when it isn't sure", () => {
    for (const p of [{ country: "US" }, { country: "PR" }, { country: "IR" }, { country: "RU" }, { country: "CA", region: "ON" }, { country: "CA" }, { country: "UA" }, { country: "UA", region: "43" }, { country: "" }, {}]) expect(H.closedAt(p), JSON.stringify(p)).toBe(true);
    for (const p of [{ country: "NG", region: "LA" }, { country: "CA", region: "QC" }, { country: "GB" }, { country: "UA", region: "30" }]) expect(H.closedAt(p), JSON.stringify(p)).toBe(false);
  });
  it("writes prices and sizes the way Hyperliquid takes them", () => {
    expect([H.pxText(87849.06, 5), H.pxText(0.00421317, 0), H.pxText(142.3149, 2), H.pxText(123456.7, 5), H.pxText(3414.26, 4)]).toEqual(["87849", "0.004213", "142.31", "123457", "3414.3"]);
    expect([H.szText(0.0028601, 5), H.szText(59340.99, 0), H.szText(0.3, 1), H.szText(1.5, 2)]).toEqual(["0.00286", "59340", "0.3", "1.5"]);
    expect(() => H.pxText(0, 2)).toThrow();
  });
  it("works out an order from the real offers", () => {
    const p = plan({ tp: 95000, sl: 82000 });
    expect(p).toMatchObject({ sz: "0.00286", px: "87849", coin: "BTC" });
    expect(p.avg).toBeGreaterThan(87413); expect(p.avg).toBeLessThan(87420);
    expect(p.liq).toBeCloseTo(p.avg * (1 - 1 / 5) / (1 - 1 / 80), 0); // the published formula
    expect(p.gain).toBeGreaterThan(21); expect(p.loss).toBeLessThan(-15);
    expect(H.liqAt(100, true, 1, 40)).toBeNull(); expect(H.liqAt(100, false, 5, 40)).toBeCloseTo(118.52, 1);
  });
  it("refuses an order that can't be right", () => {
    for (const [o, says] of [[{ usd: 0 }, /how much/], [{ usd: 1 }, /smallest trade is \$10/], [{ usd: 60 }, /over your \$250/], [{ lev: 41 }, /1× to 40×/], [{ tp: 80000 }, /above/], [{ sl: 90000 }, /below/], [{ sl: 60000 }, /never help/], [{ long: false, sl: 80000 }, /above/],
      [{ limit: 90000 }, /under the price now/], [{ long: false, limit: 80000 }, /over the price now/], [{ usd: 200000, cap: 1e9 }, /Not enough is on offer/]] as [object, RegExp][]) expect(() => plan(o), JSON.stringify(o)).toThrow(says);
  });
  it("puts exits on the whole trade, and closing can only make it smaller", () => {
    const x = H.exitsAction({ asset: 3, dec: 5, long: true, tp: 95000, sl: null });
    expect(x).toEqual({ type: "order", orders: [{ a: 3, b: false, p: "85500", s: "0", r: true, t: { trigger: { isMarket: true, triggerPx: "95000", tpsl: "tp" } } }], grouping: "positionTpsl" });
    expect(H.closeAction({ asset: 3, dec: 5, long: false }, "0.1", 100, "0x1").orders[0]).toMatchObject({ b: true, r: true, p: "103" });
    expect(H.orderAction({ ...plan(), tp: null, sl: null }, "0x1")).toMatchObject({ grouping: "na", orders: [{ r: false, t: { limit: { tif: "Ioc" } } }] });
  });
  it("is off unless it's switched on by name or by wallet", () => {
    const c = (v?: string) => loadConfig({ DATABASE_URL: "postgres://x", SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test", ...(v == null ? {} : { HYPERLIQUID_TRADES: v }) }).HYPERLIQUID_TRADES;
    expect([c(), c(""), c("OFF"), c("yes"), c("true")]).toEqual(["off", "off", "off", "off", "off"]);
    expect(c(" On ")).toBe("on"); expect(c("0x" + "AB".repeat(20) + ", nonsense")).toEqual(["0x" + "ab".repeat(20)]);
  });
});

describe("exchange suggestions", () => {
  const market = { registered: true, free: 55, mark: 100, decimals: 3, max: 10, slippage: .01,
    rate: .00035, levels: [[[99.99, 4]], [[100.01, 4]]] };
  const compare = (p = {}, opts = {}) => H.openingCosts({ phoenix: { ...market, ...p }, usd: 20, lev: 5,
    long: true, mark: 100, free: 21, book: [[{ px: 99.9 }], [{ px: 100.1 }]], plan: { fee: .045, avg: 100.1 }, ...opts });
  it("compares fees and depth on the right side of the book", () => {
    expect(compare().best).toBe("phx");
    expect(compare({levels:[[[99.99,4]],[[100.01,.01],[100.4,2]]]}).best).toBe("hl");
    expect(compare({}, {long:false,plan:{fee:.045,avg:99.9}}).best).toBe("phx");
  });
  it("withholds a winner when the comparison is incomplete", () => {
    for (const p of [{registered:false},{free:19},{mark:110},{levels:[[],[]]},{max:3},{rate:null}]) expect(compare(p).best).toBeNull();
    expect(compare({}, {free:1}).best).toBeNull();
    expect(compare({}, {plan:{limit:90}}).best).toBeNull();
  });
});

describe("local Hyperliquid pilot, no live orders", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stop = { coin:"BTC", side:"A", isTrigger:true, reduceOnly:true, sz:"0.00286", orderType:"Stop Market", triggerPx:"82000", oid:12 };
  function exchange(orders: () => unknown[], lost = false) {
    const actions:string[] = [];
    const replies:Record<string,unknown> = {
      clearinghouseState:{assetPositions:[{position:{coin:"BTC",szi:"0.00286",entryPx:"87412",leverage:{type:"isolated"}}}]},
      metaAndAssetCtxs:[{universe:[{name:"BTC",szDecimals:5}]},[{markPx:"87412"}]],
      spotClearinghouseState:{balances:[]}, userFees:{}, userAbstraction:"disabled",
      orderStatus:{status:"order",order:{status:"filled",order:{origSz:"0.00286"}}}
    };
    vi.stubGlobal("fetch", async (_url:string, init:RequestInit) => {
      const {action,type} = JSON.parse(String(init.body));
      if (action) {
        actions.push(action.type);
        if (lost && action.type === "order") throw new Error("Simulated timeout");
        return Response.json({status:"ok",response:{data:{statuses:[{filled:{totalSz:"0.00286",avgPx:"87412"}}]}}});
      }
      return Response.json(type === "frontendOpenOrders" ? orders() : replies[type]);
    });
    return actions;
  }
  it("looks up a lost reply once and checks the requested stop", async () => {
    const actions = exchange(() => [stop],true);
    expect((await H.place(KEY,ME,plan({asset:0,sl:82000, m:{...m,asset:0}}))).exits).toBe(true);
    expect(actions).toEqual(["updateLeverage","order"]);
  });
  it("does not report a different stop as protection", async () => {
    const actions = exchange(() => [{...stop,triggerPx:"81000"}]);
    expect((await H.place(KEY,ME,plan({sl:82000,m:{...m,asset:0}}))).exits).toBe(false);
    expect(actions).toEqual(["updateLeverage","order"]);
  });
  it("does not treat a partial stop or wrong side as full protection", async () => {
    exchange(() => [{...stop,sz:"0.001"},{...stop,side:"B"}]);
    expect((await H.account(ME)).trades[0]).toMatchObject({sl:null,exits:[],otherLimits:true});
  });
  it("does not cancel a working stop if the replacement is missing", async () => {
    const actions = exchange(() => [stop]);
    const t = (await H.account(ME)).trades[0];
    await expect(H.exits(KEY,t,null,82500,ME)).rejects.toMatchObject({unsure:true});
    expect(actions).toEqual(["order"]);
  });
  it("checks the new stop before cancelling the old one", async () => {
    const next = {...stop,triggerPx:"82500",oid:13};
    let count = 0;
    const actions = exchange(() => [[stop],[stop,next],[next]][count++]!);
    const t = (await H.account(ME)).trades[0];
    await H.exits(KEY,t,null,82500,ME);
    expect(actions).toEqual(["order","cancel"]);
    expect(count).toBe(3);
  });
});

describe("Hyperliquid transfer fee comparison", () => {
  it("suggests the lowest quoted fee regardless of network order", async () => {
    const q = await H.fundingQuotes(["base","ethereum","hyperevm"], 10, async (net: string) =>
      net === "hyperevm" ? H.depositCost(net, 10) : { fee: .05, max: 60000n });
    expect(q.best).toBe("hyperevm");
    expect(q.compared).toBe(3);
  });
  it("keeps usable quotes when one network fails or fees consume the transfer", async () => {
    const q = await H.fundingQuotes(["base","ethereum","hyperevm"], 10, async (net: string) => {
      if (net === "hyperevm") throw new Error("offline");
      return net === "base" ? { fee: .01, max: 10000000n } : { fee: .02, max: 30000n };
    });
    expect(q.best).toBe("ethereum");
    expect(q.compared).toBe(1);
  });
  it("does not suggest a network on invalid data", async () => {
    const q = await H.fundingQuotes(["base"], 10, async () => ({ fee: NaN, max: 0n }));
    expect(q.best).toBeUndefined();
    expect(q.compared).toBe(0);
  });
});
