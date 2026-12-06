-- Stickers and GIFs from chats you follow, kept a short while so they can show in Maces.
-- data: the file itself (a sticker, or a small GIF from WhatsApp). url: a GIF sent from Maces, shown from Giphy.
CREATE TABLE IF NOT EXISTS wa_media (
  message_id  BIGINT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  mime        TEXT NOT NULL,
  data        BYTEA,
  url         TEXT,
  expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS wa_media_expires ON wa_media (expires_at);
