-- Keep two days of public holder evidence for the 24h sales report.
CREATE TABLE market_ranks (
  mint text NOT NULL,
  observed_at timestamptz NOT NULL,
  wallet text NOT NULL,
  rank smallint NOT NULL CHECK (rank BETWEEN 1 AND 10),
  PRIMARY KEY (mint, observed_at, wallet)
);
CREATE INDEX market_ranks_expiry ON market_ranks(observed_at);

-- Shared across wallets and users. A short lease prevents duplicate API work.
CREATE TABLE market_backfill (
  mint text PRIMARY KEY,
  retry_at timestamptz NOT NULL,
  start_day date,
  start_price numeric CHECK (start_price > 0),
  end_price numeric CHECK (end_price > 0)
);
