// Public order books only. No credentials or orders.
export function bookTop(data: any, now = Date.now()) {
  const at = data?.timestamp;
  if (data?.status !== "ok" || !Number.isSafeInteger(at) || Math.abs(now - at) > 15000) return null;
  const top = (rows: unknown) => {
    const first = Array.isArray(rows) && rows[0];
    if (!Array.isArray(first)) return NaN;
    const price = Number(first[0]), size = Number(first[1]);
    return Number.isFinite(size) && size > 0 ? price : NaN;
  };
  const bid = top(data.response?.bids), ask = top(data.response?.asks);
  return bid > 0 && ask > bid && Number.isFinite(ask) ? { bid, ask, at } : null;
}

let cache: { until: number; request: ReturnType<typeof books> } | undefined;
async function books() {
  const rows = await Promise.all(["ETH", "BTC"].map(async coin => {
    try {
      const r = await fetch("https://papi.synthetix.io/v1/info", {
        method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "Maces/1.0" },
        body: JSON.stringify({ params: { action: "getOrderbook", symbol: coin + "-USDT", limit: 20 } }),
        signal: AbortSignal.timeout(4000),
      });
      const top = r.ok && bookTop(await r.json());
      return top ? [{ coin, ...top }] : [];
    } catch { return []; }
  }));
  return rows.flat();
}
export async function synthetixBooks() {
  const now = Date.now();
  if (!cache || cache.until <= now) cache = { until: now + 8000, request: books() };
  return (await cache.request).filter(x => Date.now() - x.at <= 15000);
}
