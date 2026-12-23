import { createSecureClient, OrderSide, OrderType } from "@polymarket/client";

// Loaded only when someone who switched prediction trading on is about to use it. It runs in their own browser and
// talks to Polymarket directly: orders never pass through Maces, and Polymarket sees where they really are.
const PUSD = "0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB";
const text = (v) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

/** Polymarket's own answer about where this person is. Never guessed: no answer means no trading. */
export async function where() {
  let r; try { r = await fetch("https://polymarket.com/api/geoblock", { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(12_000) }); if (!r.ok) throw 0; r = await r.json(); } catch { throw new Error("Couldn't check your location with Polymarket. Turn off any ad blocker or VPN for this page, then try again."); }
  if (typeof r?.blocked !== "boolean" || !/^[A-Z]{2}$/.test(r.country || "")) throw new Error("Polymarket couldn't tell where you are. Try again without a VPN.");
  return { blocked: r.blocked, country: r.country };
}

/**
 * Sign in with a wallet. `ask(method, params)` is the person's wallet; `approve(request)` is Maces' answer to the relayer.
 * The sign-in it returns stays in this tab only, and Maces' server never gets it.
 */
export async function open({ address, ask, approve, wallet, login }) {
  const signer = {
    getAddress: async () => address,
    signTypedData: (p) => ask("eth_signTypedData_v4", [address, text(p)]),
    signMessage: (hex) => ask("personal_sign", [hex, address]),
    // A Polymarket wallet's network costs are paid by Polymarket, so nothing here ever needs to send from the person's own.
    sendTransaction: async () => { throw new Error("That needs a different kind of Polymarket account. Use polymarket.com for it."); },
  };
  const client = await createSecureClient({ signer, ...(wallet ? { wallet } : {}), ...(login ? { credentials: login } : {}), apiKey: { isBuilderKey: false, supportGasless: true, authorize: ({ method, path, body }) => approve({ method, path, ...(body === undefined ? {} : { body }) }) } });
  let ready = false;
  const prepare = async () => { if (!ready) { await client.setupTradingApprovals(); ready = true; } };
  const order = async (o) => {
    await prepare();
    const r = await client.placeMarketOrder({ ...o, orderType: OrderType.FOK });
    if (!r.ok) throw Object.assign(new Error(r.message), { code: r.code });
    return { status: r.status, gave: Number(r.makingAmount), got: Number(r.takingAmount) };
  };
  return {
    wallet: client.account.wallet.toLowerCase(), login: client.credentials, prepare,
    buy: ({ token, usd, limit, code }) => order({ assetId: token, side: OrderSide.BUY, amount: usd, maxSpend: usd, maxPrice: limit, ...(code ? { builderCode: code } : {}) }),
    sell: ({ token, shares, limit, code }) => order({ assetId: token, side: OrderSide.SELL, shares, minPrice: limit, ...(code ? { builderCode: code } : {}) }),
    collect: async (condition) => { await (await client.redeemPositions({ conditionId: condition })).wait(); },
    send: async (to, amount) => { await (await client.transferErc20({ tokenAddress: PUSD, recipientAddress: to, amount: BigInt(amount) })).wait(); },
  };
}
