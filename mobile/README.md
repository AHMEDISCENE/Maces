# Maces home widgets

The companions use the Maces Railway origin. They require the matching server and web changes, including migration 039. A PWA installation alone cannot register a native home widget.

## Pairing

1. Star tokens in Explore, then open Settings › Appearance › Home screen widgets in the signed-in web app. Judge mode does not support pairing.
2. Choose up to three starred tokens. Optionally reveal the portfolio and select one followed group. The current theme is copied at pairing.
3. Create the five-minute single-use code. Copy it into Maces Widgets on your phone and tap Connect. Treat it as private. Creating another code immediately replaces the connection for that web session.
4. Add Maces from the system widget picker. On Android resize the widget from a square to a wide row for Watchlist, then make it taller for Overview. On iOS choose small, medium or large. Tap the widget to open Maces.
5. To change the selection or theme, create a new code and reconnect. To use two phones, pair from separate signed-in web sessions.

The small widget shows the balance and estimated 24-hour value change. Medium shows prices, 24-hour changes and available candle charts. Large includes two trending tokens and up to two recent active pins. The portfolio change uses Maces' reconstructed history. Partial price coverage or transfers can affect it. Missing data appears as unavailable or a dash. Data by CoinGecko.

Anyone who can see the screen may see what you enable. Disconnect in the original web session to stop future reads. Signing out or revoking that session also stops access. Clear the companion and remove widgets to clear previously rendered information. A phone may retain a cached display until its next refresh. The companion does not sign anything or accept wallet keys.

## Builds

- Android 8+. Open android/ in Android Studio with SDK 35, JDK 17 and Gradle 8.9, or run gradle :app:assembleDebug in that directory. Use a release signing configuration for distribution.
- iOS 17+. In ios/ run xcodegen generate on macOS. Open MacesWidgets.xcodeproj. Select the same Apple team for the app and extension. Register unique bundle IDs and the matching shared keychain access group for both targets. Build the containing app and run it on the phone. Release artwork and store distribution are separate.

## Verification before release

Use an authorized test environment for the web app and both companion URLs. Run the migration on an isolated database. Check all three sizes with hidden, empty, partially unavailable and populated data. Test refresh after group unfollow, web sign-out, disconnect and re-pair. Confirm phone layouts, large text, stale timestamps, dark appearance and network recovery. Android requests periodic updates every 30 minutes. WidgetKit requests a timeline refresh after 30 minutes. Actual scheduling is controlled by the phone. Snapshots are cached per connection for 15 minutes and read access is checked on each request.

For rollback disable new pairing and snapshot reads by reverting the web and API changes. Leave the additive table in place until a separately approved cleanup. Remove stale widgets from test devices.
