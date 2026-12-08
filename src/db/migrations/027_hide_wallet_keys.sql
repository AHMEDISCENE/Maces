-- Wallet private keys that reached Maces before keys were hidden on arrival: swap them for the same
-- note new messages get. A Solana key is 80 to 90 base58 characters not inside a link; the byte form is
-- a list of 64 numbers. Transaction signatures inside links (solscan.io/tx/...) are left alone.
UPDATE messages
SET body = regexp_replace(
  regexp_replace(body, '(?<![1-9A-HJ-NP-Za-km-z/=])[1-9A-HJ-NP-Za-km-z]{80,90}(?![1-9A-HJ-NP-Za-km-z])',
    '[private key hidden by Maces, open Telegram to see it]', 'g'),
  '\[\s*(\d{1,3}\s*,\s*){63}\d{1,3}\s*\]', '[private key hidden by Maces, open Telegram to see it]', 'g')
WHERE body ~ '[1-9A-HJ-NP-Za-km-z]{80}' OR body ~ '\[\s*(\d{1,3}\s*,\s*){63}';
