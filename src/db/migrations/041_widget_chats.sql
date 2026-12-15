ALTER TABLE home_widgets
 ADD COLUMN call_chats bigint[] NOT NULL DEFAULT '{}',
 ADD COLUMN shortcuts bigint[] NOT NULL DEFAULT '{}',
 ADD COLUMN show_alerts boolean NOT NULL DEFAULT false;
-- Older group selections stay anonymous until a chat is explicitly selected.
