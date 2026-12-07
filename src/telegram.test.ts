import bigInt from "big-integer";
import { Api } from "telegram";
import { describe, expect, it } from "vitest";
import { platformOf } from "./chats/store.js";
import { tgText } from "./telegram/manager.js";
import { directChatKey, isGroupJid, isPnJid, normalizeJid } from "./whatsapp/identity.js";

describe("telegram ids", () => {
  it("are told apart from WhatsApp ids", () => {
    expect(platformOf("123@tg")).toBe("telegram");
    expect(platformOf("-100123@tgg")).toBe("telegram");
    expect(platformOf(directChatKey("5@tg", "9@tg"))).toBe("telegram");
    expect(platformOf("234801@s.whatsapp.net")).toBe("whatsapp");
    expect(platformOf("1203@g.us")).toBe("whatsapp");
    expect(isGroupJid("-100123@tgg")).toBe(true);
    expect(isPnJid("123@tg")).toBe(true);
    expect(normalizeJid("-100123@tgg")).toBe("-100123@tgg");
    expect(normalizeJid("abc@tg")).toBeNull();
  });
  it("turn media into placeholders", () => {
    const peerId = new Api.PeerUser({ userId: bigInt(5) });
    expect(tgText(new Api.Message({ id: 1, message: " gm ", peerId, date: 1 }))).toEqual({ body: "gm", kind: "text" });
    expect(tgText(new Api.Message({ id: 2, message: "", peerId, date: 1, media: new Api.MessageMediaPhoto({}) }))).toEqual({ body: "[image]", kind: "placeholder" });
    expect(tgText(new Api.Message({ id: 3, message: "", peerId, date: 1 }))).toBeNull();
  });
});
