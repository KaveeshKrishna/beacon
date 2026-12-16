# Android App

The Android client is a native Kotlin app built with Jetpack Compose. It holds no account password: pairing exchanges a one-use code for a per-device bearer token, and every request is scoped to that device. An optional account link is approved in the browser and yields a separate, narrow mobile token for the Find My screen and Tier 1 MFA recovery.

- **Package:** `dev.beacon.app` (debug: `dev.beacon.app.debug`)
- **Minimum Android:** 8.0 (API 26)
- **Target / compile SDK:** 36
- **Stack:** Kotlin 2.2.21, AGP 8.13.2, Gradle 8.14.3, Compose BOM 2025.12.01, WorkManager 2.10.5
- **Size:** the minified release APK is roughly 24 MB with MapLibre's `arm64-v8a` and `armeabi-v7a` native libraries; the universal debug APK is roughly 68 MB

---

## 1. Build

### Requirements

- JDK 17 (`JAVA_HOME` set)
- Android SDK Platform 36 and Build Tools
- Android Studio, or command-line tools with `ANDROID_HOME` set

`android/local.properties` (git-ignored) can point Gradle at the SDK:

```properties
sdk.dir=/path/to/Android/Sdk
```

### Debug

```bash
cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

On Windows use `gradlew.bat`. The debug build has an `applicationId` suffix, so it can coexist with a release install. It is not covered by `FLAG_SECURE`, which makes screenshots possible during development.

### Screenshot harness

Debug builds include a fake-data screenshot entry point, `dev.beacon.app.ScreenshotActivity`. It renders the real screens without pairing a device or contacting a server, which keeps account data and coordinates out of captured images. It is compiled only into the debug variant. After installing the debug APK:

```bash
adb shell am start -n dev.beacon.app.debug/dev.beacon.app.ScreenshotActivity \
  --es screen protection

# screen values: home, protection, update, account, direction, geofence
```

Use the normal Android screenshot shortcut or `adb shell screencap -p /sdcard/shot.png`. The `home` and `protection` values render the same screen; scroll to the section you need. The `update` value shows the persistent check-result status and the update card. This harness is for development only; it does not run in release builds.

### Release

A release build is minified with R8 and resource shrinking enabled. Signing is optional and read from `android/keystore.properties`:

```properties
storeFile=../beacon-release.jks
storePassword=...
keyAlias=beacon
keyPassword=...
```

With that file present:

```bash
cd android
./gradlew assembleRelease -PbeaconBaseUrl=https://beacon.example.com
# app/build/outputs/apk/release/app-release.apk
```

Without it, Gradle produces `app-release-unsigned.apk`. That file builds and can be inspected, but it cannot be installed or distributed. See [DEPLOYMENT.md](DEPLOYMENT.md#5-build-and-publish-the-android-app) for keystore creation and verification.

Release builds include only `arm64-v8a` and `armeabi-v7a`; x86/x86_64 are omitted because MapLibre's native library would more than double the APK for emulator-only targets. Debug builds keep all four ABIs so an x86_64 emulator can run them.

### Server address

Resolution order, highest first:

1. The server field on the pairing screen.
2. `-PbeaconBaseUrl=https://your-host` at build time.
3. The default, `https://beacon.example.com`.

The URL must be HTTPS, must have a host, and must not contain user info, a query, or a fragment. HTTP is not accepted, even in debug. The app has no cleartext exception and trusts only system CAs.

### Pairing link

The dashboard generates a QR code and a link:

```
beacon://pair?server=https://beacon.example.com&code=ABCD1234
```

Scanning the QR with a generic camera app opens the pairing screen with both values prefilled. The code remains single-use and expires after 10 minutes.

A reinstalled app should use **Reconnect this phone** instead. The browser signs in, confirms which linked device this phone is, and returns through `beacon://reconnected`. The app keeps the existing device row, so history and geofences survive and tracking restarts immediately.

---

## 2. First run

