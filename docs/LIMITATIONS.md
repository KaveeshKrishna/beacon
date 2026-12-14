# Limitations

Beacon is honest about what a phone app can and cannot do. This page is the list of things that will not work, may work slowly, or require a decision before you rely on Beacon for a real emergency.

**Read this before deploying.** `v0.1.9` has not had an independent security audit or a physical-device field trial.

---

## 1. Absolute limits of Android

These are not bugs and cannot be fixed by better code:

| Limit | Consequence |
| --- | --- |
| Uninstall or factory reset | The app, its token, and the local queue are gone. The server row survives, so a reinstall can reconnect if the account is accessible. A factory reset changes the install fingerprint, so the old row must be confirmed in the browser or replaced. |
| Power off / dead battery | No location, no heartbeat, no command handling. The dashboard shows the last known point and a stale timestamp. |
| Safe mode | Third-party apps do not run. |
| Location turned off | No fix. The app may still check in if data is available. |
| Airplane mode | No data. SMS fallback may still work if a cellular network is available and `SEND_SMS` is granted. |
| SIM removed and no Wi-Fi, hotspot, or replacement data path | No mobile data. GPS is receive-only: it tells the phone where it is but cannot upload a fix or receive a command. Live location and remote commands are impossible until any data path returns. Beacon queues fixes locally and uploads them when one does. |
| Background camera / microphone | Blocked by Android. Photo capture requires a person to open the app and take the picture. |
| Silent install of a system app | Not possible. Beacon is a normal user app. |
| Silent self-update | Android shows its install confirmation for sideloaded APKs. Beacon verifies the checksum and signing key first, but cannot skip the prompt without Device Owner or Play. |
| SIM removal lockout | Android gives apps no primitive to prevent SIM removal. Beacon reports the change and, when the owner opts in and device admin is active, locks the screen after a READY→ABSENT transition. It cannot stop the removal, erase the phone, or stop a thief who leaves the SIM in place. |
| Remote wipe | Not implemented, and deliberately not claimed. Device admin in Beacon only grants `force-lock`. |
| Surviving a determined thief | A thief can uninstall the app, disable location, revoke permissions, or keep the phone off. Encryption and device admin raise the cost; they do not guarantee recovery. |

Do not market Beacon as a covert tracker, a guaranteed recovery service, or a replacement for insurance and law enforcement.

---

## 2. Background execution is best-effort

Android does not promise exact background schedules.

- WorkManager periodic work is inexact. Doze and App Standby can delay it by hours.
- Aggressive OEM builds (Xiaomi/MIUI, Samsung, OnePlus, Oppo, Vivo) may kill background work even with a valid scheduler. Battery optimization exemption helps; it is not a guarantee.
- Android 12+ can refuse a foreground-service start from the background. Lost mode may fall back to periodic work until the app is opened.
- The lost-mode foreground service must show a notification. On Android 13+, denying notification permission hides it from the notification drawer, though Android still lists the running app under **Active apps**. On Android 14+, the owner can dismiss even an ongoing foreground-service notification; that does not stop the service, and Beacon does not fight the dismissal with a re-post loop. The notification returns on the next service start or tracking update.
- The app does not request exact alarms or hold an indefinite wake lock.

**Practical impact:** outside lost mode, the control worker is the usual ceiling for command latency (15 minutes; 30 minutes on the `low` profile), but Doze and aggressive OEMs can delay it. The in-app check-in card shows the tracking cadence, not the control poll. Lost mode polls every two minutes while its service runs, and the instant-fence watcher polls every five minutes.

GPS is receive-only. It cannot carry commands or uploads, and no app-only Android design can deliver live tracking after the SIM is removed unless Wi-Fi, a hotspot, a replacement SIM, or another data path is available. Beacon does not pretend otherwise: it queues fixes in encrypted storage and flushes them when connectivity returns.

### No push on Android yet

