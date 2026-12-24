import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { owners, Watchdog } from "./lib/watchdog.js";
import { PhoenixWatch } from "./perps/phoenix-watch.js";
import type { PhxState } from "./perps/phoenix.js";
import { refused } from "./telegram/manager.js";

const url = process.env.TEST_DATABASE_URL, SOL = "9AhKqLR67hwapvG8SA2JFXaCshXc9nALJjpKaHZrsbkw";

describe("a Telegram login", () => {
  const says = (e?: unknown) => refused({ invoke: async () => { if (e) throw e; return {}; } } as never);
  it("ends only when Telegram says so, never because the connection dropped", async () => {
    expect(await says()).toBe(false);
    expect(await says({ code: 401, errorMessage: "AUTH_KEY_UNREGISTERED" })).toBe(true);
    expect(await says({ errorMessage: "SESSION_REVOKED" })).toBe(true);
    expect(await says(new Error("Not connected"))).toBeNull();
    expect(await says({ code: 420, errorMessage: "FLOOD_WAIT_9" })).toBeNull();
  });
});

describe("signing out", () => {
  const js = readFileSync(new URL("./web/app.js", import.meta.url), "utf8");
  it("deletes the Hyperliquid key on every way out", () => {
    for (const way of ['"/api/me/devices/all"); htForget()', '"/api/auth/logout"); htForget()', 'if (e.status === 401) htForget()', '{ confirm: "DELETE" }); htForget()']) expect(js, way).toContain(way);
    expect(js).toMatch(/"\/api\/auth\/logout"\); \} catch[^\n]+\n\s+htForget\(\)/);
  });
});

describe.skipIf(!url)("keeping watch", () => {
  let db: Db, uid = 0, wid = 0;
  beforeAll(async () => {
    db = createPool(url!); await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public"); await migrate(db);
    uid = (await db.query("INSERT INTO users DEFAULT VALUES RETURNING id::int AS id")).rows[0].id;
    wid = (await db.query("INSERT INTO wallets (user_id, network, address, signed_message, signature) VALUES ($1,'solana',$2,'m','s') RETURNING id::int AS id", [uid, SOL])).rows[0].id;
  });
  afterAll(() => db.end());

  it("warns once near liquidation on Phoenix, and again only after it moved well clear", async () => {
    await db.query("INSERT INTO phoenix_wallets (wallet_id, read_at, open) VALUES ($1, now(), 1)", [wid]);
    let mark = 100, down = false; const told: [number, string, string][] = [];
    const watch = new PhoenixWatch(db, { state: async () => { if (down) throw new Error("down"); return { registered: true, balanceUsd: 0, withdrawableUsd: 0, positions: [{ symbol: "SOL", subaccountIndex: 1, side: "long", entryPrice: 100, markPrice: mark, liquidationPrice: 80 }] } as unknown as PhxState; } });
    const tick = async (m: number) => { mark = m; await watch.tick(async (...x) => { told.push(x); }); return told.length; };
    expect(await tick(100)).toBe(0);
    expect(await tick(86)).toBe(1); // 7% away
    expect(told[0]).toEqual([uid, "phoenix:SOL", expect.stringContaining("Your SOL long on Phoenix is 7.0% from liquidation at $80. SOL is $86")]);
    expect(await tick(84)).toBe(1); expect(await tick(90)).toBe(1); // still near enough
    down = true; expect(await tick(85)).toBe(1); down = false; expect(await tick(85)).toBe(1); // no answer forgets nothing
    expect(await tick(99)).toBe(1); expect(await tick(86)).toBe(2);
    await db.query("INSERT INTO perp_prefs (user_id, warn) VALUES ($1, false)", [uid]);
    await tick(99); expect(await tick(82)).toBe(2); // switched off
  });

  it("knows a crash from a clean stop and from a new deployment", async () => {
    const a = () => new Watchdog(db, "one"), b = new Watchdog(db, "two");
    expect(await a().start()).toBe(false);
    expect(await a().start()).toBe(true); // the same deployment, never said goodbye
    expect(await b.start()).toBe(false); await a().stop(); // the old copy leaves after the new one is up
    expect(await b.start()).toBe(true); await b.stop(); expect(await b.start()).toBe(false);
    expect(await new Watchdog(db, undefined).start()).toBe(false);
  });

  it("tells only the owner's account", async () => {
    const c = (v?: string) => loadConfig({ DATABASE_URL: "postgres://x", SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test", ...(v == null ? {} : { OWNER_WALLET: v }) }).OWNER_WALLET;
    expect(c()).toEqual([]); expect(c("nonsense")).toEqual([]);
    expect(await owners(db, c())).toEqual([]); expect(await owners(db, c(SOL))).toEqual([uid]);
  });
});
