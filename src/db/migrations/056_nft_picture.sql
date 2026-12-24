-- An NFT you hold as your Maces picture: a small copy, under a random name that says nothing about the wallet.
CREATE TABLE nft_pictures (
  user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  id text NOT NULL UNIQUE CHECK (id ~ '^nft-[A-Za-z0-9_-]{22}$'),
  network text NOT NULL, item text NOT NULL,
  image bytea NOT NULL CHECK (octet_length(image) <= 200000),
  checked_at timestamptz NOT NULL DEFAULT now(),
  missed int NOT NULL DEFAULT 0
);