The server can send a Firebase Cloud Messaging data message when a command is created, and it accepts an encrypted FCM token during heartbeat. The Android app in `v0.1.9` does **not** register for FCM or handle the message. Commands therefore rely on periodic sync and the lost-mode poll. Adding Firebase Messaging is planned in [ROADMAP.md](ROADMAP.md), behind the more urgent testing and field-validation work.

---

## 3. Photos are user-mediated

- A photo request only posts a notification. Somebody must open the app and press **Take photo**.
- The system camera app is used. A device with no camera app or no camera cannot fulfil the request.
- Capture is capped at 1280 px, JPEG quality 82, and 1.4 MB on the client; the server caps at 1.5 MB.
- A dismissed request is acknowledged as `unsupported`; an expired request as `failed`. There is no hidden fallback.
- A failed upload leaves the request pending locally; there is no background retry queue for photos yet.
- Photos are retained for 30 days and capped at 20 per device.

---

## 4. SMS fallback is limited

- One SMS every 15 minutes at most.
- Only when the app has no internet at sync time, the fix is under 10 minutes old, a number is configured, and `SEND_SMS` is granted.
- SMS is unencrypted and visible to the carrier and anyone with the handset.
- Delivery is fire-and-forget. The server does not know whether it arrived.
- It is not a command channel; commands never travel by SMS.
- Carrier charges apply.

---

## 5. Email and alerting

- Production needs Relay and/or Resend. Without a provider, verification and password reset do not work.
- Email delivery is best-effort: a provider timeout can still result in a delivered message, and a total failure is not retried later.
- Failover happens after any provider failure, including permanent `4xx` errors. A misconfigured primary can add latency before the fallback is tried.
- `Retry-After` from a provider is not honored; there is one fixed 300 ms retry per provider.
- Offline alerts are evaluated by the maintenance route. On Vercel Hobby that is once a day unless an external scheduler calls it more often; a VPS runs it every 10 minutes while the supplied timer is enabled.
- Alert state has cooldowns: offline 24 h, low battery 12 h, SIM change 6 h. A resolved-then-recurring condition may wait for the cooldown.
- Geofence evaluation is server-side and runs only when a location arrives. A device that stops reporting cannot trigger an exit event. The default **Instant fence alerts** watcher compares a fix about every two minutes with cached geometry and uploads immediately after a confirmed crossing, but Android can delay the service, an indoor fix may not move, and the server still needs the upload. With the watcher off or refused, a crossing is seen at the next check-in. The maintenance cron retries a failed geofence email, but only for 24 hours and only while the cron runs.
- **Geofence alerts are deliberately debounced.** A fix that is too inaccurate for the fence is ignored, a shallow edge reading only arms a candidate, and the candidate must repeat on the next fix before an event. A 250 m fence with 80 m fixes has roughly a 60 m inside threshold and a 70 m outside threshold; edge jitter inside that band produces no event. The trade-off is latency: an edge crossing can wait for a second fix (about two minutes in watcher mode), while a deep move confirms immediately. Very small fences (50 m) cannot resolve fixes worse than 40 m and will ignore them.
- Editing a fence's centre or radius clears its confirmed state and watermark. The next accepted fix establishes a baseline without an alert, so the first event after a geometry change is delayed by one fix.
- The map-based fence editor needs network access for OpenFreeMap tiles. Without tiles the map is blank, though the radius slider and presets still work. The app allows 50 m–5 km; the server accepts any radius in its own validation range.
- The inside- and outside-fence check-in values are device-local preferences, not account settings. They are not synced to the dashboard and must be set again after an app data wipe. They apply only in Automatic mode and only when at least one fence exists. A one- or two-minute override keeps the foreground service running and costs battery accordingly.

---

## 6. Location and evidence quality

- GPS is unavailable indoors, in basements, and in some vehicles. Network fixes can be off by hundreds of metres.
- The app reports `isMocked` when Android says a fix is mocked. A rooted or modified client can lie, and the server cannot prove authenticity.
- Location history is not end-to-end encrypted. TLS and database access controls protect it in transit and at rest, but the operator can read it.
- Photos are decrypted in the server process to serve them. The operator can read them.
- Map tiles come from OpenFreeMap and require an internet connection. An offline map is not bundled.
- OpenFreeMap is free and keyless but is a fair-use service. Do not prefetch tiles or build an offline tile archive from it.

