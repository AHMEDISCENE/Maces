-- Your defaults from Settings: how big a move a new coin alert waits for, and the slippage
-- allowed on leveraged trades (in basis points, 100 = 1%).
ALTER TABLE users ADD COLUMN IF NOT EXISTS alert_move_pct NUMERIC NOT NULL DEFAULT 10 CHECK (alert_move_pct >= 1 AND alert_move_pct <= 500);
ALTER TABLE users ADD COLUMN IF NOT EXISTS perp_slippage_bps INT NOT NULL DEFAULT 100 CHECK (perp_slippage_bps >= 10 AND perp_slippage_bps <= 1000);
