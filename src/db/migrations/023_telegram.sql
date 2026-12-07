-- Telegram, linked like WhatsApp: the person's own account, logged in from Maces (no bot).
-- The login is encrypted with AES-256-GCM (WA_SESSION_KEY); anyone with it could read their chats.
CREATE TABLE tg_sessions (
  user_id     BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  session     BYTEA,
  status      TEXT NOT NULL DEFAULT 'idle',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
