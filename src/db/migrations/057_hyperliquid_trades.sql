-- Trading on Hyperliquid. Orders, balances and the trading key stay in the person's own browser.
-- Maces keeps only that they accepted the risks, which version and when, and the country their browser was told.
CREATE TABLE hl_trading (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  notice  INT,
  agreed  TIMESTAMPTZ,
  country TEXT CHECK (country ~ '^[A-Z]{2}$'),
  closed  BOOLEAN NOT NULL DEFAULT false
);
