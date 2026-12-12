-- Preserve the original requested amount when someone sends more.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS paid_amount TEXT;