1. **Pair or reconnect.** Enter the eight-character code from the dashboard, or tap **Reconnect this phone** after a reinstall and approve it in the browser. Device name defaults to the manufacturer and model and can be edited.
2. **Grant location.** Fine or coarse location is required for any tracking. Background location ("Allow all the time") is required for periodic work while the app is closed.
3. **Allow notifications.** Android 13+ asks explicitly. Without it, command, alarm, and photo notices are hidden. Android also hides foreground-service notices from the notification drawer, but the service still runs and appears under **Active apps**.
4. **Optional: SMS fallback.** Grant `SEND_SMS` only if you configure a fallback number in the dashboard. SMS is a last resort and costs carrier rates.
5. **Optional: ignore battery optimizations.** This is the single largest reliability improvement on Xiaomi, Samsung, OnePlus, and other aggressive OEM builds.
6. **Optional: device admin.** Needed only for remote screen lock. It grants the `force-lock` policy and nothing else.

The home screen shows a protection checklist. Items are advisory, not gates; tracking still runs with partial permissions, within Android's limits.

---

## 3. How tracking works

### Baseline: WorkManager

A unique periodic worker syncs on a profile-controlled cadence (with WorkManager flex clamped to `interval / 4` between `5` and `15` minutes):

| Profile | Interval | Flex | Typical use |
| --- | --- | --- | --- |
| `low` | 60 min | 15 min | Battery priority |
| `balanced` (default) | 30 min | 7 min | Normal |
| `high` | 15 min | 5 min | Active recovery |

WorkManager is inexact. Doze, App Standby, and OEM task killers can delay a run by hours. A failed attempt uses exponential backoff starting at 30 seconds; when a periodic check-in wakes up with no internet connection, it hands off a single `NetworkType.CONNECTED`-constrained `OneTimeWorkRequest` instead of spinning offline retries so connectivity recovery flushes immediately even if the process was killed. When a scheduled periodic worker has no new location point (for example when location is unavailable or identical to the last cached fix), it still sends a lightweight heartbeat as long as at least 5 minutes have elapsed since the previous telemetry contact, preventing silent skips. On server-side adaptive offline alerts (`offlineAlertMode: "adaptive"`), the threshold scales to `max(configured, expectedInterval * 2 + 15)` (`135` minutes for a 60-minute inside-geofence interval) so normal WorkManager flex and Doze delays do not trigger false quiet-device emails.

A heartbeat is only sent separately (at most every 25 minutes on non-periodic triggers, or explicitly on `SYNC_NOW` / manual **Sync now**) when no location batch was just uploaded: every successful `POST /api/device/locations` upload already updates battery level, charging state, network type, SIM state, app/Android version, and any newly refreshed `fcmToken`, cutting background requests roughly in half.

When FCM push is configured (`FcmBridge` + `BeaconMessagingService`), dashboard commands wake the device within seconds via expedited `BeaconWorker` runs, device settings/geofence edits trigger lightweight `commandOnly` `config_sync` refreshes without waking GPS, and `BeaconControlWorker` scales back to a 12-hour safety check. Both the Device info card and Lost Screen show `Push wakeups` as `Active (FCM)` or `Fallback poll`. Without FCM, `BeaconControlWorker` polls commands at 30 minutes (`60` minutes on the `low` profile), and checks `config.mobileSessionActive` returned in regular sync responses instead of making extra polling requests.

### Lost mode: foreground service

Enabling lost mode starts a location foreground service with the notification Android requires. While it runs:

- GPS and network fixes are requested every 30 seconds with a 20 m displacement filter.
- Each accepted fix triggers an immediate sync, rate-limited to one attempt per 30 seconds (`LIVE_GAP_MS`).
- Commands are polled every 2 minutes.
- The service is `START_STICKY` and restarts after process death where Android allows it.
- The service stops itself if the device is unpaired, revoked, or lost mode is switched off.

Android 12+ restricts starting a foreground service from the background. If the start is refused, the command is acknowledged as `failed` with an explanation, and periodic tracking continues. Opening the app gives Android the foreground context it requires.

The notification is an indicator, not the tracking engine. On Android 13+, denying `POST_NOTIFICATIONS` hides it from the drawer but does not stop the foreground service. On Android 14+, the owner can dismiss even an ongoing foreground-service notification; tracking continues. Beacon has no notification-deleted callback and no re-post loop. The notification returns the next time the service calls `startForeground()` or refreshes it — on service start, a cadence or mode change, app launch, reboot, or a command-triggered reschedule.

The Android 13+ **Active apps → Stop** action is different: it kills the entire app, not just the service. WorkManager jobs still run at their scheduled time, so a later worker can restart tracking if the mode requires it. Settings force-stop blocks work and boot receivers until the app is opened manually.

