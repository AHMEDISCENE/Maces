import { expect, it, vi } from "vitest";
import { loadConfig } from "./config.js";

const id = (v?: string) => loadConfig({ DATABASE_URL: "postgres://x@localhost/x", SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test", ...(v === undefined ? {} : { WALLETCONNECT_PROJECT_ID: v }) }).WALLETCONNECT_PROJECT_ID;

it("forgives how a WalletConnect ID was pasted, and a wrong one never stops Maces", () => {
  const good = "0123456789abcdef".repeat(2), warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect([id(), id(""), id(good), id(` "${good.toUpperCase()}"\n`)]).toEqual(["", "", good, good]);
  expect(warn).not.toHaveBeenCalled();
  expect([id("abc"), id("https://example.com/" + good)]).toEqual(["", ""]);
  expect(warn).toHaveBeenCalledTimes(2);
  expect(String(warn.mock.calls)).not.toContain("abc");
  warn.mockRestore();
});
