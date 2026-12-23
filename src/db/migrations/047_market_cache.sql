-- The last good answer for slow-moving market data (Explore lists, daily price history, lists of
-- known coins), so a restart or a rate-limited free service doesn't leave a blank screen.
CREATE TABLE market_cache (
  key         TEXT PRIMARY KEY,
  payload     JSONB NOT NULL,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
