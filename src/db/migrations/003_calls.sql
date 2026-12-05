-- Calls: a token posted in a followed chat, with its price and risk at that moment.
CREATE TABLE calls (
  id                  BIGSERIAL PRIMARY KEY,
  conversation_id     BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id          BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  caller_pn           TEXT,
  caller_lid          TEXT,
  caller_name         TEXT,
  network             TEXT NOT NULL DEFAULT 'solana',
  token_address       TEXT NOT NULL,
  symbol              TEXT,
  name                TEXT,
  called_at           TIMESTAMPTZ NOT NULL,
  price_at_call_usd   NUMERIC,                 -- NULL when CoinGecko had no price: never guessed
  reserve_at_call_usd NUMERIC,
  risk_level_at_call  TEXT NOT NULL,           -- ok | caution | danger | not_checked
  risk_reasons_at_call JSONB NOT NULL DEFAULT '[]',
  UNIQUE (message_id, token_address)
);
CREATE INDEX calls_conversation_time ON calls (conversation_id, called_at DESC);
CREATE INDEX calls_token_time ON calls (network, token_address, called_at);

-- "Followed this call": a member bought the called token after the call.
CREATE TABLE call_follows (
  id               BIGSERIAL PRIMARY KEY,
  call_id          BIGINT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wallet_id        BIGINT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  trade_id         TEXT NOT NULL REFERENCES trades(id) ON DELETE CASCADE,
  followed_at      TIMESTAMPTZ NOT NULL,
  entry_price_usd  NUMERIC,
  token_amount     NUMERIC,
  UNIQUE (call_id, trade_id)
);
CREATE INDEX call_follows_call ON call_follows (call_id);
