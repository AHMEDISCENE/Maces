-- Send and request tokens between people in a chat. Nobody types or sees an address: the person
-- receiving decides which of their own wallets gets the money.
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS can_receive BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS receive_wallet_id BIGINT REFERENCES wallets(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS payments (
  id               BIGSERIAL PRIMARY KEY,
  kind             TEXT NOT NULL CHECK (kind IN ('send', 'request')),
  conversation_id  BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  -- send: the payer. request: whoever paid it, once paid.
  from_user_id     BIGINT REFERENCES users(id) ON DELETE SET NULL,
  -- send: the person asked to receive. request: the person asking.
  to_user_id       BIGINT REFERENCES users(id) ON DELETE SET NULL,
  to_wallet_id     BIGINT REFERENCES wallets(id) ON DELETE SET NULL,
  mint             TEXT NOT NULL,
  symbol           TEXT,
  decimals         INT NOT NULL,
  amount           TEXT NOT NULL,             -- base units, exact
  note             TEXT CHECK (char_length(note) <= 80),
  -- choosing: waiting for the receiver to pick a wallet. ready: can be paid. sending: signed and sent.
  status           TEXT NOT NULL CHECK (status IN ('choosing', 'ready', 'sending', 'paid', 'failed', 'cancelled', 'declined', 'expired')),
  signature        TEXT,
  error            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at       TIMESTAMPTZ NOT NULL DEFAULT now() + interval '24 hours'
);
CREATE INDEX IF NOT EXISTS payments_conversation ON payments (conversation_id, created_at DESC);
