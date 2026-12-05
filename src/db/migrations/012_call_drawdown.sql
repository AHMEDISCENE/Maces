-- A call that falls 70% against its direction alerts its caller once.
ALTER TABLE calls ADD COLUMN IF NOT EXISTS drawdown_alerted_at TIMESTAMPTZ;
ALTER TABLE alerts DROP CONSTRAINT IF EXISTS alerts_kind_check;
ALTER TABLE alerts ADD CONSTRAINT alerts_kind_check CHECK (kind IN ('price_move', 'risk_worse', 'price_target', 'call_drawdown'));
