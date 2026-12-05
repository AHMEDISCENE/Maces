-- Calls picked up from token links in the chat end 3 days after they were posted.
UPDATE calls SET expires_at = called_at + interval '3 days' WHERE message_id IS NOT NULL AND expires_at IS NULL;
