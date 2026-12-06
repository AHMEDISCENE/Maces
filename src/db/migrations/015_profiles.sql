-- Profiles: your own Maces avatar, names from your phone's contacts, WhatsApp pictures.

-- The Maces avatar you picked for yourself, e.g. 'bubblegum-03'. Only you can set it.
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar TEXT;

-- What each person saved others as in their phone. Shown only to that person.
CREATE TABLE IF NOT EXISTS wa_contact_names (
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jid         TEXT NOT NULL,
  name        TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, jid)
);

-- Copies of WhatsApp profile and group pictures, per viewer: WhatsApp decides who may see
-- a picture, so one person's copy is never shown to someone else. Refreshed weekly.
-- image is NULL when WhatsApp has no picture for this viewer.
CREATE TABLE IF NOT EXISTS wa_photos (
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jid         TEXT NOT NULL,
  image       BYTEA,
  mime        TEXT,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, jid)
);

-- The name a viewer saved for someone, by either of their WhatsApp ids.
CREATE OR REPLACE FUNCTION contact_name(viewer BIGINT, pn TEXT, lid TEXT) RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT name FROM wa_contact_names WHERE user_id = viewer AND jid IN (pn, lid) LIMIT 1
$$;

-- The Maces avatar of whoever uses these WhatsApp ids, if they picked one.
CREATE OR REPLACE FUNCTION maces_avatar(pn TEXT, lid TEXT) RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT u.avatar FROM chat_identities ci JOIN users u ON u.id = ci.user_id
  WHERE ci.platform = 'whatsapp' AND u.avatar IS NOT NULL
    AND ((pn IS NOT NULL AND ci.pn_jid = pn) OR (lid IS NOT NULL AND ci.lid_jid = lid))
  LIMIT 1
$$;
