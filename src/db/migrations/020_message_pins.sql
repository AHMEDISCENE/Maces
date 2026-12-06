-- Messages pinned in a followed chat, from Maces or from WhatsApp itself. One pin per message;
-- it ends when expires_at passes (WhatsApp offers 24 hours, 7 days or 30 days).
CREATE TABLE IF NOT EXISTS message_pins (
  message_id  BIGINT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  pinned_by_user BIGINT REFERENCES users(id) ON DELETE SET NULL,
  pinned_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS message_pins_conv ON message_pins (conversation_id, expires_at);
