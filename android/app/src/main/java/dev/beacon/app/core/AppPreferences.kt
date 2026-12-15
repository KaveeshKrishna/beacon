package dev.beacon.app.core

import android.content.Context
import androidx.core.content.edit
import dev.beacon.app.location.StationaryMath
import dev.beacon.app.location.StationaryState
import dev.beacon.app.network.CadenceReport

data class Pairing(
    val deviceId: String,
    val token: String,
    val serverUrl: String,
    val deviceName: String,
    val ownerName: String,
)

data class PendingPhoto(
    val commandId: String,
    val expiresAt: Long,
)

data class MobileSession(
    val serverUrl: String,
    val accessToken: String,
    val refreshToken: String,
    val accessExpiresAt: Long,
    val refreshExpiresAt: Long,
    val sessionCreatedAt: Long,
    val linkedAt: Long,
    val accountName: String,
    val accountEmailMasked: String,
    val deviceId: String,
    val deviceName: String,
)

data class PendingAccountLink(
    val serverUrl: String,
    val verifier: String,
    val state: String,
    val deviceId: String,
    val createdAt: Long,
)

data class PendingReconnect(
    val serverUrl: String,
    val verifier: String,
    val state: String,
    val installHash: String,
    val createdAt: Long,
)

class AppPreferences(context: Context) {
    private val prefs = context.getSharedPreferences("beacon.preferences", Context.MODE_PRIVATE)

    fun pairing(): Pairing? {
        val deviceId = prefs.getString(KEY_DEVICE_ID, null) ?: return null
        val serverUrl = prefs.getString(KEY_SERVER_URL, null) ?: return null
        val sealedToken = prefs.getString(KEY_TOKEN, null) ?: return null
        val token = KeystoreCrypto.decryptString(sealedToken) ?: return null
        if (!token.startsWith("bc_dev_")) return null
        return Pairing(
            deviceId = deviceId,
            token = token,
            serverUrl = serverUrl,
            deviceName = prefs.getString(KEY_DEVICE_NAME, null).orEmpty(),
            ownerName = prefs.getString(KEY_OWNER_NAME, null).orEmpty(),
        )
    }

    fun savePairing(pairing: Pairing) {
        prefs.edit {
            putString(KEY_DEVICE_ID, pairing.deviceId)
            putString(KEY_SERVER_URL, pairing.serverUrl)
            putString(KEY_TOKEN, KeystoreCrypto.encryptString(pairing.token))
            putString(KEY_DEVICE_NAME, pairing.deviceName)
            putString(KEY_OWNER_NAME, pairing.ownerName)
            putBoolean(KEY_AUTH_REVOKED, false)
            putString(KEY_LAST_ERROR, null)
            // A mobile session is issued for one account and server. A new
            // pairing invalidates any old link even if the server is the same.
            remove(KEY_MOBILE_SESSION)
            remove(KEY_PENDING_ACCOUNT_LINK)
            remove(KEY_PENDING_RECONNECT)
            remove(KEY_PENDING_COMMANDS)
            putBoolean(KEY_FCM_SYNCED, false)
        }
    }

    fun clearPairing() {
        prefs.edit().clear().apply()
    }

    val isPaired: Boolean
        get() = pairing() != null

    fun markAuthRevoked() {
        prefs.edit {
            putBoolean(KEY_AUTH_REVOKED, true)
            putBoolean(KEY_FCM_SYNCED, false)
            remove(KEY_PENDING_COMMANDS)
        }
    }

    val authRevoked: Boolean
        get() = prefs.getBoolean(KEY_AUTH_REVOKED, false)

    fun clearAuthRevoked() {
        prefs.edit { putBoolean(KEY_AUTH_REVOKED, false) }
    }

