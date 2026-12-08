import { describe, expect, it } from "vitest";
import { CallService } from "./calls/service.js";

describe("bots in Telegram groups", () => {
  it("never turns a bot's message into a call", async () => {
    const fail = () => { throw new Error("a bot message must not reach the database or CoinGecko"); };
    const calls = new CallService({ query: fail } as never, new Proxy({}, { get: () => fail }) as never, { info() {}, warn() {}, error() {} } as never);
    const msg = { id: 1, conversationId: 1, sender: { pn: "tg:123", lid: null }, senderName: "Rick (bot)", body: "Ape DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 now", sentAt: new Date(), fromBot: true };
    expect(await calls.onMessage(msg)).toEqual([]);
  });
});

import { Api } from "telegram";
import { tgMarkup } from "./telegram/manager.js";

describe("bot buttons", () => {
  const msg = (replyMarkup: unknown) => ({ replyMarkup }) as unknown as Api.Message;
  it("reads press, link and Telegram-only buttons, and drops unsafe links", () => {
    const m = tgMarkup(msg(new Api.ReplyInlineMarkup({ rows: [
      new Api.KeyboardButtonRow({ buttons: [new Api.KeyboardButtonCallback({ text: "Buy", data: Buffer.from("buy:1") }), new Api.KeyboardButtonUrl({ text: "Chart", url: "https://dexscreener.com/solana" })] }),
      new Api.KeyboardButtonRow({ buttons: [new Api.KeyboardButtonUrl({ text: "Bad", url: "javascript:alert(1)" }), new Api.KeyboardButtonSwitchInline({ text: "Share", query: "" })] }),
    ] })));
    expect(m?.inline?.[0]).toEqual([{ t: "Buy", k: "cb", d: Buffer.from("buy:1").toString("base64") }, { t: "Chart", k: "url", u: "https://dexscreener.com/solana" }]);
    expect(m?.inline?.[1]?.map((b) => b.k)).toEqual(["other", "other"]);
  });
  it("reads a reply keyboard and its removal", () => {
    expect(tgMarkup(msg(new Api.ReplyKeyboardMarkup({ rows: [new Api.KeyboardButtonRow({ buttons: [new Api.KeyboardButton({ text: "0.5 SOL" })] })] })))).toEqual({ reply: [["0.5 SOL"]] });
    expect(tgMarkup(msg(new Api.ReplyKeyboardHide({})))).toEqual({ hide: true });
    expect(tgMarkup(msg(undefined))).toBeNull();
  });
});