The app does **not** request `SCHEDULE_EXACT_ALARM` or hold an indefinite wake lock. It does attempt to restart lost mode after boot, but Android may refuse a foreground-service start from the background; periodic work remains the fallback. These choices trade a small amount of punctuality for store-policy and battery sanity.

### Check-in interval, stationary step-down, and geofences

The app offers Automatic, or a fixed interval of 1, 2, 5, 10, 15, 30, 60, or 120 minutes. Fixed intervals or active under-15-minute schedules run through `TrackingService`, and longer intervals run through WorkManager. During non-lost sub-15-minute cadences (for example, 5 minutes outside a geofence), `TrackingService` avoids 24/7 continuous raw `GPS_PROVIDER` listeners in favor of batched balanced Fused updates (`Priority.PRIORITY_BALANCED_POWER_ACCURACY`), and `StationaryMath` detects stillness (`>= 2` fixes within `35 m` over `>= 3 min` while unplugged) to slow live check-ins to 20 minutes and suspend location listeners until `Sensor.TYPE_SIGNIFICANT_MOTION` fires (`Motion` / `Check-in` status appears in the Home card). The full `30 s` `GPS_PROVIDER` + `NETWORK_PROVIDER` listener loop runs only in Lost Mode. Each uploaded location batch and heartbeat reports the active `cadence` snapshot to the server so dashboard presence and offline alerts adapt automatically to 60-minute indoor or 20-minute stationary schedules.

Automatic follows the dashboard profile and, when the server has geofences for this device, adapts to the phone's last fix:

| Profile | Inside a fence | Outside every fence |
| --- | --- | --- |
| `low` | 60 min | 30 min |
| `balanced` | 60 min | 15 min |
| `high` | 30 min | 15 min |

The check-in card exposes separate **inside fences** and **outside fences** values. Each can **Follow profile** or use a device-local override of 1, 2, 5, 10, 15, 30, 60, or 120 minutes. The overrides apply only in Automatic mode when at least one fence exists, and each is used only in its own geofence state. They never change a fixed check-in interval. The card shows the actual inside and outside values currently in effect, so the schedule is visible rather than implied.

Fences can be created from the dashboard or drawn in the app: **Geofences → Add**. The editor is a full-screen map. Tap the map to move the centre, drag the orange radius handle, or use the slider and presets (50 m–5 km). It creates the fence through `POST /api/device/geofences` using the device token. The token is scoped to one device, so the app can only list, create, and delete its own fences. The server still performs enter/exit evaluation and notifications on ingest; the app's copy of the geometry also decides the next check-in. Both editors recommend a 150–250 m radius for a home because indoor fixes wander.

**Instant fence alerts** (on by default) no longer keep a 24/7 location foreground service running. Instead:

- When Google Play Services are available, `GeofenceMonitor` registers OS-level circular regions (`GeofencingClient`) whose `GeofenceTransitionReceiver` triggers a verification sync when boundaries are crossed.
- Regardless of Play Services (including de-Googled builds), hardware `Sensor.TYPE_SIGNIFICANT_MOTION` (`SignificantMotionWatcher`) and Wi-Fi connectivity changes (`NetworkCallback` in `BeaconApplication`) trigger debounced edge checks.
- Whenever a fix produces a `PENDING` boundary crossing, Beacon schedules one quick `WorkManager` verification fix ~25 seconds later (`> 20 s` confirmation gap) so real arrivals/departures alert promptly without draining the battery while stationary.
- Whenever any fix moves the confirmed inside/outside state and changes the active check-in interval, `SyncEngine` immediately reschedules WorkManager / `TrackingService` to match (capturing the pre-sync interval before `observeGeofence` updates local fence state).

Each fix runs the exact same state machine as the server: a `40–350 m` accuracy gate (`min(350, max(40, radius * 0.45))`), a `1.15σ` deadband around the radius (`min(max(acc * 1.15, 30), radius * 0.35)`), two consecutive consistent readings at least `20 s` apart (with no single-fix `deep` bypass), and a monotonic fix watermark. Only a confirmed crossing alerts; coarse `NETWORK_PROVIDER` updates never override recent accurate GPS fixes, and stale `lastKnownLocation` fixes older than 15 minutes (`2` minutes for high accuracy) are ignored. New or changed fence geometry resets the baseline cleanly.