---

## 7. Accounts and recovery

- There is no SMS-based account recovery, by design. If you lose your password, TOTP device, email access, and recovery codes, the account cannot be recovered by the operator through a backdoor.
- Email compromise is a path to account takeover if MFA is not enabled. Enable TOTP.
- Recovery codes are shown once. Beacon cannot regenerate the same set; you can generate a new set, which invalidates the old one.
- Account deletion is immediate and cascading. There is no undo and no soft-delete grace period exposed in the UI.
- Signups can be disabled with `ALLOW_SIGNUPS=false`, but there is no invitation system or admin role.
- A self-hosted operator can read user data. Beacon is not a zero-knowledge service.

### Linked phones, Find My, and MFA reset

- Recovery is **MFA reset only**. There is no password recovery from the Android app. If the password is forgotten, use the email reset flow.
- A phone must be linked for seven continuous days before it can reset MFA. A new link deliberately cannot rescue a lost authenticator. If both the authenticator and the recovery codes are lost before the trust period, email OTP or the operator is the remaining path.
- A biometric prompt is only a local gate. The server cannot verify that a human passed it; it verifies the mobile session and the account password.
- The phone that performs the reset stays linked. All web sessions and all other linked phones are revoked, and a new factor must be enrolled.
- A linked phone can see the name, model, presence, battery, and latest location of every active device on the account. It cannot read history, photos, commands, or settings. Once the server marks that phone lost, its mobile session is rejected and the app clears any sibling list it had loaded; only the dashboard can use the account link again.
- Revoking app access signs the phone out on its next request. If it is offline, the local session and any already-loaded sibling data remain until it reconnects. Revoking a browser session works the same way: an open dashboard tab is redirected within about 30 seconds, while a closed tab is simply rejected by the server on its next request.
- Unlinking clears the local token even if the server cannot be reached, but the server row may remain until it is revoked under **Settings → Security → Linked phones** or the refresh token expires.
- If the account is deleted, the device link and both mobile tokens stop working on the next request.
- A reinstall loses the mobile session. Reconnect restores it and restarts the seven-day recovery trust clock; pairing by code reuses the device row but leaves the phone unlinked. The owner must reconnect or link the phone again.
- A reconnect can only claim a row whose install fingerprint is absent or matches this phone. A row already bound to a different fingerprint is never overwritten; pair the phone as a new device instead.

### Find My direction

- The arrow is a straight-line bearing, not a walking or driving route. It does not know about roads, rivers, buildings, or entrances.
- Distance is calculated from this phone's current fix and the other device's last uploaded fix. Either error is carried into the result; a stale destination is labelled as stale.
- The compass uses the platform rotation-vector and magnetometer. Metal, magnets, car dashboards, and indoor spaces can distort the heading. A phone without a magnetometer falls back to true north.
- The other device must have uploaded a fix. A phone that has never checked in, or whose queue is still offline, shows no direction.
- Mocked locations are flagged but cannot be proved false. A modified client can make the arrow point anywhere.
- The app does not use Play services, so it cannot draw an indoor map or use Google's fused orientation. **Open in Maps** is the right tool for the final approach.

---

## 8. Deployment and operations

- Two layouts are supported: a single VPS with systemd, Caddy, and local PostgreSQL ([VPS.md](VPS.md)), and Vercel + Neon ([DEPLOYMENT.md](DEPLOYMENT.md)). Other Node hosts and PostgreSQL providers should work, but are not tested by CI.
- On Vercel Hobby, the built-in cron runs once per day. Without an external scheduler, offline alerts can be up to 24 hours late. On a VPS, the supplied timer runs every 10 minutes.
- Neon Free autosuspends; the first request after idle is slower. A VPS has no autosuspend, but you are responsible for patching and monitoring it.
- Storage is finite. Locations and photos are the main consumers; retention defaults are chosen for a family-scale instance, not a fleet.
- There is no admin dashboard. Incident response is SQL, `journalctl`, and provider dashboards.
- There is no built-in `ENCRYPTION_KEY` rotation command. Losing the key makes TOTP secrets, SMS numbers, push tokens, and photos unreadable.
- There is no durable outbound email queue, no dead-letter queue, and no background job runner.
- Backup retention depends on your host. The VPS backup timer keeps 14 days locally; copy dumps off-host. Test a restore; do not assume any provider's point-in-time recovery covers your worst outage.
- A VPS operator must patch the OS, Node.js, PostgreSQL, Caddy, and the application. The repository does not include automatic OS updates.

