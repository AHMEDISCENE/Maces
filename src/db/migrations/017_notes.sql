-- Private notes become a list: many dated notes per person per chat, each with an optional
-- tag, a linked token (with its price when linked) and a quoted call or message.
-- Only the writer ever reads them; nothing goes to WhatsApp.
CREATE TABLE IF NOT EXISTS notes (
  id               BIGSERIAL PRIMARY KEY,
  user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id  BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  body             TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 4000),
  tag              TEXT CHECK (tag IN ('idea', 'entry', 'exit', 'watch')),
  token_address    TEXT,
  token_symbol     TEXT,
  price_at_usd     NUMERIC,
  quote            TEXT CHECK (char_length(quote) <= 600),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notes_by_user ON notes (user_id, created_at DESC);

-- Each old single note becomes the first note in its chat's list.
INSERT INTO notes (user_id, conversation_id, body, created_at, updated_at)
SELECT user_id, conversation_id, body, updated_at, updated_at FROM chat_notes
WHERE NOT EXISTS (SELECT 1 FROM notes n WHERE n.user_id = chat_notes.user_id AND n.conversation_id = chat_notes.conversation_id);
