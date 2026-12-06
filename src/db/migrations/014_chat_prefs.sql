-- Pinned chats (up to 3 per person) and personal chat folders.
ALTER TABLE follows ADD COLUMN IF NOT EXISTS pinned_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS chat_folders (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_folders_user ON chat_folders (user_id, position);

CREATE TABLE IF NOT EXISTS chat_folder_items (
  folder_id        BIGINT NOT NULL REFERENCES chat_folders(id) ON DELETE CASCADE,
  conversation_id  BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  PRIMARY KEY (folder_id, conversation_id)
);