    /**
     * A narrow account session issued by the link flow. It is separate from the
     * device bearer token and is bound to this one device, so it can read the
     * account's device list but cannot change tracking settings or send
     * commands. Both tokens are sealed together as one Keystore blob.
     */
    var mobileSession: MobileSession?
        get() {
            val sealed = prefs.getString(KEY_MOBILE_SESSION, null) ?: return null
            val raw = KeystoreCrypto.decryptString(sealed) ?: return null
            return try {
                val json = org.json.JSONObject(raw)
                val session = MobileSession(
                    serverUrl = json.optString("server"),
                    accessToken = json.optString("access"),
                    refreshToken = json.optString("refresh"),
                    accessExpiresAt = json.optLong("accessExpires", 0L),
                    refreshExpiresAt = json.optLong("refreshExpires", 0L),
                    sessionCreatedAt = json.optLong("created", 0L),
                    linkedAt = json.optLong("linkedAt", 0L),
                    accountName = json.optString("accountName").take(80),
                    accountEmailMasked = json.optString("emailMasked").take(120),
                    deviceId = json.optString("deviceId"),
                    deviceName = json.optString("deviceName").take(80),
                )
                val valid = session.serverUrl.startsWith("https://") &&
                    session.accessToken.startsWith("bc_mob_") &&
                    session.accessToken.length <= 200 &&
                    session.refreshToken.startsWith("bc_ref_") &&
                    session.refreshToken.length <= 200 &&
                    session.accessExpiresAt > 0 &&
                    session.refreshExpiresAt > 0 &&
                    session.sessionCreatedAt > 0 &&
                    session.linkedAt > 0 &&
                    session.deviceId.isNotBlank()
                session.takeIf { valid }
            } catch (_: Exception) {
                null
            }
        }
        set(value) {
            prefs.edit {
                if (value == null) {
                    remove(KEY_MOBILE_SESSION)
                } else {
                    val json = org.json.JSONObject().apply {
                        put("server", value.serverUrl)
                        put("access", value.accessToken)
                        put("refresh", value.refreshToken)
                        put("accessExpires", value.accessExpiresAt)
                        put("refreshExpires", value.refreshExpiresAt)
                        put("created", value.sessionCreatedAt)
                        put("linkedAt", value.linkedAt)
                        put("accountName", value.accountName.take(80))
                        put("emailMasked", value.accountEmailMasked.take(120))
                        put("deviceId", value.deviceId)
                        put("deviceName", value.deviceName.take(80))
                    }
                    putString(
                        KEY_MOBILE_SESSION,
                        KeystoreCrypto.encryptString(json.toString()),
                    )
                }
            }
        }

    /**
     * The PKCE verifier is a secret: it is generated before the browser opens
     * and must never be placed in the link URL. Only its SHA-256 challenge goes
     * to the server, so an app that steals the callback still cannot exchange
     * the code.
     */
    var pendingAccountLink: PendingAccountLink?
        get() {
            val sealed = prefs.getString(KEY_PENDING_ACCOUNT_LINK, null) ?: return null
            val raw = KeystoreCrypto.decryptString(sealed) ?: return null
            return try {
                val json = org.json.JSONObject(raw)
                val pending = PendingAccountLink(
                    serverUrl = json.optString("server"),
                    verifier = json.optString("verifier"),
                    state = json.optString("state"),
                    deviceId = json.optString("deviceId"),
                    createdAt = json.optLong("createdAt", 0L),
                )
                val valid = pending.serverUrl.startsWith("https://") &&
                    pending.verifier.matches(Regex("^[A-Za-z0-9\\-._~]{43,128}$")) &&
                    pending.state.matches(Regex("^[A-Za-z0-9_-]{16,128}$")) &&
                    pending.deviceId.isNotBlank() &&
                    pending.createdAt > 0
                pending.takeIf { valid }
            } catch (_: Exception) {
                null
            }
        }
        set(value) {
            prefs.edit {
                if (value == null) {
                    remove(KEY_PENDING_ACCOUNT_LINK)
                } else {
                    val json = org.json.JSONObject().apply {
                        put("server", value.serverUrl)
                        put("verifier", value.verifier)
                        put("state", value.state)
                        put("deviceId", value.deviceId)
                        put("createdAt", value.createdAt)
                    }
                    putString(
                        KEY_PENDING_ACCOUNT_LINK,
                        KeystoreCrypto.encryptString(json.toString()),
                    )
                }
            }
        }

