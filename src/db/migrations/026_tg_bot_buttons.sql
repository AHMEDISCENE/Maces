-- Telegram bots: the buttons under a bot's message, and Telegram's own message id (as seen by the
-- account that stored it) so a button press or the bot editing its message finds the right one.
ALTER TABLE messages ADD COLUMN markup JSONB, ADD COLUMN ext_owner BIGINT, ADD COLUMN ext_msg_id BIGINT;
CREATE INDEX messages_ext_idx ON messages (conversation_id, ext_owner, ext_msg_id) WHERE ext_msg_id IS NOT NULL;
