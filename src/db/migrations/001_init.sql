-- Maces core schema, part 1: identity, wallets, trades, prices and risk.
-- Every on-chain record keeps a network column so EVM wallets can be added later.

CREATE TABLE users (
  id            BIGSERIAL PRIMARY KEY,
  display_name  TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A wallet is linked to a user only after the user signs a sign-in message with it.
CREATE TABLE wallets (
  id               BIGSERIAL PRIMARY KEY,
  user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  network          TEXT NOT NULL DEFAULT 'solana',
  address          TEXT NOT NULL,
  signed_message   TEXT NOT NULL,
  signature        TEXT NOT NULL,
  linked_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_synced_at   TIMESTAMPTZ,
  UNIQUE (network, address)
);

-- One-time sign-in challenges. Deleted when used or expired.
CREATE TABLE auth_nonces (
  nonce        TEXT PRIMARY KEY,
  address      TEXT NOT NULL,
  message      TEXT NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Trades exactly as CoinGecko reports them. Amounts and prices stay as exact decimal strings.
CREATE TABLE trades (
  id                     TEXT PRIMARY KEY,          -- CoinGecko trade id
  wallet_id              BIGINT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  network                TEXT NOT NULL,
  tx_hash                TEXT NOT NULL,
  block_number           BIGINT NOT NULL,
  block_time             TIMESTAMPTZ NOT NULL,
  pool_address           TEXT NOT NULL,
  pool_dex               TEXT,
  kind                   TEXT NOT NULL CHECK (kind IN ('buy', 'sell')),
  from_token             TEXT NOT NULL,
  to_token               TEXT NOT NULL,
  from_amount            NUMERIC NOT NULL,
  to_amount              NUMERIC NOT NULL,
  price_from_usd         NUMERIC,
  price_to_usd           NUMERIC,
  volume_usd             NUMERIC,
  is_anomalous           BOOLEAN NOT NULL DEFAULT false,
  fetched_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX trades_wallet_time ON trades (wallet_id, block_time DESC);
CREATE INDEX trades_tx ON trades (tx_hash);

-- Raw CoinGecko responses for a wallet, so every number on screen can be traced to its source.
CREATE TABLE wallet_snapshots (
  id           BIGSERIAL PRIMARY KEY,
  wallet_id    BIGINT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('balances', 'pnl')),
  payload      JSONB NOT NULL,
  fetched_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX wallet_snapshots_latest ON wallet_snapshots (wallet_id, kind, fetched_at DESC);

CREATE TABLE price_snapshots (
  id                 BIGSERIAL PRIMARY KEY,
  network            TEXT NOT NULL,
  token_address      TEXT NOT NULL,
  price_usd          NUMERIC,                -- NULL means CoinGecko had no price
  total_reserve_usd  NUMERIC,
  source             TEXT NOT NULL,          -- which CoinGecko endpoint
  fetched_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX price_snapshots_latest ON price_snapshots (network, token_address, fetched_at DESC);

CREATE TABLE risk_snapshots (
  id                  BIGSERIAL PRIMARY KEY,
  network             TEXT NOT NULL,
  token_address       TEXT NOT NULL,
  is_honeypot         TEXT,                  -- 'yes' | 'no' | 'unknown' | NULL
  mint_authority      TEXT,
  freeze_authority    TEXT,
  top10_holders_pct   NUMERIC,
  gt_score            NUMERIC,
  payload             JSONB NOT NULL,
  fetched_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX risk_snapshots_latest ON risk_snapshots (network, token_address, fetched_at DESC);

-- CoinGecko call counter, to keep the 500,000-credit plan on budget.
CREATE TABLE api_usage (
  day        DATE NOT NULL,
  endpoint   TEXT NOT NULL,
  calls      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, endpoint)
);