---

## 9. Clients and platforms

- Android 8.0+ only. iOS and Windows clients do not exist yet.
- The web dashboard is responsive and installable as a PWA, but it is not a substitute for the Android app: a browser cannot provide continuous background location.
- The Android UI is English-only and has not had a formal accessibility audit.
- Android unit tests cover version comparison, geofence distance/bearing and circle geometry, the shared geofence state machine, check-in interval arithmetic, and PKCE verification; there is no instrumentation suite. CI builds the debug APK; it does not run on a device.
- The app has been exercised on an API 36 emulator. It has not been tested on a physical handset, across OEM skins, or through a full battery cycle.

---

## 10. Security assurance

- No independent penetration test or code audit has been commissioned.
- The web unit suite covers cryptography, hashing, TOTP, geofence math, PKCE, and email ordering. It does not exercise API routes against a live database.
- No end-to-end test covers pairing → ingest → command → acknowledgement → photo against Postgres.
- Dependabot and a CI workflow are included, but you must enable alerts and keep dependencies current.
- Certificate pinning is not implemented; a compromised system CA, or a rooted device with a modified trust store, can intercept Android traffic. User-installed CAs are not trusted.
- The ten-failure account lockout is a denial-of-service lever: someone who knows an account's email address can lock it for 15 minutes. Per-IP limits raise the cost but do not remove it.
- Device bearer tokens are long-lived. A rooted device can expose its token while the app runs; revoke the device from the dashboard if that happens.
- Mobile refresh tokens live for 30 days, but are single-use and rotate. A copied token that is replayed revokes the session family; a copied token that is used before the real phone refreshes is indistinguishable from the phone.
- The `beacon://account-linked` custom scheme can be intercepted by another app. PKCE and the app-side `state` check stop the exchange, but the legitimate app may lose the callback. Verified App Links are the upgrade path.
- Relay, Resend, FCM, and the unverified `beacon://pair` custom scheme are trust boundaries. A compromised provider or a malicious pairing link can observe or redirect a pairing attempt, although the app displays the target server before pairing.
- Audit logs record hashed IPs, not raw addresses. They are append-only from the app, but a database administrator can alter them.
- The Android release build is minified with R8, but no reproducible-build attestation is published.
- The APK is distributed outside Google Play. Users must verify the source, signature, and checksum themselves.

---

## 11. Legal and ethical limits

Beacon is for locating devices you own or are authorised to manage. It is not for tracking people without their knowledge.

- Pairing requires an authenticated account and physical access to an unlocked device.
- The app is visible, it shows a foreground-service notification in lost mode (dismissible on Android 14+), and photo capture requires user action.
- Consent cannot be verified by software. The operator is responsible for complying with applicable law, including notification and data-protection rules.
- The AGPL requires source availability to network users if you modify and host Beacon. See [LICENSE](../LICENSE).

---

## 12. What would make Beacon unsuitable

Do not use Beacon as the only safeguard if any of these are true:

- You need guaranteed recovery of a stolen phone.
- You need covert monitoring.
- You need a legally admissible chain of custody for photos or locations.
- You need real-time (sub-minute) command delivery on stock Android without push.
- You cannot operate a database, rotate secrets, or read a runbook.
- You are not prepared to test a restore and a physical device.

For those cases, use a mature commercial MDM or device-owner deployment, and treat Beacon as a transparency-first alternative rather than a guarantee.
