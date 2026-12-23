-- Keep these read-only markets out of the Solana execution and follow pipelines.
CREATE TABLE chain_preferences (
 user_id bigint PRIMARY KEY REFERENCES users ON DELETE CASCADE,
 networks text[] NOT NULL CHECK(cardinality(networks)>0)
);
CREATE TABLE evm_calls (
 id serial PRIMARY KEY,
 message_id bigint REFERENCES messages ON DELETE SET NULL,
 conversation_id bigint NOT NULL REFERENCES conversations ON DELETE CASCADE,
 address text NOT NULL CHECK(address ~ '^0x[a-f0-9]{40}$'),
 network text CHECK(network IN ('ethereum','base','bsc')),
 reference text NOT NULL UNIQUE,
 posted_at timestamptz NOT NULL,
 confirmed_at timestamptz,
 entry double precision CHECK(entry>0),
 priced_at timestamptz,
 symbol text,
 UNIQUE(message_id,address,network)
);
CREATE UNIQUE INDEX evm_pending ON evm_calls(message_id,address) WHERE network IS NULL;
CREATE INDEX evm_recent ON evm_calls(conversation_id,posted_at DESC);
CREATE TABLE evm_quotes (
 network text NOT NULL, address text NOT NULL, price double precision NOT NULL CHECK(price>0),
 liquidity double precision, symbol text NOT NULL, observed timestamptz NOT NULL DEFAULT now(),
 history jsonb NOT NULL DEFAULT '[]', PRIMARY KEY(network,address)
);
CREATE TABLE evm_watches (
 user_id bigint REFERENCES users ON DELETE CASCADE, call_id int REFERENCES evm_calls ON DELETE CASCADE,
 threshold int NOT NULL CHECK(threshold BETWEEN 1 AND 500), baseline double precision NOT NULL CHECK(baseline>0),
 PRIMARY KEY(user_id,call_id)
);
