-- Several wallets per person. A switched-off wallet is left out of the portfolio, P&L and
-- alerts everywhere, but stays linked so it can still sign in and swap.
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS enabled BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS label TEXT CHECK (char_length(label) <= 24);