    /**
     * A reconnect attempt started from the unpaired screen. The verifier is a
     * secret and is sealed exactly like an account link verifier. The browser
     * only receives its SHA-256 challenge.
     */
    var pendingReconnect: PendingReconnect?
        get() {
            val sealed = prefs.getString(KEY_PENDING_RECONNECT, null) ?: return null
            val raw = KeystoreCrypto.decryptString(sealed) ?: return null
            return try {
                val json = org.json.JSONObject(raw)
                val pending = PendingReconnect(
                    serverUrl = json.optString("server"),
                    verifier = json.optString("verifier"),
                    state = json.optString("state"),
                    installHash = json.optString("installHash"),
                    createdAt = json.optLong("createdAt", 0L),
                )
                val valid = pending.serverUrl.startsWith("https://") &&
                    pending.verifier.matches(Regex("^[A-Za-z0-9\\-._~]{43,128}$")) &&
                    pending.state.matches(Regex("^[A-Za-z0-9_-]{16,128}$")) &&
                    pending.installHash.matches(Regex("^[a-f0-9]{64}$")) &&
                    pending.createdAt > 0
                pending.takeIf { valid }
            } catch (_: Exception) {
                null
            }
        }
        set(value) {
            prefs.edit {
                if (value == null) {
                    remove(KEY_PENDING_RECONNECT)
                } else {
                    val json = org.json.JSONObject().apply {
                        put("server", value.serverUrl)
                        put("verifier", value.verifier)
                        put("state", value.state)
                        put("installHash", value.installHash)
                        put("createdAt", value.createdAt)
                    }
                    putString(
                        KEY_PENDING_RECONNECT,
                        KeystoreCrypto.encryptString(json.toString()),
                    )
                }
            }
        }

    var lostMode: Boolean
        get() = prefs.getBoolean(KEY_LOST_MODE, false)
        set(value) = prefs.edit { putBoolean(KEY_LOST_MODE, value) }

    var trackingProfile: String
        get() = normalizeProfile(prefs.getString(KEY_TRACKING_PROFILE, null))
        set(value) = prefs.edit { putString(KEY_TRACKING_PROFILE, normalizeProfile(value)) }

    /**
     * 0 means "automatic": follow the server profile and, once geofences are
     * configured, fall back to the slow interval while the device is inside
     * one. Any other value is a user-chosen number of minutes.
     */
    var syncIntervalMinutes: Int
        get() = prefs.getInt(KEY_SYNC_INTERVAL, 0).coerceIn(0, 1440)
        set(value) = prefs.edit { putInt(KEY_SYNC_INTERVAL, value.coerceIn(0, 1440)) }

    /**
     * The interval used while the phone is outside every fence. 0 follows the
     * dashboard profile; any other value is a device-local override. Fixed
     * check-in intervals ignore this because they are obeyed exactly.
     */
    var outsideGeofenceMinutes: Int
        get() = prefs.getInt(KEY_OUTSIDE_INTERVAL, 0).coerceIn(0, 1440)
        set(value) = prefs.edit {
            putInt(KEY_OUTSIDE_INTERVAL, value.coerceIn(0, 1440))
        }

    /**
     * The interval used while the phone is inside a fence. 0 follows the
     * dashboard profile. Kept separate from the outside override so an owner
     * can make inside slow and outside fast, or the reverse.
     */
    var insideGeofenceMinutes: Int
        get() = prefs.getInt(KEY_INSIDE_INTERVAL, 0).coerceIn(0, 1440)
        set(value) = prefs.edit {
            putInt(KEY_INSIDE_INTERVAL, value.coerceIn(0, 1440))
        }

    /**
     * Opt-out foreground watcher for Automatic mode with fences. It requests a
     * coarse fix roughly every two minutes, compares it with the cached fence
     * geometry, and syncs immediately when the inside/outside state changes.
     * The cost is a visible foreground-service notification.
     */
    var instantFenceAlerts: Boolean
        get() = prefs.getBoolean(KEY_INSTANT_FENCE_ALERTS, true)
        set(value) = prefs.edit { putBoolean(KEY_INSTANT_FENCE_ALERTS, value) }

    fun effectiveIntervalMinutes(): Int {
        val inside = insideGeofenceId?.let { id ->
            geofences.any { it.id == id }
        } == true
        return TrackingIntervals.effective(
            chosenMinutes = syncIntervalMinutes,
            profile = trackingProfile,
            hasFences = geofences.isNotEmpty(),
            inside = inside,
            outsideOverride = outsideGeofenceMinutes,
            insideOverride = insideGeofenceMinutes,
        )
    }

