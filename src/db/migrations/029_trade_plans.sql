-- Trade plans: take profit, stop loss and buy-the-dip steps in percent, run as Jupiter trigger orders.
ALTER TABLE calls ADD COLUMN IF NOT EXISTS plan JSONB;

CREATE TABLE IF NOT EXISTS trade_plans (
  id              BIGSERIAL PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wallet_address  TEXT NOT NULL,
  token_address   TEXT NOT NULL,
  symbol          TEXT,
  pay_mint        TEXT NOT NULL,
  plan            JSONB NOT NULL,
  start_price_usd NUMERIC NOT NULL,
  call_id         BIGINT REFERENCES calls(id) ON DELETE SET NULL,
  -- [{id, kind: exit|dip, step, amount, tp, sl, price}]
  orders          JSONB NOT NULL DEFAULT '[]',
  -- How many buy steps the exit orders protect (1 = the first buy only).
  covered         INT NOT NULL DEFAULT 1,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trade_plans_user ON trade_plans (user_id, status);
