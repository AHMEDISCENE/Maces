/** Who the market data on screen comes from. The source switch sets it, so the credit is always true. */
export const PAID_CREDIT = "Data by CoinGecko";
/** Short enough for a phone. Settings, About names them all. */
export const FREE_CREDIT = "Data by Jupiter, DEX Screener and others";
let live: () => string = () => PAID_CREDIT;
export const setCredit = (f: () => string) => { live = f; };
export const credit = () => live();
