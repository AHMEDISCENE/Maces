import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(new URL("./web/app.js", import.meta.url), "utf8");
const sol = "So11111111111111111111111111111111111111112";
function logoLoader(api: ReturnType<typeof vi.fn>) {
  const icons: { token: any; replaceWith: ReturnType<typeof vi.fn> }[] = [];
  const context: any = { SOL_MINT: sol, api, tokenIcon: (token: any) => {
    const icon = { token, replaceWith: vi.fn() }; icons.push(icon); return icon;
  } };
  runInNewContext(source.slice(source.indexOf("const PAY_LOGOS ="), source.indexOf("async function payNow")) + "\nthis.make = payIcon;", context);
  return { make: context.make, icons };
}
describe("portfolio coin logos", () => {
  it("normalizes native SOL and updates every concurrent placeholder with one lookup", async () => {
    let resolve!: (x: unknown) => void;
    const api = vi.fn(() => new Promise((r) => { resolve = r; }));
    const { make } = logoLoader(api);
    const a = make({ address: "11111111111111111111111111111111", symbol: "SOL", isNative: true });
    const b = make({ address: sol, symbol: "SOL" });
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith("GET", "/api/market/tokens/" + sol);
    resolve({ token: { imageUrl: "https://coin-images.coingecko.com/sol.png" } });
    await vi.waitFor(() => expect(a.replaceWith).toHaveBeenCalledOnce());
    expect(b.replaceWith).toHaveBeenCalledOnce();
    expect(make({ address: sol, symbol: "SOL" }).token.imageUrl).toContain("sol.png");
    expect(api).toHaveBeenCalledTimes(1);
  });
  it("preserves a supplied logo and allows retry after a failed lookup", async () => {
    const api = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ token: { imageUrl: "coin.png" } });
    const { make } = logoLoader(api);
    expect(make({ address: "token", imageUrl: "given.png" }).token.imageUrl).toBe("given.png");
    expect(api).not.toHaveBeenCalled();
    make({ address: "token" });
    await new Promise((r) => setTimeout(r, 0));
    const retry = make({ address: "token" });
    await vi.waitFor(() => expect(retry.replaceWith).toHaveBeenCalledOnce());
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
