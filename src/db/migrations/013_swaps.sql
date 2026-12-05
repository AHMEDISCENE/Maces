-- Swaps made through Maces (routed by Jupiter, signed in the user's own wallet).
CREATE TABLE IF NOT EXISTS swaps (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wallet_address TEXT NOT NULL,
  input_mint TEXT NOT NULL,
  output_mint TEXT NOT NULL,
  in_amount TEXT NOT NULL,
  quoted_out_amount TEXT,
  out_amount TEXT,
  status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
  signature TEXT,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS swaps_user ON swaps (user_id, created_at DESC);