    fun activeIntervalMinutes(isCharging: Boolean? = null): Int =
        StationaryMath.effectiveIntervalMinutes(
            baseIntervalMinutes = effectiveIntervalMinutes(),
            lostMode = lostMode,
            isCharging = isCharging,
            stationary = isStationary,
        )

    fun motionStateLabel(): String =
        StationaryMath.motionStateLabel(
            stationary = isStationary,
            hasSample = stationaryState.anchorAtMs > 0L,
        )

    fun cadenceReport(isCharging: Boolean? = null): CadenceReport {
        val insideName = insideGeofenceName
        val inside = insideName != null
        val mode = when {
            lostMode -> "lost"
            syncIntervalMinutes > 0 -> "fixed"
            else -> "automatic"
        }
        return CadenceReport(
            effectiveIntervalMinutes = activeIntervalMinutes(isCharging),
            cadenceMode = mode,
            insideGeofence = inside,
            insideGeofenceName = insideName,
            motionState = motionStateLabel(),
        )
    }

    var isStationary: Boolean
        get() = prefs.getBoolean(KEY_STATIONARY, false)
        private set(value) = prefs.edit { putBoolean(KEY_STATIONARY, value) }

    val stationaryState: StationaryState
        get() {
            val hasLat = prefs.contains(KEY_STATIONARY_LAT)
            val hasLon = prefs.contains(KEY_STATIONARY_LON)
            val lat = if (hasLat) Double.fromBits(prefs.getLong(KEY_STATIONARY_LAT, 0L)) else null
            val lon = if (hasLon) Double.fromBits(prefs.getLong(KEY_STATIONARY_LON, 0L)) else null
            return StationaryState(
                anchorLat = lat?.takeIf { it.isFinite() },
                anchorLon = lon?.takeIf { it.isFinite() },
                anchorAtMs = prefs.getLong(KEY_STATIONARY_AT, 0L),
                consecutiveFixes = prefs.getInt(KEY_STATIONARY_COUNT, 0),
                isStationary = prefs.getBoolean(KEY_STATIONARY, false),
            )
        }

    @Synchronized
    fun recordStationaryFix(
        latitude: Double,
        longitude: Double,
        speedMps: Float?,
        recordedAtMs: Long,
        accuracyM: Double,
    ): Boolean {
        val next = StationaryMath.evaluateSample(
            current = stationaryState,
            latitude = latitude,
            longitude = longitude,
            speedMps = speedMps,
            recordedAtMs = recordedAtMs,
            accuracyM = accuracyM,
        )
        saveStationaryState(next)
        return next.isStationary
    }

    @Synchronized
    fun markDeviceMoved(): Boolean {
        val current = stationaryState
        if (!current.isStationary && current.consecutiveFixes <= 1 && current.anchorLat == null) {
            return false
        }
        val wasStationary = current.isStationary
        saveStationaryState(StationaryState())
        return wasStationary
    }

    private fun saveStationaryState(state: StationaryState) {
        prefs.edit {
            if (state.anchorLat == null) remove(KEY_STATIONARY_LAT)
            else putLong(KEY_STATIONARY_LAT, state.anchorLat.toRawBits())
            if (state.anchorLon == null) remove(KEY_STATIONARY_LON)
            else putLong(KEY_STATIONARY_LON, state.anchorLon.toRawBits())
            if (state.anchorAtMs <= 0L) remove(KEY_STATIONARY_AT)
            else putLong(KEY_STATIONARY_AT, state.anchorAtMs)
            putInt(KEY_STATIONARY_COUNT, state.consecutiveFixes)
            putBoolean(KEY_STATIONARY, state.isStationary)
        }
    }

    fun automaticInsideMinutes(): Int =
        TrackingIntervals.automaticInside(trackingProfile, insideGeofenceMinutes)

    fun automaticOutsideMinutes(): Int =
        TrackingIntervals.automaticOutside(trackingProfile, outsideGeofenceMinutes)

