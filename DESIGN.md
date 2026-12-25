---
name: Maces
description: Lock in with your pals without leaving your chats to check apes.
colors:
  harbour-navy: "#173b56"
  send-teal: "#087f76"
  glacier-mint: "#bfe4ea"
  blue-hour-mist: "#e8eff5"
  paper-panel: "#fafcff"
  surface-white: "#ffffff"
  tide-tint: "#deeaf2"
  chat-theirs: "#e6edf6"
  chat-mine: "#c6e5ea"
  ink: "#20251f"
  ink-navy: "#173b56"
  slate-muted: "#536a7b"
  hairline: "#d6dee8"
  divider: "#ebede7"
  risk-danger: "#ab3333"
  risk-danger-bg: "#fbe6e1"
  risk-caution: "#846019"
  risk-caution-bg: "#fbf0d7"
  risk-ok: "#40533f"
  risk-ok-bg: "#e3efe4"
  pistachio-bg: "#f1f4eb"
  pistachio-tint: "#e6eddc"
  pistachio-accent: "#cde7a2"
  pistachio-ink: "#232b21"
  after-hours-bg: "#0a1024"
  after-hours-surface: "#14213a"
  after-hours-tint: "#243653"
  after-hours-accent: "#a9c4ed"
  after-hours-ink: "#eff4fb"
  after-hours-muted: "#bbccdd"
typography:
  display:
    fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "43px"
    fontWeight: 700
    lineHeight: 1.2
  headline:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "34px"
    fontWeight: 700
    lineHeight: 1.2
  title:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
  body:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.4
  body-sm:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
  label:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    letterSpacing: "0.06em"
  data:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    fontFeature: "\"tnum\" 1, \"cv11\" 1"
rounded:
  sm: "8px"
  md: "14px"
  field: "26px"
  panel: "18px"
  sheet: "22px"
  full: "999px"
spacing:
  xxs: "4px"
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.harbour-navy}"
    textColor: "{colors.surface-white}"
    rounded: "{rounded.sm}"
    padding: "7px 12px"
  button-secondary:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "7px 12px"
  button-send:
    backgroundColor: "{colors.send-teal}"
    textColor: "{colors.surface-white}"
    rounded: "{rounded.full}"
    size: "50px"
  chat-field:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.ink-navy}"
    rounded: "{rounded.field}"
    height: "52px"
  tab-active:
    backgroundColor: "{colors.glacier-mint}"
    textColor: "{colors.ink-navy}"
    rounded: "{rounded.md}"
    height: "40px"
  message-theirs:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.ink-navy}"
    rounded: "{rounded.md}"
    padding: "10px 14px 16px 12px"
  message-mine:
    backgroundColor: "{colors.tide-tint}"
    textColor: "{colors.ink-navy}"
    rounded: "{rounded.md}"
    padding: "10px 14px 16px 12px"
  risk-badge-danger:
    backgroundColor: "{colors.risk-danger-bg}"
    textColor: "{colors.risk-danger}"
    rounded: "{rounded.sm}"
    padding: "5px 10px"
  risk-badge-caution:
    backgroundColor: "{colors.risk-caution-bg}"
    textColor: "{colors.risk-caution}"
    rounded: "{rounded.sm}"
    padding: "5px 10px"
  risk-badge-ok:
    backgroundColor: "{colors.risk-ok-bg}"
    textColor: "{colors.risk-ok}"
    rounded: "{rounded.sm}"
    padding: "5px 10px"
---

# Design System: Maces

## Overview

**Creative North Star: "The Group Chat Desk"**

Maces is a calm desk set up beside the group chat. It borrows the softness of a messaging app (rounded bubbles, pill fields, friendly avatars) so it feels like part of the conversation, then turns precise wherever money and risk appear: tabular numbers, exact prices with their source and time, and risk in plain words.

Density is moderate. Desktop is a three-part workspace (chats, conversation, group data) with a draggable splitter; phones get one screen at a time with a floating navigation bar. Surfaces are flat and tinted at rest; only things that float above the page cast a shadow. Colour carries meaning: navy and teal for actions, mint for "you are here", and red and amber only for risk.

