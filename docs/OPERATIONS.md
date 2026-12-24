# Keeping Maces running

## When it stops
- Railway starts it again up to 10 times (`railway.json`). One failed background job no longer stops the site.
- `OWNER_WALLET` in Railway (a wallet address linked in Maces): that account gets a notification and a message after a crash.
- `.github/workflows/uptime.yml` asks the site every 15 minutes and opens an issue when it's down, which GitHub emails to people watching the repository. GitHub pauses scheduled checks after 60 days without changes to a public repository: open Actions and turn it on again.

## Backups
Not set by code: Railway keeps them. Open the Postgres service, then **Backups**, and turn on Daily and Weekly. Railway keeps daily ones for 6 days and weekly ones for a month.
- Restoring happens in place and removes backups newer than the one restored.
- They don't survive deleting the volume itself. Before anything risky, take a copy with `pg_dump` too. That file holds private chats: keep it encrypted, and never in this repository.
- `WA_SESSION_KEY` and `SESSION_SECRET` are not in the database. Without them a restored database can't reopen WhatsApp and Telegram links, so keep both in a password manager.
