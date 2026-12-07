-- Folders belong to one chat app: WhatsApp folders and Telegram folders are kept apart.
ALTER TABLE chat_folders ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'whatsapp';
