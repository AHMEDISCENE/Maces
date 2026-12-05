/**
 * Helius history API: a wallet's past transactions in the same "enhanced" format the webhook
 * sends. Used once per wallet to fill in swaps made before Maces was watching.
 * The API key travels in the query string, so URLs are never logged or put in errors.
 */
export const HELIUS_API = "https://api.helius.xyz/v0";

export class HeliusApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export class HeliusApi {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly apiKey: string, fetchImpl?: typeof fetch, private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {
    this.fetchImpl = fetchImpl ?? fetch;
  }

  /** Up to 100 transactions, newest first, older than `before` (a signature) when given. */
  async transactions(address: string, before?: string): Promise<any[]> {
    const url = new URL(`${HELIUS_API}/addresses/${address}/transactions`);
    url.searchParams.set("api-key", this.apiKey);
    url.searchParams.set("limit", "100");
    if (before) url.searchParams.set("before", before);
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetchImpl(url, { headers: { accept: "application/json" } });
      if (res.ok) {
        const body = await res.json();
        return Array.isArray(body) ? body : [];
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }
      throw new HeliusApiError(`Helius history failed with ${res.status}`, res.status);
    }
  }
}