    /**
     * Geometry of the fences known to this device, cached so the scheduler can
     * work offline. Authoritative copies live on the server.
     */
    var geofences: List<GeofenceInfo>
        get() {
            val raw = prefs.getString(KEY_GEOFENCES, null) ?: return emptyList()
            return try {
                val array = org.json.JSONArray(raw)
                buildList {
                    for (index in 0 until array.length()) {
                        val item = array.optJSONObject(index) ?: continue
                        val id = item.optString("id")
                        val name = item.optString("name")
                        val lat = item.optDouble("lat", Double.NaN)
                        val lon = item.optDouble("lon", Double.NaN)
                        val radius = item.optInt("radius", 0)
                        if (id.isBlank() || name.isBlank()) continue
                        if (!lat.isFinite() || !lon.isFinite()) continue
                        if (radius !in 50..50_000) continue
                        add(GeofenceInfo(id, name.take(60), lat, lon, radius))
                    }
                }
            } catch (_: Exception) {
                emptyList()
            }
        }
        set(value) {
            val next = value.take(20).map { fence ->
                fence.copy(
                    name = fence.name.take(60),
                    radiusM = fence.radiusM.coerceIn(50, 50_000),
                )
            }
            val changed = next != geofences
            val array = org.json.JSONArray()
            next.forEach { fence ->
                array.put(
                    org.json.JSONObject()
                        .put("id", fence.id)
                        .put("name", fence.name)
                        .put("lat", fence.centerLat)
                        .put("lon", fence.centerLon)
                        .put("radius", fence.radiusM),
                )
            }
            prefs.edit { putString(KEY_GEOFENCES, array.toString()) }
            // New or altered geometry needs a fresh baseline. Otherwise the
            // first fix after a list refresh could look like a crossing.
            if (changed) clearGeofenceState()
        }

    var insideGeofenceId: String?
        get() = prefs.getString(KEY_INSIDE_FENCE, null)
        private set(value) = prefs.edit {
            if (value == null) remove(KEY_INSIDE_FENCE) else putString(KEY_INSIDE_FENCE, value)
        }

    val insideGeofenceName: String?
        get() = insideGeofenceId?.let { id ->
            geofences.firstOrNull { it.id == id }?.name
        }

    /** Confirmed and pending fence state, including the fix watermark. */
    val geofenceState: GeofenceState
        get() = GeofenceState(
            insideFenceId = insideGeofenceId,
            pendingInside = when (prefs.getInt(KEY_GEOFENCE_PENDING_INSIDE, -1)) {
                1 -> true
                0 -> false
                else -> null
            },
            pendingSince = prefs.getLong(KEY_GEOFENCE_PENDING_SINCE, 0L)
                .takeIf { it > 0L },
            lastFixAt = prefs.getLong(KEY_GEOFENCE_LAST_FIX, 0L)
                .takeIf { it > 0L },
        )

    private fun saveGeofenceState(state: GeofenceState) {
        prefs.edit {
            if (state.insideFenceId == null) {
                remove(KEY_INSIDE_FENCE)
            } else {
                putString(KEY_INSIDE_FENCE, state.insideFenceId)
            }
            if (state.pendingInside == null) {
                remove(KEY_GEOFENCE_PENDING_INSIDE)
            } else {
                putInt(KEY_GEOFENCE_PENDING_INSIDE, if (state.pendingInside) 1 else 0)
            }
            if (state.pendingSince == null) {
                remove(KEY_GEOFENCE_PENDING_SINCE)
            } else {
                putLong(KEY_GEOFENCE_PENDING_SINCE, state.pendingSince)
            }
            if (state.lastFixAt == null) {
                remove(KEY_GEOFENCE_LAST_FIX)
            } else {
                putLong(KEY_GEOFENCE_LAST_FIX, state.lastFixAt)
            }
        }
    }

    /**
     * Establishes or refreshes the cached fence state from a fix without
     * reporting a crossing. Used when the server config arrives with a fresh
     * point and right after a fence is created.
     */
    @Synchronized
    fun updateGeofenceState(
        latitude: Double,
        longitude: Double,
        accuracyM: Double,
        recordedAt: Long,
    ) {
        val current = geofenceState
        val decision = GeofenceEvaluator.evaluate(
            current = current,
            fences = geofences,
            latitude = latitude,
            longitude = longitude,
            accuracyM = accuracyM,
            recordedAt = recordedAt,
        )
        if (decision.state != current) saveGeofenceState(decision.state)
    }

