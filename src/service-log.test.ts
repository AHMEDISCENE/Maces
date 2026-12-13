import { describe, it, expect, vi } from "vitest";
import Fastify from "fastify";
import { httpLogging, serviceLogger } from "./lib/service-log.js";
import { CoinGecko } from "./coingecko/client.js";

describe("private operational data", () => {
  it("logs a fixed event without URL, IP, request metadata or exception content", async () => {
    const lines: string[] = [];
    const options = httpLogging(false);
    const app = Fastify({ ...options, logger: { ...options.logger, stream: { write: (s: string) => { lines.push(s); } } } });
    try {
      app.post("/callback/:id", async req => {
        req.log.error({ err: new Error("sample-secret"), req, body: req.body });
        req.log.warn({ macesEvent: "sample event", err: new Error("sample-secret"), req });
        return { ok: true };
      });
      const r = await app.inject({ method: "POST", url: "/callback/sample-id?token=sample-value",
        headers: { cookie: "session=sample-cookie", authorization: "sample-auth", "request-id": "sample-request" },
        remoteAddress: "192.0.2.99", payload: { text: "sample-message" } });
      expect(r.statusCode).toBe(200);
      expect(lines.join("")).toContain("sample event");
      expect(lines.join("")).not.toMatch(/sample-|192\.0\.2\.99|callback/);
    } finally { await app.close(); }
  });

  it("never forwards service metadata to the console", () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      serviceLogger.warn({ userId: 99, err: "sample-secret", address: "sample-wallet" }, "sync paused");
      expect(spy.mock.calls).toEqual([["sync paused"]]);
    } finally { spy.mockRestore(); }
  });

  it("discards provider error bodies and keeps the status for internal handling", async () => {
    const cg = new CoinGecko({ apiKey: "sample", fetchImpl: async () => new Response("sample-secret 12345 credits used", { status: 403 }) });
    await expect(cg.walletBalances("sample")).rejects.toMatchObject({ status: 403, message: "Live data is temporarily unavailable. Please try again later." });
  });
});
