-- Direct chats WhatsApp has told us about, kept so the chat list survives restarts.
-- Only a chat id and its display name: no messages are stored here.
CREATE TABLE wa_known_chats (
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jid         TEXT NOT NULL,
  title       TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, jid)
);
