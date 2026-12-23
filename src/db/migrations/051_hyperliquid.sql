-- Phase 5: Hyperliquid perps as calls, tracked and scored by price move, and tokens on HyperEVM.
ALTER TABLE evm_calls DROP CONSTRAINT evm_calls_network_check;
ALTER TABLE evm_calls ADD CONSTRAINT evm_calls_network_check CHECK (network IN ('ethereum','base','bsc','hyperevm'));
-- Someone who has every chain on gets the new ones too. A shorter list was chosen on purpose, so it stays.
UPDATE chain_preferences SET networks = networks || ARRAY['hyperevm'] WHERE networks @> ARRAY['solana','ethereum','base','bsc'];

CREATE TABLE perp_calls (
  id              BIGSERIAL PRIMARY KEY,
  conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id      BIGINT REFERENCES messages(id) ON DELETE SET NULL,
  pinned_by       BIGINT REFERENCES users(id) ON DELETE CASCADE,
  caller_pn       TEXT,
  caller_lid      TEXT,
  caller_name     TEXT,
  coin            TEXT NOT NULL,
  direction       TEXT NOT NULL CHECK (direction IN ('long','short')),
  leverage        DOUBLE PRECISION CHECK (leverage >= 1 AND leverage <= 200),
  -- The market price when the call started. NULL while it waits for the price in `wanted`.
  entry           DOUBLE PRECISION CHECK (entry > 0),
  wanted          DOUBLE PRECISION CHECK (wanted > 0),
  -- The price when it was made, which says from which side `wanted` is reached.
  seen            DOUBLE PRECISION NOT NULL CHECK (seen > 0),
  target          DOUBLE PRECISION CHECK (target > 0),
  stop            DOUBLE PRECISION CHECK (stop > 0),
  -- Estimated from the leverage and Hyperliquid's published formula. NULL when it can't be known.
  liquidation     DOUBLE PRECISION CHECK (liquidation > 0),
  called_at       TIMESTAMPTZ NOT NULL,
  -- The price crossed the estimated liquidation. The call keeps its price result either way.
  liquidated_at   TIMESTAMPTZ,
  ended_at        TIMESTAMPTZ,
  end_price       DOUBLE PRECISION CHECK (end_price > 0),
  ended_by        TEXT CHECK (ended_by IN ('target','stop','unpinned','missed')),
  CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  CHECK (entry IS NOT NULL OR wanted IS NOT NULL),
  UNIQUE (message_id, coin)
);
CREATE INDEX perp_calls_chat ON perp_calls (conversation_id, called_at DESC);
CREATE INDEX perp_calls_open ON perp_calls (coin) WHERE ended_at IS NULL;
-- The last price Maces read for each coin that has a call.
CREATE TABLE perp_marks (
  coin     TEXT PRIMARY KEY,
  price    DOUBLE PRECISION NOT NULL CHECK (price > 0),
  observed TIMESTAMPTZ NOT NULL,
  history  JSONB NOT NULL DEFAULT '[]'
);
CREATE TABLE perp_watches (
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  call_id     BIGINT NOT NULL REFERENCES perp_calls(id) ON DELETE CASCADE,
  levels      BOOLEAN NOT NULL,
  liquidation BOOLEAN NOT NULL,
  warned      BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, call_id)
);
CREATE TABLE perp_alerts (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  coin       TEXT NOT NULL,
  direction  TEXT NOT NULL CHECK (direction IN ('above','below')),
  target     DOUBLE PRECISION NOT NULL CHECK (target > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, coin, target)
);
-- A person's own Hyperliquid account, read from their linked wallet address. View only.
CREATE TABLE perp_prefs (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  warn    BOOLEAN NOT NULL DEFAULT true,
  share   BOOLEAN NOT NULL DEFAULT false
);
-- Which wallets had open positions when last read, and which positions were already warned about.
CREATE TABLE perp_wallets (
  wallet_id BIGINT PRIMARY KEY REFERENCES wallets(id) ON DELETE CASCADE,
  read_at   TIMESTAMPTZ NOT NULL,
  open      INT NOT NULL,
  warned    TEXT[] NOT NULL DEFAULT '{}'
);
