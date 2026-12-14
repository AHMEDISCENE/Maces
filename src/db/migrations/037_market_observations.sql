ALTER TABLE alerts DROP CONSTRAINT alerts_kind_check;
ALTER TABLE alerts ADD CONSTRAINT alerts_kind_check CHECK (kind IN
  ('price_move','risk_worse','price_target','call_drawdown','coin_move','holder_sale'));

CREATE TABLE sale_watch (
  user_id bigint REFERENCES users(id) ON DELETE CASCADE,
  token_address text NOT NULL,
  checked_at timestamptz NOT NULL,
  notified_at timestamptz,
  PRIMARY KEY (user_id, token_address)
);

-- Public mint observations only. No user, chat, balance or session references.
CREATE TABLE market_observations (
  mint text NOT NULL,
  wallet text NOT NULL,
  role text NOT NULL CHECK (role IN ('creator','holder')),
  first_seen timestamptz NOT NULL,
  initial_price numeric NOT NULL CHECK (initial_price > 0),
  later_price numeric CHECK (later_price > 0),
  measured_at timestamptz,
  PRIMARY KEY (mint, wallet, role)
);
CREATE INDEX market_observations_wallet ON market_observations(wallet, role);
-- Only independently documented links may be added. Never infer ownership from a transfer.
CREATE TABLE verified_market_links (
  creator text NOT NULL,
  wallet text NOT NULL,
  evidence text NOT NULL CHECK (length(trim(evidence)) > 0),
  PRIMARY KEY (creator, wallet),
  CHECK (creator <> wallet)
);
