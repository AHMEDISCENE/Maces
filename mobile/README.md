# Maces home widgets

The companions use the Maces Railway origin. They require the matching server and web changes, including migrations 039 through 043. A PWA installation alone cannot register a native home widget.

## Pairing

1. Open Settings › Widgets in the signed-in web app. Judge mode does not support pairing. On Android, download and install the 1.4 test APK from this section to get all eight styles.
2. Search for up to three tokens or pin them directly from token charts. Set their order and period, optionally reveal your balance and select up to three followed chats for Chat calls, five for Chats and enable personal price alerts. Choices save to this web session even before pairing.
3. Create a private five-minute single-use code. Enter it in Maces Widgets and tap Connect. Redeeming another code replaces the previous phone for this session. Use separate sessions for separate phones.
4. On Android, add Overview, Portfolio, Spotlight, Charts, Watchlist, Chat calls, Price alerts or Chats from the companion or system picker. Tap the period on each Spotlight to choose its own token from the shared pins. Android system picker images are samples. Placed widgets follow theme and preference changes on refresh without pairing again.
5. On iOS choose the existing small, medium or large widget.

Chats and Chat calls rotate up to ten active calls per followed chat every five seconds using Android ViewFlipper. Tap the name to open chat or the picture to open the breakdown in the signed-in web app. Price alerts rotates existing personal targets, movement alerts and unmuted pin alerts. Older Android readers receive at most three alerts. Profile photos use Maces avatars or cached photos with an initial as fallback.

Settings > Look > Profile rings sets your viewing preference. Smart prefers a shared portfolio’s estimated 24h change and falls back to calls. Calls uses the latest 50 active calls in the chat, filtered to the profile owner where known. Group pictures use group calls. Portfolio leaves unavailable profiles plain. Existing sharing and hidden-token rules apply. The ring is orange within ±10%, then proportional green or red with a dotted remainder. Tap a photo for separate breakdowns.

Long-press a direct chat or use its options menu to choose Ring preference. Follow default removes the override. Each Android Chats or Chat calls widget can independently follow those preferences or select Calls or Portfolio through its top-right button. Phone displays may remain visible until refresh.

The small iOS widget shows the balance and estimated 24-hour value change. Medium shows prices, 24-hour changes and available candle charts. Large includes two trending tokens and up to two recent active pins. The portfolio change uses Maces' reconstructed history. Partial price coverage or transfers can affect it. Missing data appears as unavailable or a dash. Data by CoinGecko.

Anyone who can see the screen may see what you enable. Disconnect in the original web session to stop future reads. Signing out or revoking that session also stops access. Clear the companion and remove widgets to clear previously rendered information. A phone may retain a cached display until its next refresh. The companion does not sign anything or accept wallet keys.

## Builds

- Android 8+. Open android/ in Android Studio with SDK 35, JDK 17 and Gradle 8.9, or run gradle :app:assembleDebug in that directory. Use a release signing configuration for distribution.
- iOS 17+. In ios/ run xcodegen generate on macOS. Open MacesWidgets.xcodeproj. Select the same Apple team for the app and extension. Register unique bundle IDs and the matching shared keychain access group for both targets. Build the containing app and run it on the phone. Release artwork and store distribution are separate.

## Verification before release

Use an authorized test environment for the web app and both companion URLs. Run the migration on an isolated database. Check all eight Android styles and three iOS sizes with hidden, empty, partially unavailable and populated data. Test refresh after group unfollow, web sign-out, disconnect and re-pair. Confirm phone layouts, large text, stale timestamps, dark appearance and network recovery. Android requests periodic updates every 30 minutes. WidgetKit requests a timeline refresh after 30 minutes. Actual scheduling is controlled by the phone. Snapshots are cached per connection for 15 minutes and read access is checked on each request.

For rollback disable new pairing and snapshot reads by reverting the web and API changes. Leave the additive table in place until a separately approved cleanup. Remove stale widgets from test devices.
