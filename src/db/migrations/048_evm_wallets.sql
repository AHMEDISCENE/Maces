-- Ethereum-style wallets are rows in `wallets` with network 'evm': one address covers Ethereum, Base and BNB Chain.
-- Every coin Maces has met on those chains (opened, swapped, held). A wallet is checked against these and the public lists.
CREATE TABLE evm_tokens (
  network  text NOT NULL CHECK (network IN ('ethereum','base','bsc')),
  address  text NOT NULL CHECK (address ~ '^0x[a-f0-9]{40}$'),
  symbol   text,
  name     text,
  decimals int NOT NULL CHECK (decimals BETWEEN 0 AND 36),
  seen_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (network, address)
);
-- Swaps built for a person's own wallet. Amounts are base units, as exact strings.
CREATE TABLE evm_swaps (
  id         uuid PRIMARY KEY,
  user_id    bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wallet_id  bigint NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  network    text NOT NULL CHECK (network IN ('ethereum','base','bsc')),
  token_in   text NOT NULL,
  token_out  text NOT NULL,
  amount_in  numeric(78,0) NOT NULL,
  min_out    numeric(78,0) NOT NULL,
  amount_out numeric(78,0),
  status     text NOT NULL DEFAULT 'built' CHECK (status IN ('built','sent','success','failed','unread')),
  tx_hash    text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (network, tx_hash)
);
CREATE INDEX evm_swaps_sent ON evm_swaps (created_at) WHERE status = 'sent';
