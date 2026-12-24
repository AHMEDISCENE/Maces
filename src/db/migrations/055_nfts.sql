-- Phase 7: NFTs. Collections and their floors are public facts; calls, alerts and hidden pieces belong to a person.
CREATE TABLE nft_collections (
  network     text NOT NULL CHECK (network IN ('solana','ethereum','base')),
  key         text NOT NULL CHECK (length(key) BETWEEN 1 AND 160),
  slug        text,
  name        text NOT NULL,
  about       text,
  image       text,
  art         text[] NOT NULL DEFAULT '{}',
  verified    boolean,
  coin        text NOT NULL,
  floor       double precision,
  floor_usd   double precision,
  volume24h   double precision,
  usual24h    double precision,
  change24h   double precision,
  owners      integer,
  supply      integer,
  listed      integer,
  top_holder  double precision,
  born        timestamptz,
  url         text NOT NULL,
  source      text NOT NULL,
  top_at      timestamptz,
  tried       timestamptz NOT NULL DEFAULT now(),
  observed    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (network, key)
);
CREATE INDEX nft_collections_name ON nft_collections (lower(name));
-- Our own floor history, from the first day someone here looked.
CREATE TABLE nft_floors (
  network text NOT NULL, key text NOT NULL, at timestamptz NOT NULL, floor double precision NOT NULL,
  PRIMARY KEY (network, key, at), FOREIGN KEY (network, key) REFERENCES nft_collections ON DELETE CASCADE
);
CREATE TABLE nft_links (
  message_id      bigint PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id bigint NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  network text NOT NULL, key text NOT NULL, made_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (network, key) REFERENCES nft_collections ON DELETE CASCADE
);
CREATE INDEX nft_links_chat ON nft_links (conversation_id, made_at DESC);
CREATE TABLE nft_dismissed (message_id bigint NOT NULL REFERENCES messages(id) ON DELETE CASCADE, user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (message_id, user_id));
-- A call counts only when someone taps Pin, and can't be deleted: the same rules as predictions.
CREATE TABLE nft_calls (
  id              bigserial PRIMARY KEY,
  conversation_id bigint NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  network text NOT NULL, key text NOT NULL,
  floor           double precision NOT NULL CHECK (floor > 0),
  coin            text NOT NULL,
  made_at         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (network, key) REFERENCES nft_collections ON DELETE CASCADE
);
CREATE INDEX nft_calls_chat ON nft_calls (conversation_id, made_at DESC);
CREATE INDEX nft_calls_user ON nft_calls (user_id, made_at DESC);
CREATE TABLE nft_watches (
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE, network text NOT NULL, key text NOT NULL,
  moves boolean NOT NULL DEFAULT false, sales boolean NOT NULL DEFAULT false,
  above double precision CHECK (above > 0), below double precision CHECK (below > 0),
  moves_at timestamptz, sales_at timestamptz,
  PRIMARY KEY (user_id, network, key), FOREIGN KEY (network, key) REFERENCES nft_collections ON DELETE CASCADE
);
-- Your own choice for one piece: hidden, or shown although it looked like spam.
CREATE TABLE nft_hidden (user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE, item text NOT NULL, hidden boolean NOT NULL, PRIMARY KEY (user_id, item));
-- Sui addresses are only looked at. They aren't proven to be yours, so they are never shown to anyone else.
CREATE TABLE nft_addresses (id bigserial PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE, network text NOT NULL CHECK (network = 'sui'), address text NOT NULL CHECK (address ~ '^0x[0-9a-f]{64}$'), added_at timestamptz NOT NULL DEFAULT now(), UNIQUE (user_id, network, address));
CREATE TABLE nft_sends (
  id uuid PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  network text NOT NULL CHECK (network IN ('solana','ethereum','base','sui')), wallet text NOT NULL, recipient text NOT NULL, item text NOT NULL, name text NOT NULL,
  status text NOT NULL DEFAULT 'built' CHECK (status IN ('built','sent','success','failed','unread')),
  tx_hash text, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (network, tx_hash)
);
CREATE INDEX nft_sends_user ON nft_sends (user_id, created_at DESC);