Three themes share one structure: **Blue Hour** (default, cool daylight), **Pistachio** (soft green daylight) and **After Hours** (deep night gradient). A theme swaps colours, never layout.

**Key Characteristics:**
- Soft, tactile containers; precise, tabular data inside them.
- Flat tinted surfaces; shadows only on floating elements.
- Red and amber are reserved for risk.
- Inter throughout, one family for everything.
- Same structure in all three themes.

## Colors

A cool, low-saturation base with one confident navy, one action teal and a strictly reserved risk palette.

### Primary
- **Harbour Navy**: primary buttons on desktop, selected chat row, the ink of phone screens. The brand's anchor.
- **Send Teal**: the send button, quote and pin accents, focus rings, text selection and the caret. The one "do it now" colour.
- **Glacier Mint**: the active tab and "you are here" highlights in Blue Hour (Pistachio uses its green accent, After Hours its periwinkle).

### Neutral
- **Blue Hour Mist**: page background.
- **Paper Panel** and **Surface White**: panels, cards, chat bubbles from others, the chat field.
- **Tide Tint**: your own bubbles, quote previews, secondary card fills, pills.
- **Ink** and **Slate Muted**: body text and secondary text.
- **Hairline** and **Divider**: 1px borders and inset dividers.

### Risk
- **Risk Danger**, **Risk Caution**, **Risk OK**, each with its own light background, used for badges, notices and risk rows.

### Named Rules
**The Risk Owns Red Rule.** Use red and amber for risk and errors. In performance views, red also marks losses. Profile rings use orange within ±10%, green above and red below that range. Never for decoration, brand accents or price drops alone; a falling price uses a red tone only inside the price-change chip and on price charts: the token chart line and the mini price charts follow price direction (up green, falling red), and a chart's call markers and alert lines never use red or amber. Trade direction is not risk: Long is the up green with an up arrow, Short is Harbour Navy with a down arrow, in buttons, pills, chart pins and lists. A liquidation price is risk and stays red.

**The Unknown Is Not Green Rule.** A token with missing or unchecked data never gets the OK colour. It shows as unknown or Caution with a plain reason.

**The Theme Swaps Colour Only Rule.** Pistachio and After Hours redefine the same roles (background, surface, tint, accent, ink, muted, danger); components never branch on theme for layout.

## Typography

**Display Font:** Inter (with ui-sans-serif, system-ui fallback)
**Body Font:** Inter
**Label/Mono Font:** Inter for labels; system monospace only for contract addresses.

**Character:** One sturdy, neutral family that reads like a messaging app at small sizes and like a trading terminal in numbers. Tabular figures are always on.

### Hierarchy
- **Display** (phone "Chats" heading): bold, the brand's voice.
- **Logo:** the MACES. wordmark is a traced vector (`#maces-logo` in app.html), never typed text. Same ink colour as the old typed title in every theme; 34px tall on desktop, 26px on phones.
- **Headline** (desktop chat title, "Group overview"): bold, single line, truncates.
- **Title** (phone chat title, card headings, big prices): bold.
- **Body** (messages, chat field): regular, comfortable reading in bubbles.
- **Body small** (meta, previews, timestamps): regular, muted.
- **Label** (section labels, risk badges): bold, sometimes uppercase with wide tracking.
- **Data** (prices, PnL, stats): bold with tabular numerals so columns line up.

### Named Rules
**The Tabular Money Rule.** Every price, percentage and amount uses tabular figures and shows its unit ($, %, token symbol).

## Layout

Desktop: three columns (followed chats about 248px, conversation about 520px and resizable, group data fills the rest), swappable so data can sit in the centre. Below 1100px the columns stack. At 640px and under, the app becomes phone screens: chat list, then a thread with Conversation and Group overview tabs, plus a floating bottom navigation that hides inside a thread. Spacing steps are 4, 6, 8, 12, 16 and 24px; 12px is the default gap. The page resizes for the on-screen keyboard so the chat field stays visible.

## Elevation & Depth

Mostly flat. Cards, bubbles and panels separate by tint, not shadow. Shadows are reserved for elements that float above the page: the floating navigation and its search button, pinned-call cards, pop-up menus, the market drawer, phone sheets, toasts, and the sticky action bar at the foot of a token page (rounded 22px top corners, an upward two-layer shadow and a short fade where content slides under it). Panels that open inside that bar are flat tinted cards (18px corners, a hairline inset outline). Every shadow has a vertical offset and a soft blur in navy-tinted black, never a hard or zero-offset halo.

