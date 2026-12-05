-- Calls can end: the caller unpins their own call, or it expires at a time they chose when pinning.
-- Ended calls are kept (with the price when unpinned) so a result can't be quietly rewritten.
ALTER TABLE calls ADD COLUMN expires_at TIMESTAMPTZ;
ALTER TABLE calls ADD COLUMN unpinned_at TIMESTAMPTZ;
ALTER TABLE calls ADD COLUMN price_at_unpin_usd NUMERIC;
