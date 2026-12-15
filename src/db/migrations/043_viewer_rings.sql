-- The old owner preference has a different meaning. Keep it intact for rollback.
ALTER TABLE users ADD COLUMN ring_view text NOT NULL DEFAULT 'smart'
  CHECK (ring_view IN ('smart','calls','portfolio'));
ALTER TABLE follows ADD COLUMN ring_view text CHECK (ring_view IN ('calls','portfolio'));
