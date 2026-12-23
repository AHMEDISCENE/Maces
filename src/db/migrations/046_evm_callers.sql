-- Who made the call stays on the call itself, so one ranking can score every chain
-- and a deleted message doesn't quietly drop a result.
ALTER TABLE evm_calls ADD COLUMN caller_pn text, ADD COLUMN caller_lid text, ADD COLUMN caller_name text;
UPDATE evm_calls e SET caller_pn = m.sender_pn, caller_lid = m.sender_lid, caller_name = m.sender_name FROM messages m WHERE m.id = e.message_id;
