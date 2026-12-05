import { describe, expect, it } from "vitest";
import { Sealer } from "../lib/crypto.js";
import { directChatKey, isIgnoredJid, normalizeJid, personIds, samePerson } from "./identity.js";
import { extractText } from "./text.js";

describe("WhatsApp IDs", () => {
  it("removes device suffixes and old servers", () => {
    expect(normalizeJid("2348012345678:12@s.whatsapp.net")).toBe("2348012345678@s.whatsapp.net");
    expect(normalizeJid("2348012345678@c.us")).toBe("2348012345678@s.whatsapp.net");
    expect(normalizeJid("98765:3@lid")).toBe("98765@lid");
    expect(normalizeJid("garbage")).toBeNull();
  });
  it("both sides of a direct chat get the same key", () => {
    expect(directChatKey("b@s.whatsapp.net", "a@s.whatsapp.net")).toBe(directChatKey("a@s.whatsapp.net", "b@s.whatsapp.net"));
  });
  it("matches a person by phone ID or private LID", () => {
    const me = personIds("234801:4@s.whatsapp.net", "777:4@lid");
    expect(me).toEqual({ pn: "234801@s.whatsapp.net", lid: "777@lid" });
    expect(samePerson(me, personIds("777@lid"))).toBe(true);
    expect(samePerson(me, personIds("234801@s.whatsapp.net"))).toBe(true);
    expect(samePerson(me, personIds("888@lid"))).toBe(false);
  });
  it("ignores status updates and channels", () => {
    expect(isIgnoredJid("status@broadcast")).toBe(true);
    expect(isIgnoredJid("123@newsletter")).toBe(true);
    expect(isIgnoredJid("123@g.us")).toBe(false);
  });
});

describe("text only", () => {
  it("keeps text", () => {
    expect(extractText({ conversation: "SOL looking heavy today" })).toEqual({ body: "SOL looking heavy today", kind: "text" });
    expect(extractText({ extendedTextMessage: { text: "check this" } })?.body).toBe("check this");
    expect(extractText({ ephemeralMessage: { message: { conversation: "disappearing" } } })?.body).toBe("disappearing");
  });
  it("turns media into placeholders, keeping captions", () => {
    expect(extractText({ audioMessage: {} })).toEqual({ body: "[voice note]", kind: "placeholder" });
    expect(extractText({ imageMessage: { caption: "chart" } })?.body).toBe("[image] chart");
  });
  it("skips reactions and protocol messages", () => {
    expect(extractText({ reactionMessage: { text: "🔥" } })).toBeNull();
    expect(extractText({ protocolMessage: {} })).toBeNull();
    expect(extractText(null)).toBeNull();
  });
});

describe("session encryption", () => {
  const s = new Sealer("ab".repeat(32));
  it("round-trips and detects tampering", () => {
    const sealed = s.seal('{"noiseKey":"secret"}');
    expect(sealed.toString("utf8")).not.toContain("secret");
    expect(s.open(sealed)).toBe('{"noiseKey":"secret"}');
    sealed[sealed.length - 1]! ^= 1;
    expect(() => s.open(sealed)).toThrow();
  });
  it("rejects a bad key", () => {
    expect(() => new Sealer("short")).toThrow();
  });
});