**Instant fence alerts vs. web dashboard Notify on enter / exit:** turning **Instant fence alerts** off on the phone does **not** disable geofence email notifications. It only disables the phone's fast OS/motion/Wi-Fi boundary wake-ups so crossings are detected on regular check-ins instead. Whether an email is actually sent is governed exclusively on the server by **Settings → Notifications → Geofence transitions** and each fence's **Notify on enter** / **Notify on exit** switches in the web dashboard. Fence alerts with the watcher on are faster, not guaranteed instant (Android can delay background workers or indoor fixes may stay stale).

### Linked account, Find My, and recovery

An optional account link lets one phone see the other devices on the same Beacon account and perform a Tier 1 recovery if the authenticator is lost. The link is separate from device pairing:

- The device token keeps reporting this phone's location. It is never widened to account scope.
- The account link adds a second, narrow mobile session with `devices:read account:recover`. It cannot issue commands or change settings.
- While the device row is marked lost, the server rejects mobile authentication and refresh with `403 device_lost`. The phone cannot read sibling devices or use recovery. The app also clears any sibling list and direction data when lost mode turns on. Tracking continues through the separate device token.

**Linking.** Tap **Account → Link this phone**. The app generates a PKCE verifier, its S256 challenge, and a random `state`, then opens the browser at `/app/link-device`. The owner signs in, checks the device name, and approves. The browser returns through `beacon://account-linked?code=...&state=...`. Before exchanging the code the app compares `state` in constant time; a callback with the wrong state is ignored, so a malicious app that guesses the custom scheme cannot attach its own code. The verifier never leaves the phone. The link code is single-use and expires after five minutes.

**Reconnecting after reinstall.** A fresh install has no token and no mobile session, but the phone's install fingerprint is stable. Tap **Reconnect this phone**, enter the server, and the app opens `/app/reconnect` with a PKCE challenge, `state`, and the install hash. The signed-in owner confirms the matching linked device. The browser returns a 10-minute, single-use code through `beacon://reconnected`; the app verifies `state` and install hash, rotates the device token, and receives a fresh mobile session. Tracking is scheduled again immediately, and Find My works without a second browser approval. The row is reused, so history and geofences are not lost and no duplicate device appears.

**Linked phones.** The account screen lists every active device on the account with its presence, battery, and latest fix. Selecting another device shows:

- a dual-pin MapLibre overview showing both phones (re-framing when your own origin moves `> 0.001°`) and the dashed straight-line bearing;
- `straight-line` distance and cardinal direction computed non-blockingly using Fused + platform `rememberLiveOrigin` (`180 s` GPS dominance window, automatic 10-minute origin expiry, cadence-aware `staleAfterMinutes` staleness check) and 15-second auto-refreshes;
- a 3D tilt-compensated compass dial (using `CompassMath` with `ROTATION_VECTOR`, `GEOMAGNETIC_ROTATION_VECTOR`, or accelerometer + magnetometer fallback) plus calibration warnings when magnetic accuracy drops;
- age, accuracy, provider, and mocked-location warnings;
- buttons for **Direction** and **Maps** (a `geo:` handoff with an OpenStreetMap fallback for turn-by-turn road routes).

The bearing is calculated from true north and corrected with the local magnetic declination. Without a magnetometer the arrow still points to true north; the screen tells the owner to hold the top of the phone north. This is not a walking route, indoor direction, or a replacement for maps.

**Recovery.** A linked phone becomes eligible to reset MFA after **seven continuous days** of linking. Recovery requires:

1. A biometric prompt using `BIOMETRIC_STRONG` on the phone.
2. The account password, verified again by the server.
3. Typing `RESET` in the confirmation dialog.

The server then removes the authenticator and recovery codes, requires a new factor enrollment on the next web sign-in, revokes every web session and every other linked phone, and emails the owner. The phone that performed the reset stays linked. This is **MFA reset only**: it does not change the password, and a brand-new link cannot use it. A phone that was linked for less than seven days shows the remaining days instead.

Unlinking clears the local access and refresh tokens first, then makes a best-effort server logout with a fresh token. If the server is unreachable, the phone still forgets the link; the owner can revoke the stale row under **Settings → Security → Linked phones**.

### SIM removal

