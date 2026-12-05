-- When you last looked at a followed chat, for the unread count in the chat list.
ALTER TABLE follows ADD COLUMN last_read_at TIMESTAMPTZ;
