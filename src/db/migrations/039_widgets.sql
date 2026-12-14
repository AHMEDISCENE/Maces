-- One read-only widget connection per signed-in device. Revocation follows sign-out.
CREATE TABLE home_widgets (
  session_id text PRIMARY KEY REFERENCES device_sessions(id) ON DELETE CASCADE,
  pair_hash text UNIQUE,
  pair_until timestamptz NOT NULL,
  reader_hash text UNIQUE,
  show_balance boolean NOT NULL,
  chat_id bigint REFERENCES conversations(id) ON DELETE SET NULL,
  watch text[] NOT NULL,
  theme text NOT NULL CHECK (theme IN ('blue','pistachio','night'))
);
