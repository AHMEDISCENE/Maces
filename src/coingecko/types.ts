// Shapes of the CoinGecko on-chain responses Maces uses, taken from real Analyst-plan responses.
// Numbers arrive as decimal strings; keep them as strings until they are used in Decimal math.

export interface CgBalance {
  network: string;
  address: string;
  token_type: "native" | "spl" | string;
  name: string | null;
  symbol: string | null;
  decimals: number;
  coingecko_coin_id: string | null;
  balance_raw: string;
  balance: string;
  price_usd: string | null;
  value_usd: string | null;
  h24_price_change_percentage: string | null;
  total_reserve_in_usd: string | null;
}

export interface CgBalancesResponse {
  data: {
    id: string;
    type: "wallet_balance";
    attributes: {
      wallet_address: string;
      total_value_usd: string;
      total_holdings: number;
      networks: { network: string; value_usd: string; holdings: number; last_updated_at: string }[];
      balances: CgBalance[];
    };
  };
}

export interface CgTrade {
  id: string;
  type: "trade";
  attributes: {
    pool_address: string;
    pool_dex: string | null;
    block_number: number;
    block_timestamp: string;
    tx_hash: string;
    tx_from_address: string;
    kind: "buy" | "sell";
    from_token_address: string;
    to_token_address: string;
    from_token_amount: string;
    to_token_amount: string;
    price_from_in_usd: string | null;
    price_to_in_usd: string | null;
    volume_in_usd: string | null;
    is_anomalous: boolean;
  };
}

export interface CgTradesResponse {
  data: CgTrade[];
  meta?: { next_cursor?: string | null };
}

export interface CgPnlTokenStat {
  network: string;
  address: string;
  name: string | null;
  symbol: string | null;
  decimals: number;
  realized_pnl_usd: string | null;
  unrealized_pnl_usd: string | null;
  average_buy_price_usd: string | null;
  average_sell_price_usd: string | null;
  total_buy_count: number;
  total_sell_count: number;
  total_buy_token_amount: string | null;
  total_sell_token_amount: string | null;
  total_buy_usd: string | null;
  total_sell_usd: string | null;
  /** Set by Maces when the stat was worked out from the wallet's own transactions. */
  source?: "coingecko" | "maces";
}

export interface CgPnlResponse {
  data: {
    id: string;
    type: "wallet_pnl";
    attributes: {
      wallet_address: string;
      total_realized_pnl_usd: string | null;
      total_unrealized_pnl_usd: string | null;
      token_stats: CgPnlTokenStat[];
      /** "free" when CoinGecko was not asked: the stats, if any, are kept from an earlier day. */
      source?: "free";
    };
  };
}

/** 'yes' | 'no' | 'unknown'. Unknown must be shown as "not checked", never as safe. */
export type TriState = "yes" | "no" | "unknown";

export interface CgTokenInfo {
  address: string;
  name: string | null;
  symbol: string | null;
  gt_score: number | null;
  holders?: {
    count: number | null;
    distribution_percentage?: Record<string, string | null> | null;
    last_updated?: string | null;
  } | null;
  mint_authority: TriState | null;
  freeze_authority: TriState | null;
  is_honeypot: TriState | boolean | null;
  developer_address?: string | null;
  /** "free" when the facts came from the free sources (GoPlus, Jupiter). */
  source?: "free";
}

export interface CgTokenInfoResponse {
  data: { id: string; type: "token"; attributes: CgTokenInfo };
}

export interface CgTokenPriceResponse {
  data: {
    attributes: {
      token_prices: Record<string, string | null>;
      total_reserve_in_usd?: Record<string, string | null>;
    };
  };
}