`SimStateReceiver` listens for `ACTION_SIM_STATE_CHANGED`. When a usable SIM transitions to absent it triggers an immediate sync attempt, so the last fix has the best chance of uploading over Wi-Fi, a hotspot, or an eSIM before the phone goes dark.

**Lock on SIM removal** is opt-in and requires device admin. When enabled, the same transition calls `DevicePolicyManager.lockNow()`, putting the encrypted app data behind the owner's PIN. It cannot prevent the tray from being opened, erase the phone, or stop a thief who leaves the SIM in place and keeps the screen unlocked. Android has no API that lets a normal app prevent SIM removal.

### Boot and updates

`BootReceiver` listens for `BOOT_COMPLETED` and `MY_PACKAGE_REPLACED`, re-schedules periodic work, and attempts to restart lost mode if it was active. Android may refuse the foreground-service start; periodic work remains the fallback. The app does not start before the user unlocks the device for the first time after a reboot, because credential-encrypted storage is unavailable.

### In-app updates

The app asks its paired server for `/api/app/update` at most once every 12 hours, and whenever the owner taps **Check for updates**. Automatic checks never show a snackbar or scroll the screen. A manual check always leaves its result directly under the button — update available, already up to date, the server does not publish Android updates, or the error — and the status stays visible until the next check. If a build is available, the update card is scrolled into view and a snackbar repeats the offer, so the result cannot be mistaken for nothing happening. The server advertises the latest build from `BEACON_ANDROID_UPDATE_MANIFEST_URL` (a GitHub `releases/latest` response) or from the explicit `BEACON_ANDROID_VERSION`, `BEACON_ANDROID_APK_URL`, and `BEACON_ANDROID_APK_SHA256` variables. A self-hosted server that sets none of these returns `enabled: false`, and the app says so explicitly.

A downloaded APK is accepted only when:

- the URL uses HTTPS (redirects are followed only to other HTTPS URLs),
- the file's SHA-256 matches the advertised checksum,
- the package name and version name match,
- the signing certificate matches the installed app's certificate.

The app then hands the verified bytes to a `PackageInstaller` session and `UpdateInstallReceiver` opens Android's confirmation dialog when the session requests it. It deliberately does not use an implicit `ACTION_VIEW` + `FileProvider` handoff, so the installer never depends on a granted content URI. Android always shows its own confirmation; a sideloaded app cannot install an update silently unless it is a Device Owner or distributed through Play. If **Allow installing unknown apps** is off, tapping **Install update** opens that settings page and the app retries automatically when the owner returns after granting it. Installer failures appear in the update card and on the **App updates** notification channel instead of failing silently. The update card also states that Android requires confirmation, so an install is never expected to happen without one. Configure the update variables on the server; nothing about the update channel is embedded in the APK, so every self-hoster controls their own. Builds before 0.1.8 used an implicit `ACTION_VIEW` handoff, which could fail on newer Android releases; 0.1.8 and later hand the APK to a `PackageInstaller` session and install in place. The build that first added update checks (0.1.2) had to be installed manually.

### Location quality

When Play Services are available, the sampler first queries `FusedLocationProviderClient` (`9 s` balanced / `14 s` high accuracy), skipping cold GPS starts on routine unplugged fixes when battery is `<= 15%`. When Play Services are unavailable or return no usable fix, the platform sampler tries a balanced network check-in for up to `6 s`, only starting platform GPS for up to `8 s` when no acceptable network fix arrived (and ignoring coarse `> 45 m` network fixes for 3 minutes after an accurate `<= 30 m` GPS fix). High-accuracy sampling (`LOCATE_NOW`, lost mode, `FENCE_VERIFY`, or the fence editor) waits up to `22 s` for a `35 m` fix, while geofence candidate verifications bypass the 5-minute `lastKnown` cache so the confirmation reading is fresh. Mock locations are reported as `isMocked`; the server records the flag but cannot prove a fix is genuine.

---

## 4. Offline queue

Locations are written to a local SQLite database before any network call.