    /**
     * Applies the shared noise rules to a fresh fix. A crossing is returned
     * only after the state machine confirmed it; pending edge readings do not
     * trigger an immediate upload.
     */
    @Synchronized
    fun observeGeofence(
        latitude: Double,
        longitude: Double,
        accuracyM: Double,
        recordedAt: Long,
    ): GeofenceDecision {
        val current = geofenceState
        val decision = GeofenceEvaluator.evaluate(
            current = current,
            fences = geofences,
            latitude = latitude,
            longitude = longitude,
            accuracyM = accuracyM,
            recordedAt = recordedAt,
        )
        if (decision.state != current) saveGeofenceState(decision.state)
        return decision
    }

    @Synchronized
    fun clearGeofenceState() {
        saveGeofenceState(GeofenceState())
    }

    /**
     * Bookkeeping for WorkManager: changing WorkManager's period with
     * ExistingPeriodicWorkPolicy.UPDATE keeps the original schedule, so the
     * scheduler re-enqueues only when the requested interval really changed.
     */
    var scheduledIntervalMinutes: Int
        get() = prefs.getInt(KEY_SCHEDULED_INTERVAL, -1)
        set(value) = prefs.edit { putInt(KEY_SCHEDULED_INTERVAL, value) }

    /**
     * The control-worker period that is currently enqueued. It follows the
     * tracking profile (30 minutes for `low`, 15 otherwise), so a profile
     * change must re-enqueue the worker the same way a check-in change does.
     */
    var scheduledControlMinutes: Int
        get() = prefs.getInt(KEY_SCHEDULED_CONTROL, -1)
        set(value) = prefs.edit { putInt(KEY_SCHEDULED_CONTROL, value) }

    /**
     * Screenshots and the recent-apps thumbnail are blocked by default because
     * they can leak coordinates. The owner can opt in from the app.
     */
    var allowScreenshots: Boolean
        get() = prefs.getBoolean(KEY_ALLOW_SCREENSHOTS, false)
        set(value) = prefs.edit { putBoolean(KEY_ALLOW_SCREENSHOTS, value) }

    /**
     * Opt-in countermeasure for a pulled SIM tray. Locking the screen keeps
     * the encrypted app data behind the owner's PIN; it is not a remote wipe
     * and it does not stop a determined thief.
     */
    var lockOnSimRemoval: Boolean
        get() = prefs.getBoolean(KEY_LOCK_ON_SIM_REMOVAL, false)
        set(value) = prefs.edit { putBoolean(KEY_LOCK_ON_SIM_REMOVAL, value) }

    /** Whether a usable SIM has been observed, so a transition can be detected. */
    var simWasReady: Boolean
        get() = prefs.getBoolean(KEY_SIM_WAS_READY, false)
        set(value) = prefs.edit { putBoolean(KEY_SIM_WAS_READY, value) }

    var lastSyncAt: Long
        get() = prefs.getLong(KEY_LAST_SYNC, 0L)
        set(value) = prefs.edit { putLong(KEY_LAST_SYNC, value) }

    /**
     * Signature of the last fix handed to the upload queue. `lastKnownLocation`
     * can return the same fix on consecutive checks; without this the queue
     * would fill with byte-identical points.
     */
    var lastQueuedFixSignature: String?
        get() = prefs.getString(KEY_LAST_QUEUED_FIX, null)
        set(value) = prefs.edit {
            if (value == null) remove(KEY_LAST_QUEUED_FIX)
            else putString(KEY_LAST_QUEUED_FIX, value.take(160))
        }

    var lastUpdateCheckAt: Long
        get() = prefs.getLong(KEY_LAST_UPDATE_CHECK, 0L)
        set(value) = prefs.edit { putLong(KEY_LAST_UPDATE_CHECK, value) }

    /** A version the owner chose to skip; manual checks still show it. */
    var ignoredUpdateVersion: String
        get() = prefs.getString(KEY_IGNORED_UPDATE, null).orEmpty()
        set(value) = prefs.edit { putString(KEY_IGNORED_UPDATE, value.take(32)) }

    var lastHeartbeatAt: Long
        get() = prefs.getLong(KEY_LAST_HEARTBEAT, 0L)
        set(value) = prefs.edit { putLong(KEY_LAST_HEARTBEAT, value) }

