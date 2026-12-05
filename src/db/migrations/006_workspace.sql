-- Calls pinned from the market drawer: not tied to a chat message, with a direction and an optional note.
ALTER TABLE calls ALTER COLUMN message_id DROP NOT NULL;
ALTER TABLE calls ADD COLUMN direction TEXT CHECK (direction IN ('long', 'short'));
ALTER TABLE calls ADD COLUMN note TEXT CHECK (char_length(note) <= 140);
ALTER TABLE calls ADD COLUMN pinned_by BIGINT REFERENCES users(id) ON DELETE SET NULL;

-- Price alerts on a level, e.g. "SOL < $78". Private, or shared with one chat.
CREATE TABLE price_targets (
  id               BIGSERIAL PRIMARY KEY,
  user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id  BIGINT REFERENCES conversations(id) ON DELETE CASCADE, -- NULL = private
  network          TEXT NOT NULL DEFAULT 'solana',
  token_address    TEXT NOT NULL,
  symbol           TEXT,
  direction        TEXT NOT NULL CHECK (direction IN ('below', 'above')),
  target_usd       NUMERIC NOT NULL CHECK (target_usd > 0),
  price_at_set_usd NUMERIC,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  crossed_at       TIMESTAMPTZ,
  crossed_price_usd NUMERIC,
  cleared_at       TIMESTAMPTZ
);
CREATE INDEX price_targets_active ON price_targets (token_address) WHERE crossed_at IS NULL AND cleared_at IS NULL;
CREATE INDEX price_targets_user ON price_targets (user_id);
CREATE INDEX price_targets_convo ON price_targets (conversation_id);

ALTER TABLE alerts DROP CONSTRAINT IF EXISTS alerts_kind_check;
ALTER TABLE alerts ADD CONSTRAINT alerts_kind_check CHECK (kind IN ('price_move', 'risk_worse', 'price_target'));
