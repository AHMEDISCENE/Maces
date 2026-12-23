-- Phase 3: callers you follow, the rules per chat, and which coins Maces itself saw trending, and when.
CREATE TABLE caller_follows (
  id              BIGSERIAL PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  caller_user     BIGINT REFERENCES users(id) ON DELETE CASCADE,
  caller_pn       TEXT,
  caller_lid      TEXT,
  everywhere      BOOLEAN NOT NULL DEFAULT false,
  calls           BOOLEAN NOT NULL DEFAULT true,
  trades          BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (caller_user IS NOT NULL OR caller_pn IS NOT NULL OR caller_lid IS NOT NULL)
);
CREATE INDEX caller_follows_user ON caller_follows (user_id);
CREATE INDEX caller_follows_chat ON caller_follows (conversation_id);
CREATE INDEX caller_follows_caller ON caller_follows (caller_user);
CREATE TABLE caller_rules (
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  top3            BOOLEAN NOT NULL DEFAULT false,
  same_coin       BOOLEAN NOT NULL DEFAULT true,
  PRIMARY KEY (user_id, conversation_id)
);
-- One row each time a chain's trending list was really read.
CREATE TABLE trend_runs (
  network TEXT NOT NULL,
  at      TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (network, at)
);
-- previous_run is the last read before the coin first appeared: without one, "first" can't be trusted.
CREATE TABLE trend_seen (
  network      TEXT NOT NULL,
  address      TEXT NOT NULL,
  first_seen   TIMESTAMPTZ NOT NULL,
  last_seen    TIMESTAMPTZ NOT NULL,
  previous_run TIMESTAMPTZ,
  PRIMARY KEY (network, address)
);