    var lastSmsAt: Long
        get() = prefs.getLong(KEY_LAST_SMS, 0L)
        set(value) = prefs.edit { putLong(KEY_LAST_SMS, value) }

    var lastError: String?
        get() = prefs.getString(KEY_LAST_ERROR, null)
        set(value) = prefs.edit { putString(KEY_LAST_ERROR, value) }

    var offlineAlertMinutes: Int
        get() = prefs.getInt(KEY_OFFLINE_MINUTES, 45).coerceIn(10, 10_080)
        set(value) = prefs.edit { putInt(KEY_OFFLINE_MINUTES, value.coerceIn(10, 10_080)) }

    var fallbackSmsNumber: String?
        get() {
            val sealed = prefs.getString(KEY_FALLBACK_SMS, null) ?: return null
            val number = KeystoreCrypto.decryptString(sealed) ?: return null
            return number.takeIf { it.matches(Regex("^\\+[1-9]\\d{6,14}$")) }
        }
        set(value) {
            prefs.edit {
                if (value.isNullOrBlank()) {
                    remove(KEY_FALLBACK_SMS)
                } else {
                    putString(KEY_FALLBACK_SMS, KeystoreCrypto.encryptString(value))
                }
            }
        }

    var lastOwnerMessage: String?
        get() {
            val sealed = prefs.getString(KEY_OWNER_MESSAGE, null) ?: return null
            return KeystoreCrypto.decryptString(sealed)?.take(200)
        }
        set(value) {
            prefs.edit {
                if (value.isNullOrBlank()) {
                    remove(KEY_OWNER_MESSAGE)
                } else {
                    putString(KEY_OWNER_MESSAGE, KeystoreCrypto.encryptString(value.take(200)))
                }
            }
        }

    var ownerCallbackNumber: String?
        get() {
            val sealed = prefs.getString(KEY_OWNER_CALLBACK, null) ?: return null
            return KeystoreCrypto.decryptString(sealed)?.take(24)
        }
        set(value) {
            prefs.edit {
                val cleaned = value?.trim()?.take(24)
                if (cleaned.isNullOrBlank()) {
                    remove(KEY_OWNER_CALLBACK)
                } else {
                    putString(KEY_OWNER_CALLBACK, KeystoreCrypto.encryptString(cleaned))
                }
            }
        }

    var fcmToken: String?
        get() {
            val sealed = prefs.getString(KEY_FCM_TOKEN, null) ?: return null
            return KeystoreCrypto.decryptString(sealed)?.take(512)
        }
        set(value) {
            val cleaned = value?.trim()?.take(512)?.takeIf { it.isNotEmpty() }
            if (cleaned == fcmToken) return
            prefs.edit {
                if (cleaned == null) {
                    remove(KEY_FCM_TOKEN)
                } else {
                    putString(KEY_FCM_TOKEN, KeystoreCrypto.encryptString(cleaned))
                }
                putBoolean(KEY_FCM_SYNCED, false)
            }
        }

    var fcmTokenSynced: Boolean
        get() = prefs.getBoolean(KEY_FCM_SYNCED, false) && fcmToken != null
        set(value) = prefs.edit { putBoolean(KEY_FCM_SYNCED, value) }

    var pendingCommandsJson: String?
        get() {
            val sealed = prefs.getString(KEY_PENDING_COMMANDS, null) ?: return null
            return KeystoreCrypto.decryptString(sealed)
        }
        set(value) {
            prefs.edit {
                if (value.isNullOrBlank()) {
                    remove(KEY_PENDING_COMMANDS)
                } else {
                    putString(KEY_PENDING_COMMANDS, KeystoreCrypto.encryptString(value.take(16_384)))
                }
            }
        }

    var lastMotionTriggerAt: Long
        get() = prefs.getLong(KEY_LAST_MOTION_TRIGGER, 0L)
        set(value) = prefs.edit { putLong(KEY_LAST_MOTION_TRIGGER, value) }

    var pendingPhoto: PendingPhoto?
        get() {
            val id = prefs.getString(KEY_PHOTO_COMMAND, null) ?: return null
            val expiresAt = prefs.getLong(KEY_PHOTO_EXPIRES, 0L)
            return PendingPhoto(id, expiresAt)
        }
        set(value) {
            prefs.edit {
                if (value == null) {
                    remove(KEY_PHOTO_COMMAND)
                    remove(KEY_PHOTO_EXPIRES)
                } else {
                    putString(KEY_PHOTO_COMMAND, value.commandId)
                    putLong(KEY_PHOTO_EXPIRES, value.expiresAt)
                }
            }
        }

