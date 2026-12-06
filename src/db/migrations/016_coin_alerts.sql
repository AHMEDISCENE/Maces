-- Calls: Buy and Sell join Long and Short.
ALTER TABLE calls DROP CONSTRAINT IF EXISTS calls_direction_check;
ALTER TABLE calls ADD CONSTRAINT calls_direction_check CHECK (direction IN ('buy', 'long', 'short', 'sell'));

-- Price alerts are a list of coins, each with a "moves X% up or down" trigger.
-- Coins you add yourself (pinned coins are below). The base is the price when added.
CREATE TABLE IF NOT EXISTS coin_alerts (
  id               BIGSERIAL PRIMARY KEY,
  user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_address    TEXT NOT NULL,
  symbol           TEXT,
  base_price_usd   NUMERIC NOT NULL CHECK (base_price_usd > 0),
  move_pct         NUMERIC NOT NULL DEFAULT 10 CHECK (move_pct >= 1 AND move_pct <= 500),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  fired_at         TIMESTAMPTZ,
  fired_price_usd  NUMERIC,
  removed_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS coin_alerts_user ON coin_alerts (user_id) WHERE removed_at IS NULL;

-- Every coin pinned in a chat you follow is on your list automatically. This holds only what each
-- person changed: their %, muted (no messages), removed, fired, or hidden from History.
CREATE TABLE IF NOT EXISTS call_alert_prefs (
  user_id            BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  call_id            BIGINT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  move_pct           NUMERIC CHECK (move_pct >= 1 AND move_pct <= 500),
  muted              BOOLEAN NOT NULL DEFAULT false,
  removed_at         TIMESTAMPTZ,
  fired_at           TIMESTAMPTZ,
  fired_price_usd    NUMERIC,
  history_hidden_at  TIMESTAMPTZ,
  PRIMARY KEY (user_id, call_id)
);

ALTER TABLE alerts DROP CONSTRAINT IF EXISTS alerts_kind_check;
ALTER TABLE alerts ADD CONSTRAINT alerts_kind_check CHECK (kind IN ('price_move', 'risk_worse', 'price_target', 'call_drawdown', 'coin_move'));
