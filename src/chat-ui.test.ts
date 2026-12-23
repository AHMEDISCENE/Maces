import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(new URL("./web/app.js", import.meta.url), "utf8");
const sol = "So11111111111111111111111111111111111111112", wif = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", cake = "0x" + "c".repeat(40);
function icons(api: unknown) {
  const el = (tag: string, attrs: any, ...kids: any[]) => ({ tag, ...attrs, kids, append(x: any) { this.kids.push(x); }, replaceWith: vi.fn() });
  const context: any = { api, el, setTimeout, Promise, SOL_MINT: sol, EVM_NATIVE: "0x" + "e".repeat(40), PERP: "hyperliquid", perpPic: (c: string) => "perp/" + c,
    networks: { solana: "Solana", bsc: "BNB Chain", base: "Base" }, chainLogo: (n: string) => "logo:" + n };
  runInNewContext(source.slice(source.indexOf("const COIN_PICS ="), source.indexOf("const headCoin =")) + "\nthis.make = tokenIcon;", context);
  return context.make as (x: any) => { kids: any[] };
}
describe("coin pictures with their chain", () => {
  it("asks once for every coin on the screen, then remembers", async () => {
    const api = vi.fn().mockResolvedValue({ pictures: { [sol]: "sol.png", ["bsc:" + cake]: "cake.png", [wif]: null } });
    const make = icons(api);
    const a = make({ address: "11111111111111111111111111111111", symbol: "SOL", isNative: true }), b = make({ address: sol, symbol: "SOL" });
    const c = make({ network: "bsc", address: cake.toUpperCase().replace("0X", "0x"), symbol: "CAKE" }), d = make({ address: wif, symbol: "WIF" });
    await vi.waitFor(() => expect(c.kids[0].replaceWith).toHaveBeenCalledOnce());
    expect(api).toHaveBeenCalledExactlyOnceWith("GET", `/api/market/pictures?a=${sol},bsc:${cake},${wif}`);
    expect(a.kids[0].replaceWith).toHaveBeenCalledOnce(); expect(b.kids[0].replaceWith).toHaveBeenCalledOnce(); expect(d.kids[0].replaceWith).not.toHaveBeenCalled();
    expect(make({ address: sol, symbol: "SOL" }).kids[0].src).toBe("sol.png");
    make({ address: wif, symbol: "WIF" }); await new Promise((r) => setTimeout(r, 80));
    expect(api).toHaveBeenCalledTimes(1);
  });
  it("keeps a supplied picture, wears the right chain, and asks again after a failed lookup", async () => {
    const api = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ pictures: { [wif]: "wif.png" } });
    const make = icons(api);
    const given = make({ network: "bsc", address: cake, imageUrl: "given.png" });
    expect(given.kids[0].src).toBe("given.png"); expect(given.kids[1].kids).toEqual(["logo:bsc"]);
    expect(make({ network: "base", address: "0x" + "e".repeat(40) }).kids[0].src).toBe("perp/ETH");
    const perp = make({ network: "hyperliquid", address: "BTC", symbol: "BTC" });
    expect(perp.kids[0].src).toBe("perp/BTC"); expect(perp.kids[1].kids).toEqual(["logo:hyperliquid"]);
    expect(api).not.toHaveBeenCalled();
    make({ address: wif }); await new Promise((r) => setTimeout(r, 80));
    const retry = make({ address: wif });
    await vi.waitFor(() => expect(retry.kids[0].replaceWith).toHaveBeenCalledOnce());
    expect(api).toHaveBeenCalledTimes(2);
  });
});
describe("unread message boundary", () => {
  const context: any = {};
  const start = source.indexOf("function firstUnreadMessage(");
  runInNewContext(source.slice(start, source.indexOf("function updateChatJump", start)) + "this.first = firstUnreadMessage;", context);
  const messages = [{ id: 1, isYou: false }, { id: 2, isYou: false }, { id: 3, isYou: true }, { id: 4, isYou: false }];
  it("puts the boundary before incoming unread messages, excluding your own messages", () => {
    expect(context.first(messages, 2)).toBe(2);
    expect(context.first(messages, 1)).toBe(4);
    expect(context.first(messages, 0)).toBeNull();
  });
  it("handles a truncated page and chats without incoming messages", () => {
    expect(context.first(messages, 200)).toBe(1);
    expect(context.first([{ id: 1, isYou: true }], 1)).toBeNull();
  });
});

describe("payment confirmation feedback", () => {
  it("draws once on confirmation, never on submission, failure or history", () => {
    const check = vi.fn();
    const context: any = {
      PAY_STATUS: { sending: "Sending…", paid: "Paid", failed: "Failed" },
      icon: () => "static", successCheck: check,
      el: (_tag: string, props: { text: string }) => ({ ...props, classList: { add: vi.fn() }, prepend: vi.fn() }),
    };
    runInNewContext(source.slice(source.indexOf("const paymentStates ="), source.indexOf("function payCard(")), context);
    const pill = context.paymentPill;
    pill({ id: 1, status: "paid" });
    pill({ id: 2, status: "failed" });
    expect(pill({ id: 3, status: "sending" }).text).toBe("Sending…");
    expect(pill({ id: 3, status: "sending", signature: "sample" }).text).toBe("Confirming…");
    expect(check).not.toHaveBeenCalled();
    pill({ id: 3, status: "paid" });
    expect(check).toHaveBeenCalledTimes(1);
    pill({ id: 3, status: "paid" });
    expect(check).toHaveBeenCalledTimes(1);
  });
});
