-- Phase 4: copying a caller. Nothing here can spend money: a copy is an offer until its owner signs it.
ALTER TABLE users ADD COLUMN copy_paused BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE copy_rules (
  id              BIGSERIAL PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  caller_user     BIGINT REFERENCES users(id) ON DELETE CASCADE,
  caller_pn       TEXT,
  caller_lid      TEXT,
  caller_name     TEXT,
  active          BOOLEAN NOT NULL DEFAULT true,
  mode            TEXT NOT NULL DEFAULT 'practice' CHECK (mode IN ('practice','review')),
  what            TEXT NOT NULL CHECK (what IN ('buys','calls','both')),
  amount_usd      NUMERIC NOT NULL CHECK (amount_usd > 0),
  daily_usd       NUMERIC NOT NULL CHECK (daily_usd > 0),
  max_open        INT NOT NULL CHECK (max_open > 0),
  copy_sells      BOOLEAN NOT NULL DEFAULT true,
  networks        TEXT[] NOT NULL DEFAULT '{solana,base}',
  skip_risky      BOOLEAN NOT NULL DEFAULT true,
  skip_unproven   BOOLEAN NOT NULL DEFAULT true,
  skip_held       BOOLEAN NOT NULL DEFAULT true,
  min_pool_usd    NUMERIC NOT NULL DEFAULT 50000,
  max_move_pct    NUMERIC NOT NULL DEFAULT 5,
  slippage_bps    INT NOT NULL DEFAULT 100 CHECK (slippage_bps BETWEEN 10 AND 1000),
  stale_min       INT NOT NULL DEFAULT 10 CHECK (stale_min BETWEEN 1 AND 60),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (caller_user IS NOT NULL OR caller_pn IS NOT NULL OR caller_lid IS NOT NULL)
);
CREATE INDEX copy_rules_user ON copy_rules (user_id);
CREATE INDEX copy_rules_chat ON copy_rules (conversation_id);
CREATE INDEX copy_rules_caller ON copy_rules (caller_user);

-- One row per buy or call a rule looked at, whatever came of it.
CREATE TABLE copies (
  id           BIGSERIAL PRIMARY KEY,
  rule_id      BIGINT NOT NULL REFERENCES copy_rules(id) ON DELETE CASCADE,
  user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source       TEXT NOT NULL CHECK (source IN ('buy','call')),
  source_id    TEXT NOT NULL,
  source_at    TIMESTAMPTZ NOT NULL,
  source_price NUMERIC,
  network      TEXT NOT NULL,
  address      TEXT NOT NULL,
  symbol       TEXT,
  practice     BOOLEAN NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('offered','skipped','dismissed','expired','sending','failed','unread','open','closed')),
  reason       TEXT,
  expires_at   TIMESTAMPTZ NOT NULL,
  decimals     INT,
  wallet_id    BIGINT REFERENCES wallets(id) ON DELETE SET NULL,
  pay_token    TEXT,
  spent_usd    NUMERIC,
  fees_usd     NUMERIC NOT NULL DEFAULT 0,
  amount       NUMERIC,
  left_amount  NUMERIC,
  back_usd     NUMERIC NOT NULL DEFAULT 0,
  evm_swap     UUID,
  signature    TEXT,
  taken_at     TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (rule_id, source, source_id)
);
CREATE INDEX copies_user ON copies (user_id, created_at DESC);
-- The database itself refuses a second live copy of one coin, however many callers buy it.
CREATE UNIQUE INDEX copies_one_live ON copies (user_id, practice, network, address) WHERE status IN ('offered','sending','open');

-- The caller sold: a question about the copied coins, never about coins bought any other way.
CREATE TABLE copy_sales (
  id         BIGSERIAL PRIMARY KEY,
  copy_id    BIGINT NOT NULL REFERENCES copies(id) ON DELETE CASCADE,
  source_id  TEXT NOT NULL,
  source_at  TIMESTAMPTZ NOT NULL,
  why        TEXT NOT NULL CHECK (why IN ('sold','call')),
  share      NUMERIC NOT NULL CHECK (share > 0 AND share <= 1),
  exact      BOOLEAN NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('offered','dismissed','expired','sending','failed','unread','done')),
  expires_at TIMESTAMPTZ NOT NULL,
  amount     NUMERIC,
  back_usd   NUMERIC,
  evm_swap   UUID,
  signature  TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (copy_id, source_id)
);
CREATE INDEX copy_sales_live ON copy_sales (status) WHERE status IN ('offered','sending');
