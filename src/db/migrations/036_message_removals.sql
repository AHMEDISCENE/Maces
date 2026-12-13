-- A shared message may have a different Telegram id for every viewer.
CREATE TABLE telegram_message_refs (
  owner_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account text NOT NULL,
  external_id bigint NOT NULL,
  message_id bigint NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY(owner_id,account,external_id,message_id)
);
CREATE INDEX telegram_refs_message ON telegram_message_refs(message_id);
INSERT INTO telegram_message_refs
SELECT m.ext_owner,i.pn_jid,m.ext_msg_id,m.id FROM messages m JOIN users u ON u.id=m.ext_owner
JOIN chat_identities i ON i.user_id=u.id AND i.platform='telegram' AND i.pn_jid IS NOT NULL
JOIN conversations c ON c.id=m.conversation_id
WHERE c.platform='telegram' AND m.ext_msg_id IS NOT NULL AND m.wa_id !~ '^[0-9]+$';

CREATE TABLE hidden_messages (
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id bigint NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  wa_id text NOT NULL,
  PRIMARY KEY(user_id,conversation_id,wa_id)
);
CREATE TABLE revoked_messages (
  conversation_id bigint NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  wa_id text NOT NULL,
  PRIMARY KEY(conversation_id,wa_id)
);
CREATE FUNCTION visible_messages(viewer bigint) RETURNS SETOF messages
LANGUAGE sql STABLE AS $$
  SELECT m.* FROM messages m
  WHERE NOT EXISTS (SELECT 1 FROM hidden_messages h WHERE h.user_id=viewer AND h.conversation_id=m.conversation_id AND h.wa_id=m.wa_id)
  AND NOT EXISTS (SELECT 1 FROM revoked_messages r WHERE r.conversation_id=m.conversation_id AND r.wa_id=m.wa_id)
$$;

-- Preserve independent call records and alerts when their source text goes away.
ALTER TABLE calls DROP CONSTRAINT calls_message_id_fkey, ALTER COLUMN message_id DROP NOT NULL;
ALTER TABLE calls ADD CONSTRAINT calls_message_id_fkey FOREIGN KEY(message_id) REFERENCES messages(id) ON DELETE SET NULL;

-- Serialize a revoke with a late delivery of the same message.
CREATE FUNCTION skip_revoked_message() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.conversation_id::text || ':' || NEW.wa_id, 0));
  IF EXISTS (SELECT 1 FROM revoked_messages WHERE conversation_id=NEW.conversation_id AND wa_id=NEW.wa_id) THEN RETURN NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER skip_revoked BEFORE INSERT ON messages FOR EACH ROW EXECUTE FUNCTION skip_revoked_message();
