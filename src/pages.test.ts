import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";

// Public pages need no database: a stub that answers every query with nothing.
const db = { query: async () => ({ rows: [], rowCount: 0 }) } as never;
const make = () => buildApp({ config: loadConfig({ ...process.env, NODE_ENV: "test", DATABASE_URL: "postgres://unused/x", APP_ORIGIN: "https://maces.example", SESSION_SECRET: "s".repeat(40) }), db, sync: {} as never });

describe("public pages", () => {
  it("serves privacy, terms, robots, sitemap and a real 404 page", async () => {
    const app = await make();
    for (const u of ["/privacy", "/terms"]) {
      const r = await app.inject({ url: u });
      expect(r.statusCode).toBe(200);
      expect(r.headers["content-type"]).toMatch(/text\/html/);
      expect(r.headers["strict-transport-security"]).toMatch(/max-age/);
    }
    const robots = await app.inject({ url: "/robots.txt" });
    expect(robots.body).toContain("Disallow: /api/");
    expect(robots.body).toContain("https://maces.example/sitemap.xml");
    expect((await app.inject({ url: "/sitemap.xml" })).body).toContain("<loc>https://maces.example/privacy</loc>");
    const page = await app.inject({ url: "/no-such-page", headers: { accept: "text/html" } });
    expect(page.statusCode).toBe(404);
    expect(page.body).toContain("This page isn't here");
    const api = await app.inject({ url: "/api/no-such-thing", headers: { accept: "text/html" } });
    expect(api.statusCode).toBe(404);
    expect(api.json().error).toBeTruthy();
    const home = await app.inject({ url: "/" });
    expect(home.body).toContain('content="https://maces.example/assets/img/og.jpg"');
    expect(home.body).not.toContain("%ORIGIN%");
    expect((await app.inject({ url: "/assets/img/og.jpg" })).statusCode).toBe(200);
    await app.close();
  });

  it("serves the Android signer and permits its local wallet connection", async () => {
    const app = await make();
    try {
      const home = await app.inject({ url: "/" });
      expect(home.headers["content-security-policy"]).toContain("connect-src 'self' ws://localhost:*;");
      const main = await app.inject({ url: "/assets/app.js" });
      const asset = main.body.match(/\/assets\/mobile-signing\.js\?v=[a-f0-9]{12}/)?.[0];
      expect(asset).toBeDefined();
      const module = await app.inject({ url: asset! });
      expect(module.statusCode).toBe(200);
      expect(module.headers["content-type"]).toMatch(/text\/javascript/);
      expect(module.headers["cache-control"]).toContain("immutable");
      expect(module.body).toContain("signOnAndroid");
    } finally {
      await app.close();
    }
  });

  it("offers a fresh wallet link when the previous sign-in attempt is gone", async () => {
    const app = await make();
    try {
      const stale = await app.inject({ url: "/api/auth/mobile/missing" });
      expect(stale.statusCode).toBe(410);
      expect(stale.json().code).toBe("wallet_login_expired");
      const fresh = await app.inject({ method: "POST", url: "/api/auth/mobile/start" });
      expect(fresh.statusCode).toBe(200);
      const links = fresh.json();
      expect(links.validForMs).toBeGreaterThan(0);
      const phantom = new URL(links.phantom);
      expect(phantom.origin).toBe("https://phantom.com");
      expect(new URL(phantom.searchParams.get("redirect_link")!).origin).toBe("https://maces.example");
      const staleCallback = await app.inject({ url: "/api/auth/mobile/connected?h=missing&w=phantom" });
      expect(staleCallback.headers.location).toContain("/?mw_err=");
    } finally {
      await app.close();
    }
  });

  it("slows down a flood of writes from one address", async () => {
    const app = await make();
    let last = 0;
    for (let i = 0; i < 125; i++) last = (await app.inject({ method: "POST", url: "/api/auth/logout" })).statusCode;
    expect(last).toBe(429);
    await app.close();
  });
});
