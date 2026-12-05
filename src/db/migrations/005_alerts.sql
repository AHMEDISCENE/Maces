-- Personal alerts: a WhatsApp message to the user's own "Message yourself" chat. Off until turned on.
CREATE TABLE alert_settings (
  user_id     BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled     BOOLEAN NOT NULL DEFAULT false,
  move_pct    NUMERIC NOT NULL DEFAULT 15 CHECK (move_pct BETWEEN 5 AND 90),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Per user and token: the price moves are measured from, and the last risk level seen.
CREATE TABLE alert_state (
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_address   TEXT NOT NULL,
  baseline_price  NUMERIC,
  baseline_at     TIMESTAMPTZ,
  last_level      TEXT,
  PRIMARY KEY (user_id, token_address)
);

CREATE TABLE alerts (
  id              BIGSERIAL PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_address   TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('price_move', 'risk_worse')),
  body            TEXT NOT NULL,
  delivery        TEXT NOT NULL CHECK (delivery IN ('queued', 'dropped', 'not_linked')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX alerts_user_time ON alerts (user_id, created_at DESC);
