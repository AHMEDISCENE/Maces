/**
 * Buying crypto with a card, on Stripe's own page. Maces only opens a session for one person's own linked wallet:
 * card details and ID never come here, and Stripe sends the coin straight to that wallet.
 * Needs the owner's Stripe account with an approved onramp application (dashboard.stripe.com/crypto-onramp).
 */
export class CardError extends Error { constructor(message: string, readonly status = 502) { super(message); } }
export type CardStatus = "waiting" | "paid" | "arrived" | "refused";
/** Coins Stripe sells both in the US and the EU. */
export const CARD_COINS = { solana: { currency: "sol", symbol: "SOL" }, ethereum: { currency: "eth", symbol: "ETH" } } as const;
export type CardNetwork = keyof typeof CARD_COINS;
/** Where Stripe sells crypto: the US and the EU. Stripe checks again itself, from the person's connection. */
export const CARD_COUNTRIES = "US AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(" ");
const STATES: Record<string, CardStatus> = { rejected: "refused", fulfillment_processing: "paid", fulfillment_complete: "arrived" };
const AWAY = "Stripe doesn't sell crypto where you are yet. It works in the US and the EU.";
const SAYS: Record<string, [string, number]> = {
  crypto_onramp_unsupported_country: [AWAY, 403],
  crypto_onramp_unsupportable_customer: ["Stripe can't sell you crypto right now. Use another way to pay.", 403],
  crypto_onramp_disabled: ["Stripe has paused card payments for now. Try again later.", 503],
};

export class StripeOnramp {
  readonly test: boolean;
  constructor(private key: string, private fetchImpl: typeof fetch = fetch) { this.test = /^.k_test_/.test(key); }

  private async ask(path: string, body?: URLSearchParams): Promise<any> {
    let res: Response;
    try {
      res = await this.fetchImpl("https://api.stripe.com/v1/crypto/onramp_sessions" + path, {
        method: body ? "POST" : "GET", signal: AbortSignal.timeout(12_000), redirect: "error",
        headers: { Authorization: "Bearer " + this.key, ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }, ...(body ? { body: body.toString() } : {}),
      });
    } catch { throw new CardError("Stripe didn't answer. Try again in a moment."); }
    const j = await res.json().catch(() => null) as any;
    if (res.ok && j) return j;
    const [say, status] = SAYS[j?.error?.code] ?? ["Card payments aren't working right now. Use another way to pay.", 502];
    // The reason goes to the owner's log, without the key or the person.
    if (!SAYS[j?.error?.code]) console.warn(`Stripe onramp answered ${res.status} ${String(j?.error?.code ?? j?.error?.type ?? "").slice(0, 80)}`);
    throw new CardError(say, status);
  }

  /** A payment page for one person: the coin, the network and the wallet are fixed. The amount can be changed there. */
  async open(p: { network: CardNetwork; address: string; usd: number; ip: string }): Promise<{ id: string; url: string }> {
    const { currency } = CARD_COINS[p.network];
    const s = await this.ask("", new URLSearchParams({
      [`wallet_addresses[${p.network}]`]: p.address, lock_wallet_address: "true", source_currency: "usd", source_amount: p.usd.toFixed(2),
      destination_currency: currency, destination_network: p.network, "destination_currencies[]": currency, "destination_networks[]": p.network, customer_ip_address: p.ip,
    }));
    let url: URL | null = null; try { url = new URL(s.redirect_url); } catch { /* below */ }
    if (!/^cos_[A-Za-z0-9]{1,100}$/.test(s.id) || url?.origin !== "https://crypto.link.com") throw new CardError("Stripe didn't give a payment page. Try again in a moment.");
    return { id: s.id, url: url.href };
  }
  async status(id: string): Promise<{ status: CardStatus; got: string | null }> {
    const s = await this.ask("/" + encodeURIComponent(id)), got = s.transaction_details?.destination_amount;
    return { status: STATES[s.status] ?? "waiting", got: typeof got === "string" && /^\d+(\.\d+)?$/.test(got) ? got : null };
  }
}