    @Synchronized
    fun nextSequence(): Long {
        val next = prefs.getLong(KEY_SEQUENCE, 0L) + 1L
        prefs.edit { putLong(KEY_SEQUENCE, next) }
        return next
    }

    private fun normalizeProfile(value: String?): String = when (value) {
        "low", "balanced", "high" -> value
        else -> "balanced"
    }

    private companion object {
        const val KEY_DEVICE_ID = "device_id"
        const val KEY_TOKEN = "device_token_sealed"
        const val KEY_SERVER_URL = "server_url"
        const val KEY_DEVICE_NAME = "device_name"
        const val KEY_OWNER_NAME = "owner_name"
        const val KEY_AUTH_REVOKED = "auth_revoked"
        const val KEY_MOBILE_SESSION = "mobile_session_sealed"
        const val KEY_PENDING_ACCOUNT_LINK = "pending_account_link_sealed"
        const val KEY_PENDING_RECONNECT = "pending_reconnect_sealed"
        const val KEY_LOST_MODE = "lost_mode"
        const val KEY_TRACKING_PROFILE = "tracking_profile"
        const val KEY_SYNC_INTERVAL = "sync_interval_minutes"
        const val KEY_OUTSIDE_INTERVAL = "outside_geofence_minutes"
        const val KEY_INSIDE_INTERVAL = "inside_geofence_minutes"
        const val KEY_INSTANT_FENCE_ALERTS = "instant_fence_alerts"
        const val KEY_GEOFENCE_PENDING_INSIDE = "geofence_pending_inside"
        const val KEY_GEOFENCE_PENDING_SINCE = "geofence_pending_since"
        const val KEY_GEOFENCE_LAST_FIX = "geofence_last_fix_at"
        const val KEY_SCHEDULED_INTERVAL = "scheduled_interval_minutes"
        const val KEY_SCHEDULED_CONTROL = "scheduled_control_minutes"
        const val KEY_ALLOW_SCREENSHOTS = "allow_screenshots"
        const val KEY_LOCK_ON_SIM_REMOVAL = "lock_on_sim_removal"
        const val KEY_SIM_WAS_READY = "sim_was_ready"
        const val KEY_GEOFENCES = "geofences"
        const val KEY_INSIDE_FENCE = "inside_geofence_id"
        const val KEY_LAST_UPDATE_CHECK = "last_update_check"
        const val KEY_IGNORED_UPDATE = "ignored_update_version"
        const val KEY_LAST_SYNC = "last_sync_at"
        const val KEY_LAST_QUEUED_FIX = "last_queued_fix_signature"
        const val KEY_LAST_HEARTBEAT = "last_heartbeat_at"
        const val KEY_LAST_SMS = "last_sms_at"
        const val KEY_LAST_ERROR = "last_error"
        const val KEY_OFFLINE_MINUTES = "offline_alert_minutes"
        const val KEY_FALLBACK_SMS = "fallback_sms_sealed"
        const val KEY_OWNER_MESSAGE = "owner_message_sealed"
        const val KEY_OWNER_CALLBACK = "owner_callback_sealed"
        const val KEY_FCM_TOKEN = "fcm_token_sealed"
        const val KEY_FCM_SYNCED = "fcm_token_synced"
        const val KEY_PENDING_COMMANDS = "pending_commands_sealed"
        const val KEY_LAST_MOTION_TRIGGER = "last_motion_trigger_at"
        const val KEY_PHOTO_COMMAND = "pending_photo_command"
        const val KEY_PHOTO_EXPIRES = "pending_photo_expires"
        const val KEY_SEQUENCE = "sequence"
        const val KEY_STATIONARY_LAT = "stationary_anchor_lat_bits"
        const val KEY_STATIONARY_LON = "stationary_anchor_lon_bits"
        const val KEY_STATIONARY_AT = "stationary_anchor_at"
        const val KEY_STATIONARY_COUNT = "stationary_fix_count"
        const val KEY_STATIONARY = "stationary_flag"
    }
}
