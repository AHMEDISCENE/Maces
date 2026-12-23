# Checks before every release

The owner's list, sent on 8 December 2026 ("I want you to check this stuff, especially custom 404 page, spam protection"). The source is a post by Suraj Sharma: https://x.com/suraj_sharma14/status/2130157927055135147

Run it before each new phase goes live, and again after the deploy:

```bash
npm run check:site
```

The script covers the rows marked "script". Do the others by eye.

| # | Check | How | Where Maces stands |
|---|---|---|---|
| 1 | Privacy policy | script | `/privacy`. Update it whenever a new outside service gets data. |
| 2 | Terms & conditions | script | `/terms` |
| 3 | Remove frontend secrets | script | Keys live only in Railway Variables. |
| 4 | Enforce HTTPS | script | Railway redirects, and an HSTS header is sent. |
| 5 | Cookie consent banner | script | Not needed: only the sign-in cookie, no tracking. |
| 6 | Meta titles/descriptions | script | |
| 7 | Social preview image | script | `src/web/img/og.jpg` |
| 8 | Favicon | script | |
| 9 | Sitemap and robots.txt | script | Search engines are kept out of `/api/`. |
| 10 | Image alt text | script | |
| 11 | Image compression | by eye | Keep each new image under about 60 KB. |
| 12 | Page load speed check | script | |
| 13 | Color contrast fixes | by eye | Check new screens in all three themes. |
| 14 | Mobile responsiveness | by eye | New screens at 320 and 390 wide: nothing overlaps, nothing slides sideways. |
| 15 | Custom 404 page | script | |
| 16 | Broken link fixes | script | Our own pages only, not outside links. |
| 17 | Form validation | script | One sample form. Every new route needs its own zod check. |
| 18 | Spam protection | by eye | 20 messages a minute per person, 120 changes a minute per connection, 10 sign-in tries. Anything new that sends messages or notifications needs a limit. |
| 19 | Analytics setup | none | Left out on purpose. The owner, 8 December: "keep it free for now". |
| 20 | Single clear CTA | by eye | One main action on each new screen. |

## Extra checks for Maces

Not on the owner's list. Added because Maces handles private chats and wallets.

- Private data needs sign-in, and scripts can't run from other sites (script).
- `npm audit --omit=dev`: read every new warning.
- Private keys and secret phrases in messages are hidden before saving (`src/secrets.test.ts`).
- Adding or removing a wallet, changing where payments land and deleting the account need a recent wallet signature.
- The server checks every transaction before the wallet sees it.
- Prediction trading: off by default, the location check runs in the person's own browser and closes when unsure, orders never pass through our server, and the builder key only signs what `maySign` allows (`src/trading.test.ts`).
- Anything that shows or notifies about a person's trades follows their sharing settings, hidden coins included.

## Known and accepted

- `domutils` (through `telegram`): the warning is about reading very large HTML. Maces never asks that library to read HTML. Fixing it would mean a very old Telegram library.
- `es-toolkit` (through WalletConnect): fixed on 23 December 2026 by pinning a newer version in `package.json`.
