# API Reference

Beacon exposes a small JSON API over HTTPS. The dashboard and the Android app use the same deployment, but they authenticate differently:

- **Dashboard routes** (`/api/auth/*`, `/api/devices/*`, `/api/settings/*`, `/api/account/*`) use the `HttpOnly` session cookie. State-changing requests must also send an `Origin` header matching `APP_URL` (or a permitted Vercel preview origin) and `Content-Type: application/json`.
- **Device routes** (`/api/device/*`) use a per-device bearer token. They do not use cookies or Origin checks. The phone has no account password.
- **Mobile account routes** (`/api/mobile/*`) use a narrow, short-lived mobile bearer token obtained after a PKCE approval in the browser. They can list the account's devices, read their latest locations, and perform a Tier 1 MFA reset. They cannot issue commands, change settings, or read history.

There is no API version prefix in `v0.2.0`. Breaking changes will be called out in [CHANGELOG.md](../CHANGELOG.md); additive fields may appear without notice.

---

## Conventions

### Base URL

Use the origin configured in `APP_URL`, for example `https://beacon.example.com`. Never call the API over plain HTTP. The Android client rejects non-HTTPS URLs and redirects.

### Response envelope

Successful JSON responses:

```json
{
  "ok": true,
  "data": { }
}
```

Errors:

```json
{
  "ok": false,
  "error": {
    "code": "invalid_credentials",
    "message": "Invalid email or password.",
    "details": []
  }
}
```

`details` is optional. For validation failures it is an array of `{ "path": "...", "message": "..." }`. Error messages are written for humans and may change; branch on `code` and HTTP status, not on message text.

All API responses set `Cache-Control: no-store, max-age=0` and `Pragma: no-cache`, except the two health endpoints and `GET /api/app/update`, which use their own cache headers. Photo bytes and exports set additional download/cache headers.

### Content types and limits

| Item | Limit |
| --- | --- |
| JSON request bodies | 64 KB by default |
| Location batches | 256 KB, 1–200 points |
| Photo uploads | 2.1 MB request body; 1.5 MB decoded JPEG |
| Command results | 4,000 characters before truncation |
| Device photo storage | 20 photos per device |

Send `Content-Type: application/json` on every request with a body. A missing or different content type returns `415 unsupported_media_type`.

### Timestamps

Timestamps are RFC 3339 strings in UTC, for example `2026-10-23T14:05:00.000Z`. Device-supplied location timestamps may be at most 10 minutes in the future and 30 days old.

### Status codes

| Status | Meaning |
| --- | --- |
| `200` | Success |
| `201` | Created (geofence) |
| `400` | Malformed request or invalid state |
| `401` | Missing, invalid, expired, or revoked credentials |
| `403` | Origin rejected, a feature is unavailable, or the device is in lost mode (`device_lost`) |
| `404` | Resource not found or not owned by the caller |
| `405` | Wrong HTTP method |
| `409` | Conflict (device limit, duplicate photo request, already enabled) |
| `410` | Command expired or closed |
| `413` | Body too large |
| `415` | Wrong content type or non-JPEG photo |
| `422` | Schema or business validation failed |
| `429` | Rate limited; inspect `Retry-After` |
| `500` | Unexpected server error |
| `502` | Email provider rejected the message |
| `503` | Cron disabled or health check degraded |

### Rate limits

Limits are fixed-window counters stored in PostgreSQL, so they survive process restarts and serverless cold starts. A rejected request returns `429 rate_limited` with `Retry-After` in seconds. Identifiers are hashed before storage.

| Bucket | Limit |
| --- | --- |
| Login by IP | 30 / 15 min |
| Login by account | 10 / 15 min |
| Signup by IP | 5 / hour |
| Signup by email | 3 / hour |
| Forgot password by IP | 5 / hour |
| Forgot password by account | 3 / hour |
| Resend verification | 3 / 15 min |
| Email MFA send | 3 / 10 min |
| MFA attempts (TOTP, email, recovery) | 10 / 10 min |
| Pairing code creation | 10 / hour |
| Pairing attempts by IP | 30 / 15 min |
| Device location ingest | 120 / min per device + IP |
| Device heartbeat | 30 / min per device + IP |
| Device command poll | 30 / min per device + IP |
| Device command ack | 60 / min per device + IP |
| Device geofence writes | 20 / min per device + IP |
| Device photo upload | 6 / hour per device |
| Device unpair | 5 / hour per device |
| Dashboard command creation | 30 / min per user |
| Mobile link approval | 10 / hour per user |
| Device reconnect approval | 10 / hour per user |
| Device reconnect exchange | 30 / 15 min per IP |
| Mobile token exchange | 30 / 15 min per IP |
| Mobile token refresh | 60 / 15 min per IP |
| Mobile device read | 120 / min per mobile session |
| MFA reset by linked phone | 3 / hour per mobile session |
| MFA reset by account | 5 / 24 h per user |
| Password change | 5 / 15 min |
| Test email | 5 / hour |

Limiter writes fail open if the database is unavailable. Authentication still fails closed.

---

## Dashboard API

### Devices

#### `GET /api/devices`

Returns active (non-revoked) devices for the signed-in user, newest activity first.

```json
{
  "ok": true,
  "data": {
    "devices": [
      {
        "id": "4b0d5a9e-8f11-4d2c-a64e-1f4b7d8c9e01",
        "name": "Pixel 7",
        "manufacturer": "Google",
        "model": "Pixel 7",
        "androidVersion": "16",
        "appVersion": "0.1.9",
        "status": "active",
        "presence": "online",
        "trackingProfile": "balanced",
        "batteryLevel": 72,
        "isCharging": false,
        "networkType": "wifi",
        "simState": "READY",
        "fallbackSmsConfigured": false,
        "pushEnabled": true,
        "lostModeAt": null,
        "pairedAt": "2026-10-20T09:12:00.000Z",
        "lastSeenAt": "2026-10-23T14:02:00.000Z",
        "lastLocationAt": "2026-10-23T14:01:40.000Z",
        "offlineAlertMinutes": 45,
        "offlineAlertMode": "adaptive",
        "effectiveOfflineAlertMinutes": 135,
        "expectedIntervalMinutes": 60,
        "onlineWindowMinutes": 103,
        "cadenceMode": "automatic",
        "insideGeofence": true,
        "insideGeofenceName": "Home",
        "motionState": "stationary",
        "lastLocation": {
          "id": 9182,
          "recordedAt": "2026-10-23T14:01:40.000Z",
          "receivedAt": "2026-10-23T14:01:42.000Z",
          "latitude": 51.5072,
          "longitude": -0.1276,
          "accuracyM": 12,
          "altitudeM": 30,
          "speedMps": null,
          "headingDeg": null,
          "batteryLevel": 72,
          "isCharging": false,
          "provider": "gps",
          "networkType": "wifi",
          "isMocked": false,
          "sequence": 418
        }
      }
    ]
  }
}
```

