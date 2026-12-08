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
