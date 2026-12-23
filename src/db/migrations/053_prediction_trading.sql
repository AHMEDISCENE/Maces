-- Buying predictions on Polymarket. Off until someone turns it on, after a location check and the risks.
-- Orders go from the person's own browser to Polymarket. Maces keeps the switch, never keys, orders or money.
ALTER TABLE prediction_prefs
  ADD COLUMN trade         BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN trade_country TEXT CHECK (trade_country ~ '^[A-Z]{2}$'),
  -- Which version of the risks they accepted, and when. Kept when trading is switched off, so they can still sell and take money out.
  ADD COLUMN trade_notice  INT,
  ADD COLUMN trade_agreed  TIMESTAMPTZ,
  -- Their linked wallet, and the Polymarket wallet that belongs to it.
  ADD COLUMN trade_signer  TEXT CHECK (trade_signer ~ '^0x[0-9a-f]{40}$'),
  ADD COLUMN trade_wallet  TEXT CHECK (trade_wallet ~ '^0x[0-9a-f]{40}$');
