-- Public on-chain evidence only. Transfers never populate verified_market_links.
CREATE TABLE market_traces (
  mint text PRIMARY KEY,
  developer text NOT NULL,
  evidence jsonb NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX market_traces_checked ON market_traces(checked_at);
