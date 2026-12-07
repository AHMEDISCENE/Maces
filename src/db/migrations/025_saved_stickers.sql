-- Stickers a person saved from their chats. Kept until they remove them (stickers from chats expire after 3 days).
CREATE TABLE saved_stickers (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data        BYTEA NOT NULL,
  mime        TEXT NOT NULL DEFAULT 'image/webp',
  hash        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, hash)
);
CREATE INDEX saved_stickers_user ON saved_stickers (user_id, created_at DESC);
