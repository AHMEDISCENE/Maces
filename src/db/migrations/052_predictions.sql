-- Phase 6: prediction markets. Odds come from Polymarket's public information; Maces only keeps score.
-- Markets someone predicted on, or that sit under a message. Odds are always for side a (normally Yes).
CREATE TABLE prediction_markets (
  id          TEXT PRIMARY KEY CHECK (id ~ '^[0-9]{1,12}$'),
  event_id    TEXT NOT NULL,
  event_slug  TEXT NOT NULL,
  event_title TEXT NOT NULL,
  topic       TEXT,
  question    TEXT NOT NULL,
  name        TEXT,
  side_a      TEXT NOT NULL,
  side_b      TEXT NOT NULL,
  token       TEXT NOT NULL,
  volume      DOUBLE PRECISION NOT NULL DEFAULT 0,
  ends        TIMESTAMPTZ,
  odds        DOUBLE PRECISION NOT NULL CHECK (odds >= 0 AND odds <= 1),
  change24h   DOUBLE PRECISION,
  observed    TIMESTAMPTZ NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('open','checking','disputed','decided','split')),
  -- 1: side a was right, 0: side b, 0.5: split. Set once, when Polymarket's answer is final.
  result      DOUBLE PRECISION CHECK (result IN (0, 0.5, 1)),
  decided_at  TIMESTAMPTZ,
  CHECK ((result IS NULL) = (decided_at IS NULL))
);
CREATE INDEX prediction_markets_open ON prediction_markets (id) WHERE result IS NULL;
-- A market suggested under a message. Never a prediction: nobody said anything by it.
CREATE TABLE prediction_links (
  message_id      BIGINT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  event_id        TEXT NOT NULL,
  event_title     TEXT NOT NULL,
  topic           TEXT,
  market_id       TEXT REFERENCES prediction_markets(id),
  made_at         TIMESTAMPTZ NOT NULL
);
CREATE INDEX prediction_links_chat ON prediction_links (conversation_id, made_at DESC);
CREATE TABLE prediction_dismissed (
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, message_id)
);
-- Made only by tapping Predict. There is no way to edit or delete one; it goes with the account or the chat.
CREATE TABLE predictions (
  id              BIGSERIAL PRIMARY KEY,
  conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  market_id       TEXT NOT NULL REFERENCES prediction_markets(id),
  side            TEXT NOT NULL CHECK (side IN ('a','b')),
  -- The odds of the chosen side when it was made, and the best they have been since.
  odds            DOUBLE PRECISION NOT NULL CHECK (odds > 0 AND odds < 1),
  best            DOUBLE PRECISION NOT NULL,
  -- Off: only the side is counted, in the group's split. Nobody else sees who.
  named           BOOLEAN NOT NULL,
  made_at         TIMESTAMPTZ NOT NULL
);
CREATE INDEX predictions_chat ON predictions (conversation_id, market_id);
CREATE INDEX predictions_market ON predictions (market_id);
CREATE INDEX predictions_user ON predictions (user_id, made_at DESC);
CREATE TABLE prediction_watches (
  user_id   BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  market_id TEXT NOT NULL REFERENCES prediction_markets(id),
  decided   BOOLEAN NOT NULL,
  moves     BOOLEAN NOT NULL,
  told_at   TIMESTAMPTZ,
  PRIMARY KEY (user_id, market_id)
);
CREATE TABLE prediction_prefs (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  shown   BOOLEAN NOT NULL DEFAULT true,
  suggest BOOLEAN NOT NULL DEFAULT true,
  hidden  TEXT[] NOT NULL DEFAULT '{}'
);
