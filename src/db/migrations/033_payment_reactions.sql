-- A paid card's reactions are private to its sender and recipient.
CREATE TABLE IF NOT EXISTS payment_reactions (
  payment_id BIGINT NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  PRIMARY KEY (payment_id, user_id)
);
