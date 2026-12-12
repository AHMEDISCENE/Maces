-- Emoji reactions on messages, from WhatsApp, Telegram or Maces. One per person per message
-- (as in WhatsApp): a new emoji replaces the old one, an empty one removes it.
CREATE TABLE IF NOT EXISTS message_reactions (
  message_id   BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  reactor      TEXT NOT NULL,
  reactor_pn   TEXT,
  reactor_lid  TEXT,
  emoji        TEXT NOT NULL,
  reacted_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, reactor)
);
