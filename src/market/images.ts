const IMAGE_HOSTS = new Set(["coin-images.coingecko.com", "assets.coingecko.com", "static.datapi.jup.ag", "cdn.dexscreener.com"]);
/** Token logos come from our data sources' own image hosts only; anything else is dropped. */
export function safeImage(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    const url = new URL(u);
    return url.protocol === "https:" && IMAGE_HOSTS.has(url.hostname) && !url.pathname.includes("missing") ? url.href : null;
  } catch { return null; }
}
