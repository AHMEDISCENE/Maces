-- A payment card pinned in a chat. Personal: a send is only visible to the two people in it.
CREATE TABLE IF NOT EXISTS payment_pins (
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payment_id  BIGINT NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ NOT NULL,
  pinned_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, payment_id)
);