### Named Rules
**The Only Floaters Cast Shadows Rule.** If it scrolls with the page, it is flat. If it hovers over the page, it gets one soft, offset shadow.

## Shapes

Soft and rounded, scaled to size: small controls and badges about 6px, cards about 9 to 12px, message bubbles and phone cards about 18px, the navigation bar and chat field as full pills, avatars and the send button as circles. Dividers are inset (they stop short of the edges). No side bars down one edge of a box; emphasis uses a tint, a full border or a leading icon.

## Components

### Buttons
- **Shape:** gently rounded (6px) on desktop; full pills or circles for phone actions.
- **Primary:** Harbour Navy with white bold text.
- **Secondary:** white with a hairline border.
- **Send:** a 50px Send Teal circle with a paper-plane icon, beside the chat field; the microphone gives way to Send when composing a message.
- **Hover / Focus / Active:** a slight brighten on hover, a 2px Send Teal focus ring for keyboards only, a small scale-down on press.

### Chat field
- **Style:** a white pill (52px tall) with an emoji button on the left and an attach button on the right; quotes show as a tinted preview inside the top of the field with a remove button.
- **Focus:** a soft 2px accent ring around the whole field.

### Navigation
- **Phone:** a floating, frosted-glass pill with four icon tabs (Chats, Swap, Trade, Overview), and a round search button in the same row, 8px away; the pair stays centred as one group. One highlight glides to the chosen tab, which widens to show its name for about two seconds, then shrinks back. Hidden inside a thread.
- **Phone sheets:** every panel slides up as a sheet with a grab handle; pull it down to close (past a quarter of its height, or a flick).
- **Desktop:** the left column of followed chats; the selected chat is filled Harbour Navy.

### Message bubbles
- **Theirs:** white; **yours:** Tide Tint, right-aligned; **Maces notices:** the risk background colour, visible only to you. Each has avatar, name, time and body; quoted calls render as a tinted, tappable quote with a pin icon.

### Pinned-call stack (signature)
A stack of cards above the thread on phones. Each card shows the call, its result since the call, who made it and the entry price. Swipe the top card up and the cards behind step forward one by one; tap a card for "Open in Market" and "Quote in chat"; fold the stack into a small pill.

### Leveraged trading (Jupiter Perps)
- **Trade panel:** Long / Short as a full-width segmented control with arrows, amount and pay token, a leverage slider with quick picks, warnings above 5x (caution) and above 20x (danger with a required tick), optional take profit and stop loss, and a quote grid (size, entry, liquidation in risk red, fees).
- **Direction pill:** arrow plus word plus leverage, e.g. "▲ Long 4.8x"; Long on the up-green tint, Short on a navy tint. Friends see only market, side, leverage and percent.

### Risk badge
- **Style:** small rounded label in the risk colour on its light background, with the level name (OK, Caution, Danger) and always a plain reason nearby.

## Do's and Don'ts

