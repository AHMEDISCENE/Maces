import { beforeEach, describe, expect, it, vi } from "vitest";
import bs58 from "bs58";

const { transact, authorize, signTransactions } = vi.hoisted(() => ({
  transact: vi.fn(),
  authorize: vi.fn(),
  signTransactions: vi.fn(),
}));
vi.mock("@solana-mobile/mobile-wallet-adapter-protocol", () => ({ transact }));

const wallet = new Uint8Array(32).fill(7);
const address = bs58.encode(wallet);
const account = Buffer.from(wallet).toString("base64");

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("location", new URL("https://maces.example"));
  transact.mockImplementation((run) => run({ authorize, signTransactions }));
  authorize.mockResolvedValue({ accounts: [{ address: account }], auth_token: "sample-authority" });
  signTransactions.mockResolvedValue({ signed_payloads: ["sample-signed-payload"] });
});

describe("Android wallet approval", () => {
  it("signs the prepared payload and reuses permission for the second approval", async () => {
    const { signOnAndroid } = await import("./mobile-signing.js");
    await expect(signOnAndroid("sample-swap", address)).resolves.toBe("sample-signed-payload");
    await expect(signOnAndroid("sample-payment", address)).resolves.toBe("sample-signed-payload");
    expect(authorize).toHaveBeenNthCalledWith(1, {
      chain: "solana:mainnet",
      identity: { name: "Maces", uri: "https://maces.example", icon: "assets/img/icon-192.png" },
    });
    expect(authorize.mock.calls[1]?.[0]).toMatchObject({ auth_token: "sample-authority" });
    expect(signTransactions.mock.calls).toEqual([
      [{ payloads: ["sample-swap"] }],
      [{ payloads: ["sample-payment"] }],
    ]);
  });

  it("rejects the wrong wallet before asking it to sign", async () => {
    const { signOnAndroid } = await import("./mobile-signing.js");
    await expect(signOnAndroid("sample-payment", bs58.encode(new Uint8Array(32)))).rejects.toThrow("Select the wallet linked to Maces");
    expect(signTransactions).not.toHaveBeenCalled();
  });

  it("reports a declined approval without returning a transaction", async () => {
    const { signOnAndroid } = await import("./mobile-signing.js");
    signTransactions.mockRejectedValue({ code: -3 });
    await expect(signOnAndroid("sample-payment", address)).rejects.toThrow("You cancelled in your wallet.");
  });

  it("reports a missing Android wallet without opening a website", async () => {
    const { signOnAndroid } = await import("./mobile-signing.js");
    transact.mockRejectedValue({ code: "ERROR_WALLET_NOT_FOUND" });
    await expect(signOnAndroid("sample-payment", address)).rejects.toThrow("Android didn’t open a wallet.");
    expect(signTransactions).not.toHaveBeenCalled();
  });
});
