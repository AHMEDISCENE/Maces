import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CoinGecko } from "./coingecko/client.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { BudgetError, UsageMeter } from "./lib/usage.js";
import { WalletSync } from "./trades/sync.js";

// CoinGecko budget guard and webhook savings. Real Postgres, fake CoinGecko. Counts are test values.
const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;
const quiet = { info: () => {}, warn: () => {}, error: () => {} };

run("CoinGecko budget", () => {
  let db: Db;
  const hits: string[] = [];
  const fakeCg = (async (input: URL | string) => {
    const u = new URL(String(input));
    hits.push(u.pathname);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (u.pathname.endsWith("/trades")) return json({ data: [], meta: { next_cursor: null } });
    if (u.pathname.endsWith("/pnl")) return json({ data: { attributes: { token_stats: [] } } });
    if (u.pathname.endsWith("/balances")) return json({ data: { attributes: { balances: [] } } });
    return json({ data: { attributes: { token_prices: {}, total_reserve_in_usd: {} } } });
  }) as typeof fetch;

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db, () => {});
  });
  afterAll(async () => {
    await db?.end();
  });

  const client = (meter: UsageMeter) =>
    new CoinGecko({ apiKey: "test", fetchImpl: fakeCg, sleep: async () => {}, recordUsage: (e) => meter.record(e), checkBudget: (p, e) => meter.check(p, e) });

  it("pauses background calls once the day's budget is used, but people's own requests still go through", async () => {
    await db.query("DELETE FROM api_usage");
    const warnings: string[] = [];
    const meter = new UsageMeter(db, 3, 100, (m) => warnings.push(m));
    const cg = client(meter);
    for (let i = 0; i < 3; i++) await cg.background().tokenPrices(["A"]);
    await expect(cg.background().tokenPrices(["A"])).rejects.toBeInstanceOf(BudgetError);
    await cg.walletBalances("W", "solana"); // a person waiting: allowed
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toMatch(/\d/);
    await expect(meter.check("background", "wallet_balances")).rejects.toThrow("Live data is temporarily unavailable.");
    const snap = await meter.snapshot();
    expect(snap).toMatchObject({ today: 4, total: 4, backgroundPaused: true, byEndpointToday: { token_price: 3, wallet_balances: 1 } });
  });

  it("stops everything at the total reserve, counting earlier days too", async () => {
    await db.query("DELETE FROM api_usage");
    await db.query("INSERT INTO api_usage (day, endpoint, calls) VALUES ('2026-12-01', 'token_price', 10)");
    const meter = new UsageMeter(db, 1000, 10, () => {});
    const before = hits.length;
    await expect(client(meter).walletBalances("W", "solana")).rejects.toBeInstanceOf(BudgetError);
    expect(hits.length).toBe(before); // nothing was sent to CoinGecko
  });

  it("a webhook for a plain transfer skips trade polling, and a burst of signals is one refresh", async () => {
    await db.query("DELETE FROM api_usage");
    const meter = new UsageMeter(db, 1000, 1000, () => {});
    const sync = new WalletSync(db, client(meter), quiet, async () => {});
    const { rows } = await db.query("INSERT INTO users DEFAULT VALUES RETURNING id::int AS id");
    const wallet = (await db.query(
      "INSERT INTO wallets (user_id, address, network, signed_message, signature) VALUES ($1, 'WalletAddr', 'solana', 'test', 'test') RETURNING id::int AS id, address, network",
      [rows[0].id],
    )).rows[0];
    const transfer = (sig: string) => ({ signature: sig, timestamp: 1796400000, type: "TRANSFER", feePayer: "x", fee: 5000,
      accountData: [{ account: "WalletAddr", nativeBalanceChange: 1000, tokenBalanceChanges: [] }] });

    hits.length = 0;
    await Promise.all([1, 2, 3].map((n) => sync.onChainActivity(wallet, `airdrop${n}`, transfer(`airdrop${n}`))));
    expect(hits.filter((h) => h.endsWith("/trades"))).toHaveLength(0);
    // First signal starts a pass; the next two join one waiting pass: two refreshes of balances + PnL.
    expect(hits.filter((h) => h.endsWith("/balances")).length).toBeLessThanOrEqual(2);

    hits.length = 0;
    await sync.onChainActivity(wallet, "swap1", { ...transfer("swap1"), type: "SWAP" });
    expect(hits.filter((h) => h.endsWith("/trades")).length).toBeGreaterThan(0);
  });
});
