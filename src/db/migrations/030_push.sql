-- Phone and desktop notifications (Web Push). Off until a person turns them on in Settings.
-- Each browser that turns them on keeps one row; a row is removed when the browser says it's gone.
CREATE TABLE IF NOT EXISTS push_subs (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_subs_user ON push_subs (user_id);
-- Which kinds to send; only used once a browser is subscribed.
ALTER TABLE users ADD COLUMN IF NOT EXISTS push_prefs JSONB NOT NULL DEFAULT '{"messages":true,"calls":true,"alerts":true,"payments":true,"preview":true}';
-- The server's own push signing keys, made once on first start (unless set in Variables).
CREATE TABLE IF NOT EXISTS app_keys (name TEXT PRIMARY KEY, value TEXT NOT NULL);
