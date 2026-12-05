-- Swaps CoinGecko does not list are read from the transaction itself (source 'maces').
-- The note says in plain words where the price came from.
ALTER TABLE trades ADD COLUMN source TEXT NOT NULL DEFAULT 'coingecko' CHECK (source IN ('coingecko', 'maces'));
ALTER TABLE trades ADD COLUMN price_note TEXT;
-- A swap read from the transaction has no single pool (it may be a market-maker fill).
ALTER TABLE trades ALTER COLUMN pool_address DROP NOT NULL;
CREATE INDEX trades_wallet_token ON trades (wallet_id, to_token, block_time);

-- History backfill from Helius runs once per wallet (and can be re-run by hand).
ALTER TABLE wallets ADD COLUMN backfilled_at TIMESTAMPTZ;