- Payloads are encrypted individually with an Android Keystore AES-GCM key before insertion.
- The queue holds at most 5,000 points; the oldest are pruned first.
- Uploads are ordered by `recorded_at`, up to 200 points per request; one sync run flushes up to five batches.
- A point is deleted only after the server accepts the batch.
- Failed batches increment an attempt counter and store a truncated error for diagnostics.
- `400`, `413`, `415`, and `422` are permanent for that batch: the rows are deleted with the server's reason recorded, and newer points continue uploading. `408`, `429`, `5xx`, and network failures stay queued.
- A fix with the same timestamp, coordinates, and accuracy as the last enqueued fix is not queued again, which avoids filling the queue from repeated `lastKnownLocation` results.
- Undecryptable or corrupt rows are deleted rather than retried forever.
- The queue and the Keystore key are cleared on unpair or revocation.

Each point carries a client-generated UUID. The server has a unique `(device_id, client_point_id)` constraint, so a retry after a lost response does not duplicate history.

The last known location remains visible in the dashboard while it is inside the retention window. It is not hidden merely because the device is offline.

---

## 5. Commands

Commands arrive in the response to a location sync or heartbeat, within ~2 seconds when Firebase Spark FCM push is configured, from the lost-mode two-minute poll, or from `BeaconControlWorker` (every `12` hours safety poll with FCM synced; otherwise `30` minutes on `balanced`/`high` and `60` minutes on `low`). Unacknowledged claimed commands are persisted encrypted locally until execution and acknowledgment succeed, and commands expire server-side after 24 hours.

| Command | Behavior | Acknowledged as |
| --- | --- | --- |
| `LOCATE_NOW` | Requests a fresh high-accuracy fix (bypassing cached `lastKnownLocation`), updates stationary/geofence state, flushes the queue, then acknowledges | `completed` or `failed` |
| `SYNC_NOW` | Flushes the queue, forces a telemetry heartbeat if no batch was just uploaded, and pulls config without waking GPS | `completed` |
| `RING` | Plays the alarm at alarm volume and posts a notification | `completed` |
| `LOST_MODE_ON` | Enables lost mode, starts the alarm for 60 seconds, starts the service | `completed` or `failed` |
| `LOST_MODE_OFF` | Stops the alarm and service, clears lost mode | `completed` |
| `LOCK_DEVICE` | Calls `DevicePolicyManager.lockNow()` if device admin is active | `completed`, `failed`, or `unsupported` |
| `MESSAGE` | Stores and displays up to 200 characters in a notification | `completed` or `failed` |
| `CAPTURE_PHOTO` | Posts a photo request; waits for a person to open the app | Deferred until upload/dismissal |

Alarms can always be silenced on the device. The app does not fight the volume keys, and it cannot prevent uninstallation or a factory reset.

### Photo requests

Android does not permit silent background camera capture. The flow is deliberately user-mediated:

1. The command posts a high-priority notification.
2. The owner opens the app and taps **Take photo**.
3. The system camera app captures a frame through a `FileProvider` URI.
4. The app downsamples to at most 1280 px, applies EXIF rotation, compresses to JPEG at quality 82, and enforces a 1.4 MB client cap.
5. The JPEG is uploaded base64-encoded with the command ID; the server validates magic bytes, a 1.5 MB cap, and a 24-hour capture window.
6. The server stores the bytes encrypted and marks the command completed.
7. The local temporary file is deleted after the attempt, including on failure.

If the request is dismissed, the app acknowledges `unsupported`. If it expires unopened, it acknowledges `failed`. Neither path pretends a photo was taken.

---

## 6. SMS fallback

SMS is used only when the app has no usable internet connection at sync time, a fallback number is configured, `SEND_SMS` is granted, and the fix is less than 10 minutes old.

- At most one SMS every 15 minutes.
- One multipart message containing a Google Maps link, accuracy, and timestamp.
- No account data, device name, or owner name.
- SMS is not encrypted. The carrier and anyone with the handset can read it.

This is a best-effort breadcrumb, not a control channel. Beacon never sends commands by SMS, and the server does not know whether an SMS was delivered.

---

## 7. Security properties

