-- Alerts can stay in Maces and its notifications, and not go to your own WhatsApp or Telegram chat.
ALTER TABLE users ADD COLUMN alert_to_chat BOOLEAN NOT NULL DEFAULT true;