### Do:
- **Do** use red and amber for risk and errors, with the performance exceptions above.
- **Do** show every price with its source and how long ago it was fetched.
- **Do** use drawn line icons (2px stroke) for actions; emoji belong in message content only.
- **Do** show how a called coin is doing with its own small graph beside the live price, starting at the moment of the call: green and rising, red and falling, flat and grey when the price is unknown. No "when posted" or "at entry" words, and the coin's name once.
- **Do** give everything that opens a way in and a way out. Phone sheets slide up and back down. On a computer, Market and Explore unfold out of the button you pressed and fold back into it, cards grow slightly from the tap, and Settings slides in from its edge. Phone pages (chats, chat, overview) move sideways in their order. Closing is quicker than opening (about 0.2s against 0.3s), a closing panel ignores taps at once, and nothing ever waits for an animation.
- **Do** keep prediction lists useful: nothing decided, finished, already playing, closing within the hour or barely traded. Group by topic, matches by league, Ending soon by day, and fold the same question for other days under one row.
- **Do** dim evenly behind a card, over the whole area it covers, with a soft dark tint. Never a pale wash over half the screen.
- **Do** keep the Market size people chose. Tokens, Perps and Predictions each work full screen and in the side panel, each with search; only the Compact switch moves between the two.
- **Do** keep motion short (about 0.2 to 0.36s), ease-out with no bounce, and respect reduced-motion settings. Three authored moments are longer on purpose: the phone nav's label glide (0.6s), the theme switch (a circle that grows from the pressed button over about 0.6s), and each theme icon's entrance (sun rises, glass tips, moon swings, with a small overshoot). The chat scroll thumb grows with scroll speed and fades when still.
- **Do** let a number roll only when it really changed: up when it rises, down when it falls, back to plain text at rest (`roll`). Lists slide to a new order (`glide`, rank numbers stay put), lines bend into their new shape (`morph`), and lines that matter equally may take turns (`turns`). Nothing moves between refreshes to look busy, and reduced motion gets plain numbers.
- **Do** keep some things still: chat messages, everything on a Review, Sign or Confirm screen, and every warning. Warnings never take turns. If the price moves while someone is checking an order, say "The price moved", give the new figure and offer "Use new price".
- **Do** give the two sides of a match navy and `--team2` teal, each with its name or badge letters beside it. Never green and red.
- **Do** show open trades with a bar from liquidation to take profit, and an amber note when the price is as close as the liquidation alert's own rule (`nearLiq`).
- **Do** label all demo and design data as sample data.

### Don't:
- **Don't** use a cross, circled or plain, anywhere in the interface (owner's rule). Closing is `tuck()`: the sheet's grab handle bent the way the panel folds, down for sheets and cards, sideways for a panel on the edge, up for the search bar. Clearing a text field is `wipe`, taking a step or a chip away is `minus`, deleting something saved is `trash`, closing a trade is `exit`. `src/web/no-cross.test.ts` checks it.
- **Don't** show missing data as OK or green.
- **Don't** add shadows to flat, in-page cards.
- **Don't** put a coloured bar down one side of a box.
- **Don't** use emoji or text symbols as UI icons.
- **Don't** change layout between themes; only colours change.
- **Telegram colours.** While the chat list shows Telegram, each theme swaps to a Telegram sky: Blue Hour to a clear afternoon blue, Pistachio to dusk plum, After Hours to astronomical dawn. Colour only, same layout; red and amber still mean risk. The switch reuses the theme's growing circle from the pressed button, and its icons have their own entrance (the plane flies in; the WhatsApp bubble pops and its handset rings).

## Coins and their chain

- A coin always shows its own picture, with its chain as a small round badge on the bottom right corner, like an "online" dot. Use `tokenIcon()` (perps: `perpIcon()`); never put a loose chain logo beside a coin's name.
- A loose chain logo is only for the chain itself: chain menus, settings, wallets.
- A coin nobody publishes a picture for keeps the coloured letter, with the badge.

## Predictions

- Odds are a navy bar on a neutral track, never green and red: Yes and No are answers, not good and bad. Green and red are only for odds that moved your way or not, and for Right and Wrong.
- Big figure first (64%), then what it is a chance of. Both sides always add up to 100.
- "Odds moved their way" and "Right" are never merged into one number.
- Buying: prices in cents on the two sides (Yes 64¢, No 36¢), navy or plain, never green and red. While trading is off they are greyed with a small lock, stay readable, and tapping one says how to turn it on.
- A buy always shows what you get if you win, the most you can lose, the fee, and the price it stops at.
- Polymarket's logo appears once per card or list, small, next to its name.

## Words on screen (owner's rules)

- Delete filler. Keep important text: money, fees, limits, risk, privacy, security steps, and what a tap will do (owner).
- Plain words customers know, one word per idea everywhere. No tech words or code details.
- Helpful extras go in an info dot, not on the page. Risk and money warnings stay where they are.
- Each fact shows once per page.
- A form field has one label. A second line only for an error.
- Literal copy: no slogans, cute headings or "X, not Y".
- Buttons name the exact action.
- No small label above a heading, no "01, 02", no all caps.
- No dots or bars between words. `el(..., { text: "a · b" })` and `facts()` turn " · " into space on screen. Text posted to a chat keeps it, because quote cards read it.