- HTTPS only; redirects are not followed; no cookies, proxies, or cached responses.
- Bearer token stored in SharedPreferences encrypted with a non-exportable Android Keystore AES-GCM key.
- Queue rows encrypted individually with the same Keystore.
- No token, coordinate, or command payload is logged.
- `allowBackup=false`; data extraction rules exclude app data.
- Geofence names and geometry are cached in app-private preferences so automatic scheduling works offline. They are not written to logs or exported.
- The install fingerprint is a SHA-256 of `ANDROID_ID`, the app signing certificate, and the package name. It is sent only as an opaque hash and is bound to one device row.
- Account links and reconnects use a PKCE S256 exchange plus an app-side constant-time `state` check. A reconnect code also verifies the install fingerprint before rotating the device token. The mobile access token lasts 15 minutes; the rotating refresh token lasts 30 days and is rejected if replayed.
- Pairing or reconnecting rotates the device token and revokes the row's previous mobile sessions, so a copied link token cannot outlive the link the owner sees.
- Lost mode is enforced server-side: mobile authentication and refresh, device geofence writes, and self-unpair return `403 device_lost`. Blocked attempts are audited. Location ingest, heartbeat, command acknowledgement, and photo upload remain available.
- The dashboard checks session liveness every 30 seconds and when a tab regains focus, so a revoked browser session is redirected to sign-in promptly. One device's mobile sessions can be revoked from Device Settings without stopping its tracking.
- Account recovery requires a link at least seven days old, `BIOMETRIC_STRONG`, and the account password. The server verifies the password and revokes all other sessions.
- `FLAG_SECURE` on release builds prevents screenshots and screen recording of the app (opt-out in Settings).
- Lock on SIM removal is opt-in and uses device-admin `lockNow()` only after a READY→ABSENT transition. It is a deterrent, not a wipe, and a thief can bypass it by never removing the SIM.
- Only the main activity (launcher and `beacon://` links) and the device-admin receiver are exported. The device-admin receiver requires `BIND_DEVICE_ADMIN`.
- No dynamic code loading, no WebView, no third-party analytics or crash SDK.
- Release builds are minified; mapping files are not published by default.

Residual risk is documented in [THREAT_MODEL.md](THREAT_MODEL.md). A rooted device can read memory while the app is unlocked, and a modified client can report false locations.

---

## 8. Permissions

| Permission | Why | If denied |
| --- | --- | --- |
| `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION` | Location fixes | No tracking |
| `ACCESS_BACKGROUND_LOCATION` | Periodic sync while closed | WorkManager may be restricted to foreground use |
| `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION` | Lost-mode live tracking | Lost mode falls back to periodic work |
| `POST_NOTIFICATIONS` | Command, alarm, and photo notices | Notices are hidden from the drawer; the FGS still runs and appears under **Active apps** |
| `RECEIVE_BOOT_COMPLETED` | Re-schedule after reboot | Tracking resumes only after the app is opened |
| `SEND_SMS` | Optional SMS fallback | No SMS fallback |
| `CAMERA` | Requested photo | Photo requests cannot be fulfilled |
| `VIBRATE`, `WAKE_LOCK` | Alarm and reliable work | Reduced alarm effect |
| `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` | Prompt only; user decides | OEM battery savers may delay work |
| `REQUEST_INSTALL_PACKAGES` | Hand a verified update to Android's `PackageInstaller` | The app opens the settings page and retries after the permission is granted |
| `USE_BIOMETRIC` | Gate a Tier 1 MFA reset behind the device biometric | MFA reset is unavailable on this phone |

The app explains each permission in context. It never requests a permission in the background or enables a capability silently.

---

## 9. Package map

```
dev.beacon.app
├── BeaconApplication.kt      App container, startup, state snapshot
├── MainActivity.kt           Deep links, permission flows, camera, biometric prompt, FLAG_SECURE
├── account/                  PKCE link, reconnect, token rotation, recovery eligibility, logout
├── core/                     Preferences, intervals, install identity, Keystore crypto, UI state model
├── data/                     Location point, queue, device status readers
├── location/                 Fused/platform sampler, WorkManager scheduler, GeofenceMonitor, SignificantMotion, CompassMath
├── push/                     Optional FirebaseMessagingService & safe bridge
├── network/                  HttpURLConnection API client and DTOs
├── sync/                     Sync engine, coalesced heartbeats, command handler
├── tracking/                 Lost-mode and explicit sub-15m interval foreground service
├── update/                   Update manifest, verified download, PackageInstaller session, status receiver
├── work/                     Location worker, control worker, boot, SIM, and power-state receivers
├── notifications/            Channels, alarm, photo and command notices
├── security/                 Device admin receiver and wrapper
├── sms/                      Rate-limited SMS fallback
├── media/                    Alarm player, JPEG preparation
└── ui/                       Compose screens, components, theme, view model; dual-pin Find My & geofence maps
```

