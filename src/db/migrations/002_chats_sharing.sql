-- Maces schema, part 2: WhatsApp connection, followed chats, members, messages, sharing and invites.
-- Privacy rule: only chats a user chooses to follow are stored. The rest of their inbox is never saved.

-- A user's own WhatsApp identity. WhatsApp may show a member by phone number (pn) or by a private
-- "LID" that hides the number, so both are kept and either can match.
CREATE TABLE chat_identities (
  id            BIGSERIAL PRIMARY KEY,
  user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform      TEXT NOT NULL DEFAULT 'whatsapp',
  pn_jid        TEXT,
  lid_jid       TEXT,
  display_name  TEXT,
  linked_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (platform, pn_jid),
  UNIQUE (platform, lid_jid),
  UNIQUE (user_id, platform)
);

CREATE TABLE wa_connections (
  user_id      BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT NOT NULL CHECK (status IN ('connecting', 'qr', 'connected', 'disconnected', 'logged_out')),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- WhatsApp login keys, encrypted with AES-256-GCM (WA_SESSION_KEY). Anyone with these could read the
-- user's WhatsApp, so they are never stored in plain text.
CREATE TABLE wa_auth (
  user_id   BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key       TEXT NOT NULL,
  value     BYTEA NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- One row per real chat, shared by every Maces user in it. Direct chats use a key made from both
-- people's numbers, so both sides of a one-on-one chat land on the same row.
CREATE TABLE conversations (
  id            BIGSERIAL PRIMARY KEY,
  platform      TEXT NOT NULL DEFAULT 'whatsapp',
  external_id   TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('group', 'direct')),
  title         TEXT,
  member_count  INTEGER NOT NULL DEFAULT 0,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (platform, external_id)
);

CREATE TABLE conversation_members (
  conversation_id  BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  member_key       TEXT NOT NULL,      -- pn jid when known, otherwise lid jid
  pn_jid           TEXT,
  lid_jid          TEXT,
  display_name     TEXT,
  is_admin         BOOLEAN NOT NULL DEFAULT false,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, member_key)
);
CREATE INDEX conversation_members_pn ON conversation_members (pn_jid);
CREATE INDEX conversation_members_lid ON conversation_members (lid_jid);

CREATE TABLE follows (
  user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id  BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, conversation_id)
);

-- Text only. Images, voice notes and stickers are stored as placeholders like "[image]".
CREATE TABLE messages (
  id               BIGSERIAL PRIMARY KEY,
  conversation_id  BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  wa_id            TEXT NOT NULL,
  sender_pn        TEXT,
  sender_lid       TEXT,
  sender_name      TEXT,
  body             TEXT NOT NULL,
  kind             TEXT NOT NULL CHECK (kind IN ('text', 'placeholder')),
  sent_at          TIMESTAMPTZ NOT NULL,
  UNIQUE (conversation_id, wa_id)
);
CREATE INDEX messages_conversation_time ON messages (conversation_id, sent_at DESC);

CREATE TABLE sharing_settings (
  user_id             BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  paused              BOOLEAN NOT NULL DEFAULT false,
  share_with_all      BOOLEAN NOT NULL DEFAULT false,
  large_group_limit   INTEGER NOT NULL DEFAULT 50 CHECK (large_group_limit BETWEEN 2 AND 1024),
  post_trades         BOOLEAN NOT NULL DEFAULT false,
  post_price_alerts   BOOLEAN NOT NULL DEFAULT false,
  post_calls          BOOLEAN NOT NULL DEFAULT false,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sharing_exclusions (
  user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id  BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, conversation_id)
);

-- A decision per chat: approved, not now, or stopped.
CREATE TABLE shares (
  user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id  BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  status           TEXT NOT NULL CHECK (status IN ('approved', 'not_now', 'stopped')),
  decided_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, conversation_id)
);

-- Hidden from everyone (conversation_id NULL) or from one chat.
CREATE TABLE hidden_tokens (
  id               BIGSERIAL PRIMARY KEY,
  user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  network          TEXT NOT NULL DEFAULT 'solana',
  token_address    TEXT NOT NULL,
  conversation_id  BIGINT REFERENCES conversations(id) ON DELETE CASCADE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX hidden_tokens_unique ON hidden_tokens (user_id, network, token_address, COALESCE(conversation_id, 0));

CREATE TABLE invites (
  token            TEXT PRIMARY KEY,
  inviter_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id  BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at       TIMESTAMPTZ NOT NULL,
  used_by          BIGINT REFERENCES users(id) ON DELETE SET NULL,
  used_at          TIMESTAMPTZ
);

-- Outgoing WhatsApp messages, so the send rate can be capped per day (ban risk).
CREATE TABLE wa_outbox (
  id               BIGSERIAL PRIMARY KEY,
  user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_jid           TEXT NOT NULL,
  body             TEXT NOT NULL,
  purpose          TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'dropped')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at          TIMESTAMPTZ
);
CREATE INDEX wa_outbox_user_day ON wa_outbox (user_id, created_at DESC);