`presence` is derived from `lastSeenAt` using `resolvePresenceWindows(device.config)`: when a device reports its active cadence (`expectedIntervalMinutes`), `onlineWindowMinutes = max(12, round(expected * 1.65) + 4)` (e.g., `103` min for a 60-min inside-fence interval, `12` min for a 5-min outside interval) and `offlineWindowMinutes = max(1440, expected * 6)` (`online` within `onlineWindowMinutes`, `stale` within `offlineWindowMinutes`, otherwise `offline`; devices without a cadence fall back to `12` min / `24` hours). `status` is `active` or `lost`; revoked devices are omitted.

#### `POST /api/devices/pairing-code`

Creates a single-use pairing invitation. Requires a verified account. Previous unused codes for the user are invalidated.

Request:

```json
{ "deviceName": "Pixel 7" }
```

`deviceName` is optional and currently informational; the app sends its own name when pairing.

Response:

```json
{
  "ok": true,
  "data": {
    "code": "K7QM-3XPD",
    "expiresAt": "2026-10-23T14:15:00.000Z",
    "serverUrl": "https://beacon.example.com",
    "deepLink": "beacon://pair?server=https%3A%2F%2Fbeacon.example.com&code=K7QM-3XPD",
    "qrDataUrl": "data:image/png;base64,..."
  }
}
```

Codes are eight characters from an unambiguous alphabet, displayed as `XXXX-XXXX`, and expire after 10 minutes. The database stores only an HMAC. If the account already has `MAX_DEVICES_PER_USER` devices, the route returns `409 device_limit`.

#### `GET /api/devices/:id`

Returns a dashboard snapshot. Optional query: `range=1h|24h|7d|30d` (default `24h`, invalid values fall back to `24h`).

```json
{
  "ok": true,
  "data": {
    "summary": { "...": "DeviceSummary" },
    "points": [ { "...": "LocationDto" } ],
    "geofences": [ { "...": "GeofenceDto" } ],
    "commands": [ { "...": "CommandDto" } ],
    "range": "24h"
  }
}
```

`points` are ordered oldest to newest and capped at 1,500. `commands` contains the 12 most recent commands. All nested resources are scoped to the caller's user.

#### `PATCH /api/devices/:id`

Updates device settings. At least one field is required.

```json
{
  "name": "Pixel 7",
  "trackingProfile": "high",
  "offlineAlertMinutes": 45,
  "offlineAlertMode": "adaptive",
  "fallbackSmsNumber": "+447700900123"
}
```

| Field | Rules |
| --- | --- |
| `name` | 1–80 characters, control characters stripped |
| `trackingProfile` | `low`, `balanced`, or `high` |
| `offlineAlertMinutes` | Integer 10–10,080 |
| `offlineAlertMode` | `"adaptive"` (default: `max(offlineAlertMinutes, expected * 2 + 15)`) or `"fixed"` |
| `fallbackSmsNumber` | E.164 (`+` and 7–15 digits); empty string clears it |

Changing `fallbackSmsNumber` encrypts it with AES-256-GCM and AAD `sms:{deviceId}`. The response is `{ "summary": DeviceSummary }`. The device receives the new configuration on its next location upload, heartbeat, or command poll.

#### `DELETE /api/devices/:id`

Revokes a device by default. Add `?purge=true` to delete the row and cascade locations, geofences, commands, photos, and alert state.

```json
{ "ok": true, "data": { "revoked": true, "purged": false } }
```

Revocation takes effect on the next device request (`401`). A revoked device disappears from the dashboard list. Purging is irreversible and also invalidates the device token.

#### `DELETE /api/devices/:id/app-access`

Revokes every active mobile (Find My / recovery) session bound to this device. Returns `{ "revoked": <count> }`. The device token, tracking, location history, and geofences are unchanged. The phone is signed out on its next mobile request; the app clears its local link when it sees the `401`.

### Locations

#### `GET /api/devices/:id/locations`

Polling endpoint for the map. Query parameters:

| Parameter | Values | Default |
| --- | --- | --- |
| `range` | `1h`, `24h`, `7d`, `30d` | `24h` |
| `since` | RFC 3339 timestamp | none |

Without `since`, returns up to 1,500 points in the range. With `since`, returns up to 500 points recorded after it, for incremental polling. Responses include the current summary even when no new points exist.

```json
{
  "ok": true,
  "data": {
    "points": [ { "...": "LocationDto" } ],
    "summary": { "...": "DeviceSummary" },
    "serverTime": "2026-10-23T14:05:00.000Z",
    "range": "24h",
    "incremental": false
  }
}
```

Invalid queries return `422 invalid_query`. A `since` value more than 10 minutes in the future is rejected (matching ingest clock-skew limits).

### Geofences

#### `GET /api/devices/:id/geofences`

Returns all geofences for the device. A device may have at most 20.

#### `POST /api/devices/:id/geofences`

```json
{
  "name": "Home",
  "centerLat": 51.5072,
  "centerLon": -0.1276,
  "radiusM": 250,
  "notifyOnEnter": true,
  "notifyOnExit": true
}
```

| Field | Rules |
| --- | --- |
| `name` | 1–60 characters |
| `centerLat` / `centerLon` | Valid WGS-84 coordinates |
| `radiusM` | Integer 50–50,000 |
| `notifyOnEnter` / `notifyOnExit` | Booleans, default `true` |

