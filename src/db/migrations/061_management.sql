CREATE TABLE site_controls (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL DEFAULT 0,
  paused text[] NOT NULL DEFAULT '{}',
  changed_at timestamptz
);
INSERT INTO site_controls DEFAULT VALUES;

ALTER TABLE device_sessions ADD COLUMN verified_wallet text;
ALTER TABLE users ADD COLUMN last_app_visit timestamptz;
UPDATE users u SET last_app_visit = s.seen FROM
  (SELECT user_id,max(last_seen) seen FROM device_sessions WHERE NOT judge GROUP BY user_id) s
  WHERE s.user_id=u.id;

-- Keep a single timestamp through sign-out. Reuse the existing throttled session update.
CREATE FUNCTION record_app_visit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW.judge THEN
    UPDATE users SET last_app_visit=NEW.last_seen WHERE id=NEW.user_id
      AND (last_app_visit IS NULL OR last_app_visit < NEW.last_seen - interval '4 minutes');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_visit AFTER INSERT OR UPDATE OF last_seen ON device_sessions
  FOR EACH ROW EXECUTE FUNCTION record_app_visit();
