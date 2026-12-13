import { describe, expect, it } from "vitest";
import { HIDDEN, HIDDEN_SEED, hideSecrets } from "./chats/secrets.js";

// Sample values only, made up for the test.
const SOL_KEY = "4Z7cXSyeFR8wNGMVXUE1TwtKn5D5Vu7FzEv69dokLv7KrQk7h6pu4LF8ZRR9yQBhc7uYM6RJbzPyQhWTn2Bj1Lc4";
const SIG = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";

describe("hideSecrets", () => {
  it("names the app the message came from", () => {
    expect(hideSecrets(`Your private key: ${SOL_KEY}`, "whatsapp")).toBe("Your private key: [private key hidden by Maces, open WhatsApp to see it]");
  });
  it("hides a Solana private key and keeps the rest", () => {
    expect(hideSecrets(`Your private key:\n${SOL_KEY}\n\nThis message will be deleted.`))
      .toBe(`Your private key:\n${HIDDEN}\n\nThis message will be deleted.`);
  });
  it("leaves transaction links and contract addresses alone", () => {
    const t = `Bought! https://solscan.io/tx/${SIG} CA: DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263`;
    expect(hideSecrets(t)).toBe(t);
  });
  it("hides the byte-list form", () => {
    const bytes = `[${Array.from({ length: 64 }, (_, i) => i * 3 % 256).join(",")}]`;
    expect(hideSecrets(`key ${bytes}`)).toBe(`key ${HIDDEN}`);
  });
  it("hides an EVM key only when the message talks about a key", () => {
    const hex = "0x" + "ab12".repeat(16);
    expect(hideSecrets(`Private key: ${hex}`)).toBe(`Private key: ${HIDDEN}`);
    expect(hideSecrets(`Tx hash ${hex} confirmed`)).toBe(`Tx hash ${hex} confirmed`);
  });
  it("hides a recovery phrase", () => {
    const words = "apple brave cider dune eagle fancy grape hover ivory jolly kiwi lemon";
    expect(hideSecrets(`Your seed phrase:\n${words}`)).toContain(HIDDEN_SEED);
    expect(hideSecrets(`Your seed phrase:\n${words}`)).not.toContain("apple");
  });
  it("leaves normal chat alone", () => {
    const t = "gm, SOL looking strong today, anyone in on the new launch?";
    expect(hideSecrets(t)).toBe(t);
  });
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("stored messages", () => {
  it("hides keys on save and drops a bot's deleted messages only", async () => {
    const { createPool } = await import("./db/pool.js");
    const { migrate } = await import("./db/migrate.js");
    const store = await import("./chats/store.js");
    const db = createPool(url!);
    await migrate(db);
    const u = (await db.query<{ id: number }>("INSERT INTO users (display_name) VALUES ('Sample') RETURNING id::int AS id")).rows[0]!.id;
    const c = (await db.query<{ id: number }>("INSERT INTO conversations (platform, external_id, kind, title) VALUES ('telegram', $1, 'direct', 'Sample bot') RETURNING id::int AS id", [`t${Date.now()}`])).rows[0]!.id;
    const base = { conversationId: c, sender: { pn: "1@tg", lid: null }, kind: "text" as const, sentAt: new Date(), account: 'sample@tg', extOwner: u };
    await store.saveMessage(db, { ...base, waId: "a", senderName: "Sample (bot)", body: `key ${SOL_KEY}`, extMsgId: 1 });
    await store.saveMessage(db, { ...base, waId: "b", senderName: "Sample person", body: "hi", extMsgId: 2 });
    expect((await db.query("SELECT body FROM messages WHERE conversation_id = $1 AND wa_id = 'a'", [c])).rows[0].body).toBe(`key ${HIDDEN}`);
    await store.removeTelegramMessages(db, u, 'sample@tg', [1, 2]);
    expect((await db.query("SELECT id FROM visible_messages($1) WHERE conversation_id=$2", [u,c])).rowCount).toBe(0);
    expect((await db.query("SELECT wa_id FROM messages WHERE conversation_id = $1", [c])).rows.map((r) => r.wa_id)).toEqual(["b"]);
    await db.end();
  });
});