State flows from `AppContainer` into `BeaconViewModel`; there is no second source of truth. The sync mutex is process-wide, so a manual sync, a worker, and the lost-mode poll cannot race each other.

---

## 10. Testing

```bash
cd android
./gradlew :app:testDebugUnitTest
./gradlew :app:assembleDebug
./gradlew :app:assembleRelease
./gradlew :app:lintRelease
```

Unit tests cover version comparison for the in-app updater, geofence distance/bearing and circle geometry, the shared geofence state machine (baseline, jitter deadband, accuracy gate, confirmation, ordering, and idempotence), check-in interval arithmetic (including the outside-fence override), and PKCE verification; there is no instrumentation suite yet. The installer handoff itself is verified manually: install an older build, let it download a newer one, tap **Install update**, and complete Android's confirmation. That path cannot be covered by a JVM unit test because it crosses into `PackageInstaller` and the system UI. Verification is otherwise a build plus a manual pass. A headless emulator is enough to check rendering and permission flows:

```bash
adb shell am start -n dev.beacon.app.debug/dev.beacon.app.MainActivity
adb logcat -s UpdateInstall:D
```

The app writes almost nothing to logcat by design. Use the in-app status line, the notification, and the dashboard activity feed for diagnosis. Before distributing a release, complete the physical-device checklist in [DEPLOYMENT.md](DEPLOYMENT.md#release-checklist-for-the-app).

---

## 11. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| "Enter a valid HTTPS server address" | HTTP, user info, query, or missing host | Use the exact `https://` origin |
| Pairing returns `invalid_code` | Code used, expired, or mistyped | Generate a new code in the dashboard |
| Reconnect says this device is linked to a different phone | The selected row already has another install fingerprint | Choose the correct device, or pair this phone as a new device |
| "That reconnect response expired" | The browser code is older than 10 minutes, or the app was rebuilt/reinstalled mid-flow | Start **Reconnect this phone** again |
| Commands take 30–60 minutes | FCM not configured or Play Services absent; WorkManager is inexact | Configure Firebase Spark FCM, or use lost mode / open the app |
| Lost mode says the service was refused | Android 12+ background FGS restriction | Open the app, then enable lost mode again |
| Lost-mode notification disappeared but tracking continues | Android 14+ allows dismissing ongoing FGS notifications; Beacon does not re-post it | Reopen the app or change tracking mode to refresh it; **Active apps** still shows the service |
| No tracking with the screen off | Background location denied or OEM battery saver | Grant "Allow all the time"; exempt from battery optimization |
| Photo request does nothing | Notifications denied or request expired | Check notification settings; request a new photo |
| "This device is no longer authorised" | Device revoked or unpaired | Remove the old device and pair again |
| Link approval returns to the app but nothing happens | The callback was opened by another app, or the link expired | Start the link again from the app; approval codes last five minutes |
| "Recovery becomes available after this phone has been linked for 7 days" | The mobile link is newer than the trust period | Keep the phone linked; use recovery codes or email OTP instead |
| "Two-factor authentication is not enabled" | The account has no TOTP or email OTP | Nothing to reset; enable MFA in the browser |
| Linked phones list is empty | No other active devices, or the account link was revoked | Pair the other phone or link this one again |
| Direction arrow is off or stale | Magnetometer uncalibrated, or road route differs from straight-line distance | Move phone in a figure-8 if warned; check the dual-pin map and use **Maps** for road navigation |
| Check for updates says the server does not publish updates | `BEACON_ANDROID_*` variables are missing | Set the update variables and redeploy |
| Install update opens system settings | "Allow installing unknown apps" is off | Allow it for Beacon; the app retries automatically when you return |
| Play Protect scans or blocks the update | Android has not seen this sideloaded build | Tap **Scan app**, then **Install**; Play Protect is independent of Beacon |
| Update download fails its integrity check | Release asset and `.sha256` do not match, or the server is stale | Re-upload both release assets; wait for the manifest cache |
| Queue keeps growing | Server unreachable or certificate invalid | Check the server URL and device clock; verify HTTPS from the browser |

For server-side diagnosis, see [OPERATIONS.md](OPERATIONS.md).
