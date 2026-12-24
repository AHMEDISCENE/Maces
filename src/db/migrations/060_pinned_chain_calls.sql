-- Pinning a call works the same on every chain: a side, a note, an end, a plan, and the price and risk
-- at that moment. A pinned call has no chat message, so who made it is kept here.
ALTER TABLE evm_calls ADD COLUMN pinned_by bigint REFERENCES users ON DELETE SET NULL,
 ADD COLUMN direction text CHECK(direction IN ('buy','long','short','sell')),
 ADD COLUMN note text CHECK(char_length(note)<=140), ADD COLUMN plan jsonb,
 ADD COLUMN risk text, ADD COLUMN risk_reasons jsonb NOT NULL DEFAULT '[]',
 ADD COLUMN expires_at timestamptz, ADD COLUMN unpinned_at timestamptz, ADD COLUMN end_price double precision;
CREATE INDEX evm_pinned_by ON evm_calls(pinned_by, posted_at DESC) WHERE pinned_by IS NOT NULL;
