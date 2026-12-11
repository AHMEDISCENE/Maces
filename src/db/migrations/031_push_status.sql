-- When each device last had a notification accepted by its push service (Google for Chrome on Android),
-- and the last error, so Settings can show whether the server side works.
ALTER TABLE push_subs ADD COLUMN IF NOT EXISTS last_ok_at TIMESTAMPTZ;
ALTER TABLE push_subs ADD COLUMN IF NOT EXISTS last_error INTEGER;
