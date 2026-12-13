CREATE TABLE device_sessions (
  id text PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  label text NOT NULL,
  judge boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
-- Legacy subscriptions have no provable device owner. Do not deliver until re-enabled.
ALTER TABLE push_subs ADD COLUMN session_id text REFERENCES device_sessions(id) ON DELETE CASCADE;
CREATE INDEX push_subs_session ON push_subs(session_id);
CREATE INDEX device_sessions_user ON device_sessions(user_id);
CREATE INDEX device_sessions_expiry ON device_sessions(expires_at);