Returns `201` with `{ "geofence": GeofenceDto }`. The first location observed after creation establishes a baseline and does not send an alert; only transitions after that do. Email delivery is governed server-side by account `notifyGeofence` and per-fence `notifyOnEnter` / `notifyOnExit` flags (the Android app's **Instant fence alerts** toggle only controls device-side wake-ups for timeliness).

#### `PATCH /api/geofences/:id`

Accepts any subset of `name`, `centerLat`, `centerLon`, `radiusM`, `notifyOnEnter`, `notifyOnExit`. Changing geometry clears the cached inside/outside state so the next observation re-baselines without an alert.

#### `DELETE /api/geofences/:id`

Deletes the fence and cascades its events. Returns `{ "deleted": true }`.

There is also `DELETE /api/devices/:id/geofences?geofenceId=...`, which behaves the same after checking that the fence belongs to the device. The `/api/geofences/:id` form is preferred for new clients.

### Commands

#### `GET /api/devices/:id/commands`

Returns the 20 most recent commands, newest first.

#### `POST /api/devices/:id/commands`

Queues a remote action. Requires a verified account.

```json
{ "type": "RING" }
```

`MESSAGE` requires `message` (1–200 characters). `LOST_MODE_ON` also accepts optional `message` and `contactNumber` (5–24 characters) to show on the Android lost-mode screen with a dial button:

```json
{ "type": "LOST_MODE_ON", "message": "Please call the owner.", "contactNumber": "+15551234567" }
```

Allowed types:

| Type | Effect on the device | Notes |
| --- | --- | --- |
| `LOCATE_NOW` | Takes a fresh high-accuracy fix (bypassing cached `lastKnownLocation`), updates stationary/geofence state, flushes the queue, then acknowledges | Fails if no provider or permission |
| `RING` | Starts the alarm and alarm notification | Can be silenced on the device |
| `LOST_MODE_ON` | Enables lost mode, stores optional `message`/`contactNumber`, starts the foreground service if Android permits, starts a 60-second alarm | Dashboard status changes immediately; execution is confirmed by the device |
| `LOST_MODE_OFF` | Disables lost mode, stops the service and alarm | |
| `LOCK_DEVICE` | Calls `DevicePolicyManager.lockNow()` | Requires device-admin; otherwise `unsupported` |
| `CAPTURE_PHOTO` | Posts a photo-request notification and waits | Never silent; requires a person to open the app |
| `MESSAGE` | Shows a notification and stores the message for the lost screen | 200 characters |
| `SYNC_NOW` | Flushes queued points, forces a telemetry heartbeat if no batch was just uploaded, pulls config without waking GPS, then acknowledges | Updates `Last check-in` & telemetry without modifying `Last fix` unless queued points upload |

Commands expire after 24 hours. The server returns:

```json
{
  "ok": true,
  "data": {
    "command": {
      "id": "a3d5e1a2-06c4-4a1d-9a24-2f7b90cc0a11",
      "type": "RING",
      "status": "pending",
      "message": null,
      "createdAt": "2026-10-23T14:06:00.000Z",
      "deliveredAt": null,
      "completedAt": null,
      "result": null
    },
    "label": "Sound alarm"
  }
}
```

`LOST_MODE_ON` / `LOST_MODE_OFF` update the device row in the same request. Other actions are optimistic: the dashboard shows "pending" until the device acknowledges.

### Photos

#### `GET /api/devices/:id/photos`

Returns metadata for up to 40 recent photos, newest first. Image bytes are not included.

```json
{
  "ok": true,
  "data": {
    "photos": [
      {
        "id": "df6c2a54-0f8e-4a2d-9a43-1f6f2b7e9912",
        "capturedAt": "2026-10-23T13:55:00.000Z",
        "width": 960,
        "height": 1280,
        "byteSize": 184233,
        "url": "/api/devices/4b0d5a9e-8f11-4d2c-a64e-1f4b7d8c9e01/photos/df6c2a54-0f8e-4a2d-9a43-1f6f2b7e9912"
      }
    ]
  }
}
```

#### `GET /api/devices/:id/photos/:photoId`

Returns decrypted JPEG bytes. The query joins through `devices.userId`; a photo belonging to another account is a `404`, not a `403`. Headers include:

```
Content-Type: image/jpeg
Cache-Control: private, no-store, max-age=0
Content-Disposition: inline; filename="beacon-<photoId>.jpg"
X-Content-Type-Options: nosniff
X-Robots-Tag: noindex, nofollow
```

#### `DELETE /api/devices/:id/photos/:photoId`

Deletes one photo. Returns `{ "deleted": true }`.

Photos are also deleted automatically after 30 days and when a device exceeds 20 stored images. Purging a device cascades its photos.

### Auth

All auth mutations require a trusted `Origin` and JSON content type except where noted. Responses intentionally do not reveal whether an email address exists.

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| `POST` | `/api/auth/signup` | `{ name, email, password }` | Generic "check your inbox" message; `422` for policy failures |
| `POST` | `/api/auth/login` | `{ email, password }` | `{ mfaRequired, redirect }` or `{ mfaRequired: true, methods, email }` |
| `POST` | `/api/auth/logout` | none | Clears the session; `{ redirect: "/" }` |
| `POST` | `/api/auth/verify-email` | `{ token }` | Verifies the address |
| `POST` | `/api/auth/resend-verification` | `{ email }` | Generic message |
| `POST` | `/api/auth/forgot-password` | `{ email }` | Generic message |
| `POST` | `/api/auth/reset-password` | `{ token, password }` | Updates password, revokes all sessions |
| `POST` | `/api/auth/password` | `{ currentPassword, newPassword }` | Changes password, revokes other sessions |
| `GET` | `/api/auth/sessions` | none | Lists active sessions |
| `GET` | `/api/auth/session` | none | Cheap liveness check; `401` once the session is revoked |
| `DELETE` | `/api/auth/sessions/:id` | none | Revokes one session |
| `POST` | `/api/auth/mfa/totp/setup` | none | `{ secret, uri, qrDataUrl }` |
| `POST` | `/api/auth/mfa/totp/enable` | `{ code }` | Enables TOTP; returns 10 recovery codes once |
| `POST` | `/api/auth/mfa/totp/disable` | `{ password, code }` | Disables TOTP and deletes recovery codes |
| `POST` | `/api/auth/mfa/totp` | `{ code }` | Completes an MFA login |
| `POST` | `/api/auth/mfa/email/send` | `{}` | Sends a 6-digit code; returns masked email |
| `POST` | `/api/auth/mfa/email/verify` | `{ code }` | Completes an MFA login |
| `POST` | `/api/auth/mfa/email/toggle` | `{ enabled, password }` | Enables/disables email OTP |
| `POST` | `/api/auth/mfa/recovery` | `{ code }` | Completes an MFA login with a single-use code |
| `POST` | `/api/auth/mfa/recovery/regenerate` | `{ password }` | Replaces all recovery codes |

Login example:

```bash
curl -sS https://beacon.example.com/api/auth/login \
  -H 'Origin: https://beacon.example.com' \
  -H 'Content-Type: application/json' \
  -c cookies.txt \
  -d '{"email":"owner@example.com","password":"correct horse battery staple"}'
```

MFA challenge cookies are separate from session cookies, short-lived, and cannot access app routes. TOTP codes have a ±1 step window and a monotonic replay guard. Email codes allow five verification attempts and expire after 10 minutes. Recovery codes are stored as keyed hashes and become invalid when used.

### Account and settings

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| `GET` | `/api/account/export` | none | JSON attachment with account, devices, locations, geofences, commands, audit activity |
| `DELETE` | `/api/account` | `{ password, confirmation: "DELETE" }` | Deletes the account and cascades user data |
| `PATCH` | `/api/settings/profile` | `{ name, timezone? }` | Updated public user |
| `PATCH` | `/api/settings/notifications` | `{ notifyGeofence, notifyOffline, notifyLowBattery, notifySecurity }` | Saved preferences |
| `GET` | `/api/settings/email` | none | Provider configuration, default priority, user priority, 8 recent delivery logs |
| `PATCH` | `/api/settings/email` | `{ priority }` | `default`, `relay_first`, `resend_first`, `relay_only`, `resend_only` |
| `POST` | `/api/settings/email/test` | `{}` | Sends a test to the signed-in address; returns the provider used |

The export is capped at 20,000 locations and 1,000 commands. It is generated synchronously and marked `no-store`. Account deletion removes the user row; devices, locations, geofences, commands, photos, sessions, and tokens cascade. Email delivery logs keep the recipient and provider metadata with `user_id` set to null for abuse investigation, then age out after 90 days.

---

## Device API

All device routes require:

```http
Authorization: Bearer bc_dev_<random-token>
Accept: application/json
```

The server hashes the token with `AUTH_SECRET` and compares it to `devices.token_hash`. The token is scoped to one device row. Revoked devices and deleted users receive `401`. There are no cookies and no Origin requirement. The Android client refuses non-HTTPS URLs, redirects, userinfo, query strings, and fragments in the server URL.

### `POST /api/device/pair`

Unauthenticated; consumes a pairing code.

```json
{
  "code": "K7QM-3XPD",
  "name": "Pixel 7",
  "manufacturer": "Google",
  "model": "Pixel 7",
  "androidVersion": "16",
  "appVersion": "0.1.9",
  "installHash": "9f2c...64 lowercase hex characters..."
}
```

`code` is 6–16 characters after normalization; the app sends eight. `name` is required, 1–80 characters. Optional metadata is truncated server-side. `installHash` is optional but sent by 0.1.5 and later: it is the lowercase hex SHA-256 of the Android ID, the app signing certificate, and the package name.

```json
{
  "ok": true,
  "data": {
    "deviceId": "4b0d5a9e-8f11-4d2c-a64e-1f4b7d8c9e01",
    "token": "bc_dev_...",
    "serverTime": "2026-10-23T14:10:00.000Z",
    "ownerName": "Alex",
    "deviceName": "Pixel 7",
    "reconnected": false
  }
}
```

The token is returned exactly once. Store it immediately in an Android Keystore–sealed preference and never log it. Invalid, expired, already-used, or unverified-account codes all return `400 invalid_pairing_code`. The device limit returns `409 device_limit`.

When `installHash` matches an active device row for the same user, the server rotates that row's token instead of creating a second device and returns `"reconnected": true`. History, geofences, and commands stay attached to the row. A legacy row without a fingerprint is **not** matched by pairing; it must use the reconnect flow, where the owner confirms the device in the browser. A revoked row keeps its hash for audit but releases it when the same install pairs again. Any mobile account link on the reused row is revoked because the device token has rotated; reconnect restores it automatically.

### Reinstalling and reconnecting

Reconnect is the account-centric recovery path. The phone opens a browser page, the signed-in owner confirms which linked device this physical phone is, and the browser returns a short-lived code through `beacon://reconnected`. The app exchanges that code for a fresh device token and a fresh narrow mobile session. No account password ever enters the app.

#### `POST /api/device/reconnect/approve`

Requires a signed-in, verified **web session** (cookie), same-origin `POST`, and JSON.

```json
{
  "deviceId": "4b0d5a9e-8f11-4d2c-a64e-1f4b7d8c9e01",
  "challenge": "S256 challenge, 43 characters",
  "state": "opaque app state",
  "installHash": "9f2c...64 lowercase hex characters..."
}
```

`deviceId` must belong to the signed-in user. A row that already carries a different `installHash` returns `409 install_mismatch`; the owner must pair this phone as a new device instead. A legacy row without a fingerprint is bound to the supplied hash after the owner's explicit confirmation. The call replaces any previous reconnect code for the same device and inserts a 10-minute, single-use code.

```json
{
  "ok": true,
  "data": {
    "redirectUrl": "beacon://reconnected?code=...&state=...",
    "expiresAt": "2026-10-23T14:20:00.000Z",
    "deviceName": "Pixel 7"
  }
}
```

The browser session can only approve; it never receives the phone's PKCE verifier. `installHash` is stored on the row, never returned by dashboard APIs.

#### `POST /api/device/reconnect/exchange`

Unauthenticated; the one-time code is the credential. Requires JSON and is rate-limited per IP.

```json
{
  "code": "opaque reconnect code",
  "verifier": "the PKCE verifier held by the phone",
  "state": "the same state sent to approve",
  "installHash": "9f2c...64 lowercase hex characters...",
  "appVersion": "0.2.0",
  "androidVersion": "16"
}
```

The server verifies the code hash, state, PKCE S256 challenge, and install hash, then marks the code used atomically. Any mismatch returns `401 invalid_reconnect`; there is no partial success and no way to retry an expired or used code.

```json
{
  "ok": true,
  "data": {
    "deviceId": "4b0d5a9e-8f11-4d2c-a64e-1f4b7d8c9e01",
    "token": "bc_dev_...",
    "serverTime": "2026-10-23T14:10:00.000Z",
    "ownerName": "Alex",
    "deviceName": "Pixel 7",
    "reconnected": true,
    "accessToken": "bc_mob_...",
    "refreshToken": "bc_ref_...",
    "accessExpiresAt": "2026-10-23T14:25:00.000Z",
    "refreshExpiresAt": "2026-11-22T14:10:00.000Z",
    "sessionCreatedAt": "2026-10-23T14:10:00.000Z",
    "scope": "devices:read account:recover",
    "device": { "id": "4b0d5a9e-8f11-4d2c-a64e-1f4b7d8c9e01", "name": "Pixel 7" },
    "account": { "name": "Alex", "emailMasked": "a***@example.com" }
  }
}
```

Exchange rotates the device token and revokes the device's previous mobile sessions before creating the new one. The new mobile session restores Find My and resets the seven-day recovery trust clock. A deleted user or revoked device returns `401`.

### `POST /api/device/locations`

Uploads a batch (plus optional coalesced heartbeat metadata: `simState`, `appVersion`, `androidVersion`, and `fcmToken`) and claims pending commands in the same round trip.

```json
{
  "points": [
    {
      "id": "0f26e1c4-6aef-4d63-9d8f-3d2a1b7c4e10",
      "recordedAt": "2026-10-23T14:09:30.000Z",
      "latitude": 51.5072,
      "longitude": -0.1276,
      "accuracyM": 12.5,
      "altitudeM": 30,
      "speedMps": null,
      "headingDeg": null,
      "batteryLevel": 72,
      "isCharging": false,
      "provider": "gps",
      "networkType": "wifi",
      "isMocked": false,
      "sequence": 419
    }
  ],
  "simState": "READY",
  "appVersion": "0.3.0",
  "androidVersion": "16",
  "fcmToken": "optional-fcm-token",
  "cadence": {
    "effectiveIntervalMinutes": 60,
    "cadenceMode": "automatic",
    "insideGeofence": true,
    "insideGeofenceName": "Home",
    "motionState": "stationary"
  }
}
```

Validation:

- 1–200 points, 256 KB maximum.
- `id` is a client-generated UUID used for idempotency.
- `latitude` −90..90, `longitude` −180..180, `accuracyM` 0..100,000.
- Timestamps must not be more than 10 minutes in the future or 30 days old; invalid points are skipped, not rejected.
- `sequence` is a client-side monotonic counter for debugging.

Response:

```json
{
  "ok": true,
  "data": {
    "accepted": 1,
    "duplicates": 0,
    "skipped": 0,
    "commands": [ { "...": "DeviceCommand" } ],
    "config": {
      "trackingProfile": "balanced",
      "lostMode": false,
      "offlineAlertMinutes": 45,
      "fallbackSmsNumber": null,
      "mobileSessionActive": true,
      "geofences": [
        {
          "id": "7c2a4e6f-1b3d-4a5c-8e9f-0a1b2c3d4e5f",
          "name": "Home",
          "centerLat": 51.5072,
          "centerLon": -0.1276,
          "radiusM": 250
        }
      ],
      "serverTime": "2026-10-23T14:10:00.000Z"
    }
  }
}
```

`accepted` counts new rows returned by the insert. `duplicates` counts rows suppressed by the unique `(device_id, client_point_id)` constraint. `skipped` counts points rejected by timestamp validation. The device may safely delete the batch when the HTTP request succeeds; duplicate uploads are harmless.

Ingest always updates `lastSeenAt` and clears the offline alert only when an alert may be active. `lastLocationAt`, battery, charging, and network state only move forward when the newest point in the batch is newer than the last accepted fix, so a late offline batch cannot overwrite current device state. Chronological geofence evaluation (`evaluateGeofenceBatch`) runs in a single database round trip after the response over all newly inserted fixes; an all-duplicate retry does no fence work. Up to eight pending commands are claimed and returned.

Geofence evaluation is not a raw radius test. Fixes worse than `min(350, max(40, radius * 0.45))` m are ignored, a `1.15σ` hysteresis band prevents indoor drift from flipping state, and every crossing (including large jumps) must confirm on a second reading separated by at least `20` seconds (and before `150` minutes) before emitting an event and email. The first accepted fix after a fence is created or edited establishes a baseline without an event. Each fence's `last_fix_at` watermark makes retries and out-of-order `recordedAt` values idempotent.

### `POST /api/device/heartbeat`

Updates device state without a location fix and claims commands.

```json
{
  "batteryLevel": 68,
  "isCharging": false,
  "networkType": "cellular",
  "simState": "READY",
  "fcmToken": "optional-fcm-token",
  "appVersion": "0.3.0",
  "androidVersion": "16",
  "cadence": {
    "effectiveIntervalMinutes": 60,
    "cadenceMode": "automatic",
    "insideGeofence": true,
    "insideGeofenceName": "Home",
    "motionState": "stationary"
  }
}
```

All fields are optional. An `fcmToken` is encrypted with AAD `fcm:{deviceId}`. A SIM state transition can trigger a SIM-change email, subject to a six-hour suppression window.

Response:

```json
{
  "ok": true,
  "data": {
    "commands": [ { "...": "DeviceCommand" } ],
    "config": { "...": "RuntimeConfig" },
    "serverTime": "2026-10-23T14:10:00.000Z"
  }
}
```

### `GET /api/device/commands`

Polls for pending commands, updates `lastSeenAt`, and clears any resolved offline alert marker. Returns the same `commands` and `config` shape as heartbeat. Claiming marks rows `delivered` and returns at most eight, oldest first. When FCM push is active, commands wake devices within seconds and fallback polling runs every 12 hours (or every 30 minutes / 60 on `low` without FCM, and every 2 minutes in Lost Mode).

### `POST /api/device/commands/ack`

Acknowledges a command. Only `pending` and `delivered` commands can be closed.

```json
{
  "commandId": "a3d5e1a2-06c4-4a1d-9a24-2f7b90cc0a11",
  "status": "completed",
  "result": { "message": "Alarm started." }
}
```

`status` is `completed`, `failed`, or `unsupported`. `result` is free-form JSON, truncated to `{ "truncated": true }` if its serialized form exceeds 4,000 characters. Unknown, already-closed, or other-device commands return `404 not_found`.

Do not acknowledge `CAPTURE_PHOTO` as completed when the request is merely shown. The server completes it when the photo is uploaded. If the person dismisses the request, the app sends `unsupported`; if it expires locally, the app sends `failed`.

### `GET|POST|DELETE /api/device/geofences`

The paired app manages only the fences that belong to the device presenting the token. There is no device id parameter; the server derives it from the bearer token.

`GET` returns `{ "geofences": [Geofence] }`. `POST` creates one:

```json
{
  "name": "Home",
  "centerLat": 51.5072,
  "centerLon": -0.1276,
  "radiusM": 250,
  "notifyOnEnter": true,
  "notifyOnExit": true
}
```

`name` is 1–60 characters, coordinates are finite and in range, and `radiusM` is 50–50,000. A device can have at most 20 fences; the 21st returns `409 geofence_limit`. Creation returns `201` with `{ "geofence": Geofence }`.

`DELETE` takes `?id=<uuid>` and returns `{ "deleted": true }`. A fence that belongs to another device returns `404 not_found`, not `403`, so ids cannot be probed. Both writes are rate-limited and audited with `via: "android"`.

While the device row is `lost`, `POST` and `DELETE` return `403 device_lost` and write an audit entry. Lost mode is enforced by the server so a person holding the phone cannot remove fences from the app.

The runtime config includes the same geometry so the app can adapt its automatic check-in interval without another round trip.

### `POST /api/device/photos`

Uploads a foreground-captured photo and completes the bound `CAPTURE_PHOTO` command.

```json
{
  "commandId": "a3d5e1a2-06c4-4a1d-9a24-2f7b90cc0a11",
  "capturedAt": "2026-10-23T13:55:00.000Z",
  "mimeType": "image/jpeg",
  "dataBase64": "/9j/4AAQSkZJRgABAQ...",
  "width": 960,
  "height": 1280
}
```

Rules:

- `mimeType` must be `image/jpeg`.
- The decoded image must start with `FF D8 FF` and be 200 bytes–1.5 MB.
- `width` and `height` are accepted for client compatibility but ignored. The server decodes the image with a 36-megapixel ceiling, applies EXIF orientation, downscales to fit 1920×1920, and re-encodes it as JPEG. EXIF, ICC and any appended data are discarded before the image is stored.
- `capturedAt` must be within the last 24 hours and not more than 10 minutes in the future.
- The command must belong to the device, be `CAPTURE_PHOTO`, and be `pending` or `delivered`.
- A command that is already completed returns `409 already_uploaded`; expired/closed commands return `410`.
- Uploads are limited to six per device per hour.

Response: `{ "photoId": "..." }`.

The server encrypts the sanitized bytes with AES-256-GCM and AAD `photo:{deviceId}`, inserts the row using the dimensions it measured, marks the command completed, and trims the oldest photos beyond 20. It also writes an audit entry.

### `POST /api/device/unpair`

Revokes the calling device. Body: `{}` (JSON content type required). Returns `{ "revoked": true }`. The Android app calls this before clearing local state; if the network fails, it still clears local data and the dashboard can revoke the device. While the device is in lost mode this returns `403 device_lost`; the owner unpairs it from the dashboard instead.

---

## Mobile account API

The mobile account API lets a paired phone see the other devices on the same account and, after a trust period, reset a lost authenticator. It is deliberately narrower than the dashboard API.

A mobile token is **not** a device token and **not** a web session:

- Scope is fixed at `devices:read account:recover`.
- It can list device summaries and read the latest location of any device on the account.
- It cannot create commands, change settings, read location history, view photos, manage geofences, or delete a device.
- Access tokens last 15 minutes. Refresh tokens last 30 days and rotate on every use.
- The phone seals both tokens with the Android Keystore; the server stores only HMACs.
- When the bound device row is `lost`, every mobile route and token refresh returns `403 device_lost`. Tracking and command delivery continue through the device token, but the phone cannot read sibling devices or use recovery.

### Linking a phone

Linking is a browser approval, not a password form inside the app. The app never sees the account password.

1. The app generates a PKCE verifier and its S256 challenge, plus a random `state`, and opens:

   ```text
   <APP_URL>/app/link-device?device=<deviceId>&challenge=<S256>&state=<random>
   ```

2. The signed-in owner reviews the device name and presses **Approve**. The page validates that the device belongs to the signed-in account.
3. `POST /api/mobile/link/approve` returns a custom-scheme callback:

   ```json
   {
     "redirectUrl": "beacon://account-linked?code=...&state=...",
     "expiresAt": "2026-10-23T14:15:00.000Z",
     "deviceName": "Pixel 7"
   }
   ```

4. The app verifies the returned `state`, keeps the verifier local, and exchanges the code.

Link codes are random 256-bit values, single-use, and expire after five minutes. The database stores only an HMAC. A wrong verifier does not consume a legitimate code.

#### `POST /api/mobile/link/approve`

Requires a verified web session, a trusted `Origin`, and JSON. This route is called by the browser page, not by the phone.

```json
{
  "deviceId": "4b0d5a9e-8f11-4d2c-a64e-1f4b7d8c9e01",
  "challenge": "43-character-base64url-SHA256",
  "state": "16-128-character-random-string"
}
```

A device that does not belong to the caller returns `404 not_found`. Approval is rate-limited to 10 per hour per user and audited.

#### `POST /api/mobile/auth/exchange`

Unauthenticated apart from the single-use code. Requires JSON.

```json
{
  "code": "single-use-link-code",
  "verifier": "43-128-character-PKCE-verifier",
  "state": "the-same-state"
}
```

```json
{
  "ok": true,
  "data": {
    "accessToken": "bc_mob_...",
    "refreshToken": "bc_ref_...",
    "accessExpiresAt": "2026-10-23T14:25:00.000Z",
    "refreshExpiresAt": "2026-11-22T14:10:00.000Z",
    "sessionCreatedAt": "2026-10-23T14:10:00.000Z",
    "scope": "devices:read account:recover",
    "device": { "id": "4b0d5a9e-8f11-4d2c-a64e-1f4b7d8c9e01", "name": "Pixel 7" },
    "account": { "name": "Alex", "emailMasked": "a***@example.com" }
  }
}
```

An invalid, expired, used, wrong-state, or wrong-verifier code returns `401 invalid_link`. The response never reveals which check failed. `sessionCreatedAt` is the start of the trust period used by recovery.

### Refreshing and revoking

#### `POST /api/mobile/auth/refresh`

```json
{ "refreshToken": "bc_ref_..." }
```

Returns a new access/refresh pair plus new expiry timestamps. Refresh tokens are single-use. Reusing a token that was already rotated, including losing a concurrent-refresh race, revokes the whole mobile session and returns `401 invalid_refresh`. A refresh fails if the device was revoked or the user was deleted.

#### `POST /api/mobile/auth/logout`

Optionally sends the current access token as `Authorization: Bearer bc_mob_...` and a body of `{ "refreshToken": "bc_ref_..." }`. Either credential can revoke the session. The response is uniform:

```json
{ "revoked": true }
```

A missing or already-revoked token also returns `200` with `revoked: false`, so the route cannot be used to test whether a token exists. The Android app clears its local tokens before the call, so losing the network cannot leave a usable refresh token on the phone.

### Reading linked devices

All routes below require:

```http
Authorization: Bearer bc_mob_<access-token>
Accept: application/json
```

#### `GET /api/mobile/devices`

Returns every active device on the account, newest activity first.

```json
{
  "ok": true,
  "data": {
    "currentDeviceId": "4b0d5a9e-8f11-4d2c-a64e-1f4b7d8c9e01",
    "serverTime": "2026-10-23T14:11:00.000Z",
    "devices": [
      {
        "id": "4b0d5a9e-8f11-4d2c-a64e-1f4b7d8c9e01",
        "name": "Pixel 7",
        "model": "Pixel 7",
        "status": "active",
        "presence": "online",
        "batteryLevel": 72,
        "isCharging": false,
        "lastSeenAt": "2026-10-23T14:10:30.000Z",
        "lastLocation": {
          "latitude": 51.5072,
          "longitude": -0.1276,
          "accuracyM": 12,
          "recordedAt": "2026-10-23T14:10:20.000Z",
          "provider": "gps",
          "isMocked": false
        }
      }
    ]
  }
}
```

`lastLocation` is `null` until the device has uploaded a fix. `presence` uses the same online/stale/offline thresholds as the dashboard. Revoked devices are omitted.

#### `GET /api/mobile/devices/:id/location`

Returns the latest fix for one device on the same account, or `location: null`.

```json
{
  "ok": true,
  "data": {
    "device": { "id": "4b0d5a9e-8f11-4d2c-a64e-1f4b7d8c9e01", "name": "Pixel 7" },
    "serverTime": "2026-10-23T14:11:00.000Z",
    "location": { "...": "LocationDto" }
  }
}
```

A device belonging to another account returns `404 not_found`, not `403`.

### Managing linked phones from the web

These routes require a fully authenticated web session and a trusted `Origin` for the delete.

#### `GET /api/mobile/sessions`

Lists active mobile links for the signed-in account:

```json
{
  "ok": true,
  "data": {
    "sessions": [
      {
        "id": "0f26e1c4-6aef-4d63-9d8f-3d2a1b7c4e10",
        "deviceId": "4b0d5a9e-8f11-4d2c-a64e-1f4b7d8c9e01",
        "deviceName": "Pixel 7",
        "device": "Android · Chrome",
        "userAgent": "Beacon/0.1.9 (Android 16)",
        "createdAt": "2026-10-16T09:00:00.000Z",
        "lastUsedAt": "2026-10-23T14:10:00.000Z",
        "accessExpiresAt": "2026-10-23T14:25:00.000Z",
        "refreshExpiresAt": "2026-11-22T14:10:00.000Z",
        "recoveryEligible": true
      }
    ]
  }
}
```

`recoveryEligible` is true once the link is at least seven days old.

#### `DELETE /api/mobile/sessions/:id`

Revokes one mobile link for the account. Returns `{ "revoked": true }`; a link belonging to another account returns `404 not_found`. Revocation is immediate for both the access and refresh token.

### Tier 1 recovery: reset MFA from a linked phone

#### `POST /api/mobile/recovery/mfa-reset`

Requires a mobile access token with `account:recover`, a link at least seven days old, and JSON.

```json
{
  "password": "the account password",
  "confirm": "RESET"
}
```

The server verifies the password against the account hash. The literal `confirm` value makes an accidental request from a future client fail closed.

On success:

```json
{
  "ok": true,
  "data": {
    "mfaEnrollmentRequired": true,
    "message": "Two-factor authentication was reset. Sign in on the web with your password to enroll a new authenticator."
  }
}
```

The reset:

- removes the TOTP secret, email OTP setting, recovery codes, and pending MFA challenges;
- sets `mfaEnrollmentRequired`, so the next web sign-in must enroll a new factor;
- revokes every web session and every other mobile link;
- keeps the performing phone linked, so it can still read device locations;
- records an audit entry and emails the account owner.

This is **MFA reset only**. It does not change the password, and it is not available from a device-pairing token. A wrong password returns `401 invalid_password`; a link younger than seven days returns `403 recovery_not_ready`; an account with no factor enabled returns `409 mfa_not_enabled`. The route is limited to three attempts per hour per link and five per day per account.

---

## Operational endpoints

### `GET /api/health/live`

Liveness probe. Does not touch the database.

```json
{ "status": "ok" }
```

Returns `200` with `Cache-Control: no-store`.

### `GET /api/health`

Readiness probe. Executes `select 1` against Postgres.

```json
{ "status": "ok", "service": "beacon", "time": "2026-10-23T14:10:00.000Z" }
```

Returns `503` with `{ "status": "degraded", "service": "beacon" }` if the database is unreachable. The health endpoints deliberately do not use the `{ ok, data }` envelope.

### `GET /api/app/update`

Public update manifest used by the Android app. No authentication is required.

When no update source is configured, or the upstream manifest cannot be fetched or parsed, the route returns `200` with updates disabled:

```json
{ "ok": true, "data": { "enabled": false } }
```

When configured:

```json
{
  "ok": true,
  "data": {
    "enabled": true,
    "versionName": "0.1.9",
    "apkUrl": "https://github.com/example/beacon/releases/download/v0.1.9/beacon.apk",
    "sha256": "e246372760eeb1a8c89f551668ae955943cc6112953bc952e17b24d2effa9d5c",
    "sizeBytes": 24959555,
    "notes": "Release notes..."
  }
}
```

`BEACON_ANDROID_UPDATE_MANIFEST_URL` may point at a simple `{ versionName, apkUrl, sha256, sizeBytes?, notes? }` document or a GitHub `releases/latest` response. In the simple form, an omitted `sizeBytes` is reported as `0` and omitted `notes` as an empty string. In the GitHub form the server reads the `beacon.apk` and `beacon.apk.sha256` release assets. The explicit `BEACON_ANDROID_VERSION`, `BEACON_ANDROID_APK_URL`, and `BEACON_ANDROID_APK_SHA256` triple is used only when the manifest URL is unset; that form reports `sizeBytes: 0` and empty `notes`. If the manifest URL is set but the upstream fetch or parse fails, the route returns `enabled: false` rather than falling back to the explicit triple.

The route accepts only HTTPS URLs, caps the manifest at 256 KB, caps `sizeBytes` at 250 MB, and truncates notes to 2,000 characters. Responses are cached for 300 seconds (`public, max-age=300, s-maxage=300, stale-while-revalidate=600`), and the upstream manifest and checksum file are cached for 900 seconds. After replacing a release asset, allow up to 15 minutes for the public response to change. Network failures, timeouts, and malformed manifests degrade to `enabled: false` rather than an error status.

### `GET|POST /api/cron/maintenance`

Protected by `Authorization: Bearer <CRON_SECRET>`. `CRON_SECRET` must be at least 24 characters. If it is unset, the route returns `503 cron_disabled`; a wrong or missing token returns `401`.

The route is idempotent and safe to call frequently. It:

1. Deletes expired sessions, pending MFA challenges, email tokens/codes, pairing codes, mobile link codes, device reconnect codes, rate-limit rows, and expired or revoked mobile sessions.
2. Deletes locations older than `LOCATION_RETENTION_DAYS`.
3. Deletes photos older than 30 days.
4. Deletes audit logs older than `AUDIT_RETENTION_DAYS` and email logs older than 90 days.
5. Deletes geofence events older than 180 days.
6. Marks stale `pending`/`delivered` commands `expired`.
7. Retries geofence emails for events whose `notified_at` is still null (last 24 hours, at most 50 per run) and returns the count.
8. Sends offline alerts and returns the count.

```json
{
  "ok": true,
  "data": {
    "ranAt": "2026-10-23T03:00:00.000Z",
    "alertsSent": 1,
    "geofenceRetries": 0
  }
}
```

On a VPS, the supplied `beacon-maintenance.timer` calls it every 10 minutes. On Vercel Hobby, the built-in cron runs only once per day; add an external scheduler every 5–15 minutes. Never put the secret in a query string.

---

## Error codes

| Code | Typical status | Meaning |
| --- | --- | --- |
| `invalid_json` | 400 | Body is not valid JSON |
| `validation_error` | 422 | Zod validation failed; inspect `details` |
| `method_not_allowed` | 405 | Wrong HTTP method |
| `unsupported_media_type` | 415 | Content type is not JSON |
| `payload_too_large` | 413 | Body exceeds the route limit |
| `origin_required` | 403 | Mutation has no `Origin` header |
| `origin_rejected` | 403 | Origin or `Sec-Fetch-Site` is not trusted |
| `unauthorized` | 401 | No valid web session or device token |
| `invalid_credentials` | 401 | Wrong email/password, or account locked |
| `mfa_expired` | 401 | MFA challenge expired or too many attempts |
| `invalid_code` | 401 | TOTP, email OTP, or recovery code rejected |
| `method_unavailable` | 403 | Requested MFA method is not enabled |
| `invalid_token` | 400 | Email verification/reset token invalid or used |
| `weak_password` | 422 | Password policy failure |
| `breached_password` | 422 | Password found in HIBP |
| `invalid_password` | 400 | Current password was wrong |
| `invalid_link` | 401 | Mobile link code invalid, expired, used, or failed PKCE/state |
| `invalid_reconnect` | 401 | Reconnect code invalid, expired, used, or failed PKCE/state/install match |
| `install_mismatch` | 409 | Selected device row already belongs to a different install |
| `install_in_use` | 409 | Install fingerprint is already bound to another active device |
| `invalid_refresh` | 401 | Mobile refresh token invalid, expired, rotated, or replayed |
| `recovery_not_ready` | 403 | Linked phone has not completed the seven-day trust period |
| `mfa_not_enabled` | 409 | MFA reset requested on an account with no factor enabled |
| `already_enabled` | 409 | TOTP already enabled |
| `not_enabled` | 409 | TOTP not enabled |
| `setup_required` | 400 | TOTP setup must start first |
| `invalid_pairing_code` | 400 | Code invalid, expired, used, or account unverified |
| `device_limit` | 409 | Account reached `MAX_DEVICES_PER_USER` |
| `not_found` | 404 | Resource missing or not owned by caller |
| `rate_limited` | 429 | Rate limit exceeded; see `Retry-After` |
| `invalid_query` | 422 | Location query is invalid |
| `geofence_limit` | 409 | More than 20 geofences on one device |
| `command_expired` | 410 | Command TTL elapsed |
| `command_closed` | 410 | Command is not pending/delivered |
| `already_uploaded` | 409 | Photo command already completed |
| `invalid_photo` | 422 | Empty/oversized image |
| `unsupported_photo` | 415 | Bytes are not JPEG |
| `invalid_capture_time` | 422 | Photo timestamp outside the 24-hour window |
| `email_delivery_failed` | 502 | No provider accepted the message |
| `cron_disabled` | 503 | `CRON_SECRET` is not configured |
| `internal_error` | 500 | Unexpected failure; check server logs |

---

## Worked flows

### Pair an Android device

```bash
# 1. Dashboard creates a code (session cookie required)
curl -sS https://beacon.example.com/api/devices/pairing-code \
  -H 'Origin: https://beacon.example.com' \
  -H 'Content-Type: application/json' \
  -b cookies.txt \
  -d '{}'

# 2. App exchanges it for a device token
curl -sS https://beacon.example.com/api/device/pair \
  -H 'Content-Type: application/json' \
  -d '{"code":"K7QM-3XPD","name":"Pixel 7"}'
```

The app stores `token` in the Keystore and uses it for every subsequent request. The dashboard never sees the token again.

### Reconnect a reinstalled phone

```bash
# 1. The signed-in browser approves the device the phone claims to be
curl -sS https://beacon.example.com/api/device/reconnect/approve \
  -H 'Origin: https://beacon.example.com' \
  -H 'Content-Type: application/json' \
  -b cookies.txt \
  -d '{"deviceId":"'$DEVICE_ID'","challenge":"'$S256'","state":"'$STATE'","installHash":"'$INSTALL_HASH'"}'

# 2. The returned beacon://reconnected URL opens the app, which exchanges it
curl -sS https://beacon.example.com/api/device/reconnect/exchange \
  -H 'Content-Type: application/json' \
  -d '{"code":"'$CODE'","verifier":"'$VERIFIER'","state":"'$STATE'","installHash":"'$INSTALL_HASH'"}'
```

The exchanged device token replaces the old one; the same device row, history, and geofences remain. The response also carries a fresh mobile session, so Find My works without a second browser approval.

### Upload an offline batch and receive commands

```bash
curl -sS https://beacon.example.com/api/device/locations \
  -H "Authorization: Bearer $BEACON_DEVICE_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"points":[{"id":"0f26e1c4-6aef-4d63-9d8f-3d2a1b7c4e10","recordedAt":"2026-10-23T14:09:30.000Z","latitude":51.5072,"longitude":-0.1276,"accuracyM":12.5}]}'
```

If the response is successful, delete those queue rows locally. If the request times out after the server committed, retry: the `(device_id, client_point_id)` constraint turns the retry into `duplicates`.

### Trigger and acknowledge a ring

```bash
curl -sS https://beacon.example.com/api/devices/$DEVICE_ID/commands \
  -H 'Origin: https://beacon.example.com' \
  -H 'Content-Type: application/json' \
  -b cookies.txt \
  -d '{"type":"RING"}'

# The device claims it on its next upload/heartbeat/poll, then:
curl -sS https://beacon.example.com/api/device/commands/ack \
  -H "Authorization: Bearer $BEACON_DEVICE_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"commandId":"'$COMMAND_ID'","status":"completed","result":{"message":"Alarm started."}}'
```

---

## Compatibility notes

- Field additions are non-breaking. Clients should ignore unknown fields.
- `CAPTURE_PHOTO` is intentionally human-in-the-loop. A server-side or app-side attempt to capture without a foreground user action is unsupported, not a bug.
- `fallbackSmsNumber` is returned only to the authenticated device, decrypted from `devices.fallback_sms_enc`. It is never included in dashboard responses, which expose only `fallbackSmsConfigured`.
- Location history is returned in ascending time order for map rendering; command history is newest first.
- A mobile account token is read-only plus recovery. It cannot issue commands, change settings, or read history, even for its own device.
- The Android client is the reference device implementation. A future iOS or Windows client can implement the same device endpoints without changes to the server contract.
