import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AlertService } from "./alerts/service.js";
import { CoinGecko } from "./coingecko/client.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { WalletSync } from "./trades/sync.js";
import type { WhatsAppManager } from "./whatsapp/manager.js";

// Personal alerts end to end: real Postgres, fake CoinGecko, fake WhatsApp. Test values only.
const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;
const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const WSOL = "So11111111111111111111111111111111111111112";

run("personal alerts", () => {
  let db: Db;
  let alerts: AlertService;
  let uid = 0;
  let now = new Date("2026-12-05T12:00:00Z");
  let wifPrice = "2";
  let freeze: "yes" | "no" = "no";
  const sent: { to: string; body: string }[] = [];
  let tokenInfoCalls = 0;

  const fakeCg = (async (input: URL | string) => {
    const u = new URL(String(input));
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (u.pathname.includes("/token_price/")) {
      return json({ data: { attributes: { token_prices: { [WIF]: wifPrice, [WSOL]: "80" }, total_reserve_in_usd: { [WIF]: "5000000", [WSOL]: "900000000" } } } });
    }
    if (u.pathname.endsWith(`/tokens/${WIF}/info`)) {
      tokenInfoCalls++;
      return json({ data: { attributes: { address: WIF, name: "dogwifhat", symbol: "WIF", gt_score: 90, holders: { count: 1, distribution_percentage: { top_10: "20" } },
        mint_authority: "no", freeze_authority: freeze, is_honeypot: "no" } } });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  const fakeWa = {
    status: () => ({ status: "connected", qr: null, pairingCode: null, me: { pn: "2340001@s.whatsapp.net", lid: null } }),
    sendText: async (_u: number, to: string, body: string) => {
      sent.push({ to, body });
      return "queued" as const;
    },
  } as unknown as WhatsAppManager;

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db, () => {});
    uid = (await db.query("INSERT INTO users DEFAULT VALUES RETURNING id::int AS id")).rows[0].id;
    const wid = (await db.query("INSERT INTO wallets (user_id, network, address, signed_message, signature) VALUES ($1,'solana','W1111111111111111111111111111111111111111111','m','s') RETURNING id", [uid])).rows[0].id;
    await db.query("INSERT INTO wallet_snapshots (wallet_id, kind, payload) VALUES ($1,'balances',$2)", [wid, JSON.stringify({ data: { attributes: { balances: [
      { network: "solana", address: "11111111111111111111111111111111", token_type: "native", name: "Solana", symbol: "SOL", decimals: 9, balance: "1", price_usd: "80", value_usd: "80", total_reserve_in_usd: null },
      { network: "solana", address: WIF, token_type: "spl", name: "dogwifhat", symbol: "WIF", decimals: 6, balance: "40", price_usd: "2", value_usd: "80", total_reserve_in_usd: "5000000" },
    ] } } })]);
    const cg = new CoinGecko({ apiKey: "test", fetchImpl: fakeCg, sleep: async () => {} });
    const sync = new WalletSync(db, cg, quiet, async () => {});
    alerts = new AlertService(db, cg, sync, fakeWa, quiet, () => now);
  });
  afterAll(async () => {
    await db?.end();
  });

  it("does nothing until the person turns alerts on", async () => {
    expect(await alerts.runOnce()).toBe(0);
    expect(await alerts.settings(uid)).toEqual({ enabled: false, movePct: 15 });
    await alerts.updateSettings(uid, { enabled: true });
  });

  it("the first check only remembers prices and risk", async () => {
    expect(await alerts.runOnce()).toBe(0);
    expect(sent).toEqual([]);
  });

  it("a 20% drop within 24 hours sends one WhatsApp message to the person's own chat", async () => {
    now = new Date(now.getTime() + 3 * 3600_000);
    wifPrice = "1.6";
    expect(await alerts.runOnce()).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("2340001@s.whatsapp.net");
    expect(sent[0]!.body).toContain("WIF is down 20.0% in 3 h ($2.00 → $1.60)");
    expect(sent[0]!.body).not.toContain("W111111"); // never the wallet address
    // The move is measured again from the new price: no repeat alert for the same drop.
    now = new Date(now.getTime() + 5 * 60_000);
    expect(await alerts.runOnce()).toBe(0);
  });

  it("a slow drift over more than 24 hours rolls the baseline forward instead of alerting", async () => {
    now = new Date(now.getTime() + 25 * 3600_000);
    wifPrice = "1.2"; // -25% from 1.6, but the baseline is over a day old
    expect(await alerts.runOnce()).toBe(0);
  });

  it("risk getting worse sends an alert; token info is cached, not fetched every check", async () => {
    const before = tokenInfoCalls;
    freeze = "yes";
    now = new Date(now.getTime() + 31 * 60_000);
    await db.query("UPDATE risk_snapshots SET fetched_at = fetched_at - interval '31 minutes'"); // past the 30-minute risk cache
    expect(await alerts.runOnce()).toBe(1);
    expect(sent.at(-1)!.body).toContain("WIF risk went from OK to Danger");
    expect(sent.at(-1)!.body).toContain("Creator can freeze tokens");
    expect(await alerts.runOnce()).toBe(0); // same level: no repeat
    expect(tokenInfoCalls).toBe(before + 1);
    const recent = await alerts.recent(uid);
    expect(recent.map((r) => r.kind)).toEqual(["risk_worse", "price_move"]);
    expect(recent[0]!.delivery).toBe("queued");
  });
});
