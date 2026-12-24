-- Phoenix trades get the same warning near liquidation as Hyperliquid ones. Filled when their owner opens Maces.
CREATE TABLE phoenix_wallets (
  wallet_id BIGINT PRIMARY KEY REFERENCES wallets(id) ON DELETE CASCADE,
  read_at   TIMESTAMPTZ NOT NULL,
  open      INT NOT NULL,
  warned    TEXT[] NOT NULL DEFAULT '{}'
);
-- The biggest Hyperliquid position a person allows, kept with the account so it follows them to a new phone.
ALTER TABLE users ADD COLUMN hl_cap_usd INT CHECK (hl_cap_usd BETWEEN 10 AND 100000);
