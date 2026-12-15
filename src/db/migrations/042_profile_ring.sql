ALTER TABLE users ADD COLUMN ring_mode text NOT NULL DEFAULT 'calls'
  CHECK (ring_mode IN ('calls','portfolio','both'));
