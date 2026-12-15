package dev.beacon.app.sync

import android.content.Context
import dev.beacon.app.BuildConfig
import dev.beacon.app.core.AppPreferences
import dev.beacon.app.core.GeofenceDecisionReason
import dev.beacon.app.data.DeviceStatus
import dev.beacon.app.data.DeviceStatusReader
import dev.beacon.app.data.LocationPoint
import dev.beacon.app.data.QueueStore
import dev.beacon.app.location.LocationSampler
import dev.beacon.app.location.TrackingScheduler
import dev.beacon.app.network.ApiClient
import dev.beacon.app.network.ApiResult
import dev.beacon.app.network.DeviceConfig
import dev.beacon.app.network.DeviceCommand
import dev.beacon.app.network.FailureKind
import dev.beacon.app.notifications.NotificationHelper
import dev.beacon.app.push.FcmBridge
import dev.beacon.app.sms.SmsFallback
import dev.beacon.app.tracking.TrackingService
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject

enum class SyncTrigger {
    PERIODIC,
    MANUAL,
    LIVE,
    COMMAND_POLL,
    COMMAND_URGENT,
    FENCE_VERIFY,
    LAST_GASP,
}

class SyncEngine(
    private val context: Context,
    private val prefs: AppPreferences,
    private val queue: QueueStore,
    private val api: ApiClient,
    private val sampler: LocationSampler,
    private val commandHandler: CommandHandler,
    private val onStateChanged: () -> Unit,
) {
    sealed interface Outcome {
        data class Done(val message: String) : Outcome
        data class Retry(val message: String) : Outcome
        data object Stopped : Outcome
    }

    suspend fun run(
        trigger: SyncTrigger,
        providedPoint: LocationPoint? = null,
    ): Outcome = mutex.withLock {
        runLocked(trigger, providedPoint)
    }

    private suspend fun runLocked(
        trigger: SyncTrigger,
        providedPoint: LocationPoint?,
    ): Outcome {
        val pairing = prefs.pairing()
        if (pairing == null) return Outcome.Stopped
        if (prefs.authRevoked) return Outcome.Stopped

        var point = providedPoint
        if (point == null &&
            trigger != SyncTrigger.COMMAND_POLL &&
            trigger != SyncTrigger.COMMAND_URGENT &&
            sampler.hasForegroundPermission()
        ) {
            point = try {
                sampler.collect(
                    highAccuracy = prefs.lostMode ||
                        trigger == SyncTrigger.MANUAL ||
                        trigger == SyncTrigger.FENCE_VERIFY,
                    bypassLastKnownCache = trigger == SyncTrigger.FENCE_VERIFY ||
                        trigger == SyncTrigger.MANUAL,
                )
            } catch (_: Exception) {
                null
            }
        }
        val status = DeviceStatusReader.read(context)
        if (point != null) {
            if (!point.isMocked && trigger != SyncTrigger.LAST_GASP) {
                prefs.recordStationaryFix(
                    latitude = point.latitude,
                    longitude = point.longitude,
                    speedMps = point.speedMps?.toFloat(),
                    recordedAtMs = point.recordedAt,
                    accuracyM = point.accuracyM,
                )
            }
            val earlyFenceDecision = prefs.observeGeofence(
                latitude = point.latitude,
                longitude = point.longitude,
                accuracyM = point.accuracyM,
                recordedAt = point.recordedAt,
            )
            if (earlyFenceDecision.reason == GeofenceDecisionReason.PENDING &&
                prefs.instantFenceAlerts &&
                !TrackingScheduler.shouldRunForegroundService(prefs)
            ) {
                TrackingScheduler.verifyFenceSoon(context, delaySeconds = 25L, forceFresh = true)
            }
            val signature = "${point.recordedAt}|${point.latitude}|${point.longitude}|${point.accuracyM}"
            if (prefs.lastQueuedFixSignature != signature) {
                queue.enqueue(point)
                prefs.lastQueuedFixSignature = signature
            }
        }

        val hasInternet = DeviceStatusReader.hasInternet(context)
        val commands = loadPersistedCommands().toMutableList()
        var config: DeviceConfig? = null
        var networkFailure = !hasInternet
        var retry = !hasInternet && (
            trigger == SyncTrigger.COMMAND_POLL ||
                trigger == SyncTrigger.COMMAND_URGENT ||
                trigger == SyncTrigger.MANUAL ||
                trigger == SyncTrigger.FENCE_VERIFY
            )
        var sentSomething = false
        var droppedCount = 0
        var droppedMessage: String? = null

        if (hasInternet) {
            var batches = 0
            while (queue.count() > 0 && batches < MAX_FLUSH_BATCHES) {
                batches += 1
                when (val result = flushQueue(pairing.serverUrl, pairing.token, status)) {
                    is FlushResult.Success -> {
                        commands += result.commands
                        if (result.config != null) config = result.config
                        sentSomething = true
                        val now = System.currentTimeMillis()
                        prefs.lastError = null
                        prefs.lastSyncAt = now
                        // The location endpoint records battery, network, SIM,
                        // versions, and optional FCM token in the same write.
                        prefs.lastHeartbeatAt = now
                        if (result.dropped > 0) {
                            droppedCount += result.dropped
                            droppedMessage = result.message
                        }
                    }
                    is FlushResult.Failure -> {
                        networkFailure = result.networkFailure
                        retry = result.retry
                        if (result.revoked) {
                            handleRevoked()
                            onStateChanged()
                            return Outcome.Stopped
                        }
                        break
                    }
                }
            }

            val pendingFcm = prefs.fcmToken?.takeIf { !prefs.fcmTokenSynced }
            val heartbeatDue = !sentSomething && (
                System.currentTimeMillis() - prefs.lastHeartbeatAt >= HEARTBEAT_INTERVAL_MS ||
                    pendingFcm != null
                )
            if (!retry && heartbeatDue) {
                when (
                    val result = api.heartbeat(
                        serverUrl = pairing.serverUrl,
                        token = pairing.token,
                        batteryLevel = status.batteryLevel,
                        isCharging = status.isCharging,
                        networkType = status.networkType,
                        simState = status.simState,
                        appVersion = BuildConfig.VERSION_NAME,
                        androidVersion = android.os.Build.VERSION.RELEASE,
                        fcmToken = pendingFcm,
                        cadence = prefs.cadenceReport(status.isCharging),
                    )
                ) {
                    is ApiResult.Success -> {
                        commands += result.value.commands
                        config = result.value.config
                        sentSomething = true
                        prefs.lastHeartbeatAt = System.currentTimeMillis()
                        if (pendingFcm != null && !result.value.failover) {
                            prefs.fcmTokenSynced = true
                        }
                        prefs.lastError = null
                    }
                    is ApiResult.Failure -> {
                        if (result.kind == FailureKind.UNAUTHORIZED) {
                            handleRevoked()
                            onStateChanged()
                            return Outcome.Stopped
                        }
                        if (result.kind == FailureKind.NETWORK) networkFailure = true
                        if (result.kind == FailureKind.NETWORK ||
                            result.kind == FailureKind.RATE_LIMITED ||
                            result.kind == FailureKind.HTTP
                        ) {
                            retry = true
                        }
                        prefs.lastError = result.message
                    }
                }
            }

            // A command poll must actually reach the server even when no
            // location is due and no heartbeat is due. Without this the
            // 2-minute lost-mode loop could run for ten minutes without a
            // single request.
            if (!retry &&
                !sentSomething &&
                (trigger == SyncTrigger.COMMAND_POLL || trigger == SyncTrigger.COMMAND_URGENT)
            ) {
                when (
                    val result = api.fetchCommands(
                        serverUrl = pairing.serverUrl,
                        token = pairing.token,
                    )
                ) {
                    is ApiResult.Success -> {
                        commands += result.value.commands
                        config = result.value.config
                        sentSomething = true
                        prefs.lastError = null
                    }
                    is ApiResult.Failure -> {
                        if (result.kind == FailureKind.UNAUTHORIZED) {
                            handleRevoked()
                            onStateChanged()
                            return Outcome.Stopped
                        }
                        if (result.kind == FailureKind.NETWORK) networkFailure = true
                        if (result.kind == FailureKind.NETWORK ||
                            result.kind == FailureKind.RATE_LIMITED ||
                            result.kind == FailureKind.HTTP
                        ) {
                            retry = true
                        }
                        prefs.lastError = result.message
                    }
                }
            }
        }

        if (networkFailure && point != null) {
            SmsFallback.sendIfNeeded(context, prefs, point)
        }

        if (networkFailure) {
            prefs.lastError = if (queue.count() > 0) {
                "Offline. ${queue.count()} location points are waiting to upload."
            } else {
                "Offline. Tracking continues and will sync when the connection returns."
            }
        } else if (droppedCount > 0) {
            prefs.lastError = buildString {
                append(droppedCount)
                append(" queued point")
                if (droppedCount != 1) append("s")
                append(" could not be accepted and were removed")
                droppedMessage?.takeIf { it.isNotBlank() }?.let {
                    append(": ")
                    append(it.take(160))
                }
                append('.')
            }
        }

        config?.let { applyConfig(it, point) }

        val dedupedCommands = commands.distinctBy { it.id }
        savePersistedCommands(dedupedCommands)

        var needsAnotherFlush = false
        val remainingCommands = mutableListOf<DeviceCommand>()
        for (command in dedupedCommands) {
            val outcome = try {
                commandHandler.handle(command)
            } catch (_: Exception) {
                CommandHandler.Outcome.Ack(
                    status = "failed",
                    result = JSONObject().put("message", "The device could not run this action."),
                )
            }
            when (outcome) {
                is CommandHandler.Outcome.Deferred -> Unit
                is CommandHandler.Outcome.Ack -> {
                    needsAnotherFlush = needsAnotherFlush || outcome.needsFlush
                    val ackResult = api.acknowledge(
                        serverUrl = pairing.serverUrl,
                        token = pairing.token,
                        commandId = command.id,
                        status = outcome.status,
                        result = outcome.result,
                    )
                    // Keep the command queued locally if acknowledgment fails transiently
                    // so a killed or offline session never drops an already-claimed action.
                    if (ackResult is ApiResult.Failure &&
                        ackResult.status != 404 &&
                        ackResult.status !in PERMANENT_REJECTION_STATUSES
                    ) {
                        remainingCommands += command
                    }
                }
            }
        }
        savePersistedCommands(remainingCommands)

        if (needsAnotherFlush && hasInternet && queue.count() > 0) {
            when (val result = flushQueue(pairing.serverUrl, pairing.token, status)) {
                is FlushResult.Success -> {
                    val flushedAt = System.currentTimeMillis()
                    prefs.lastSyncAt = flushedAt
                    prefs.lastHeartbeatAt = flushedAt
                    prefs.lastError = null
                    sentSomething = true
                    result.config?.let { applyConfig(it, point) }
                }
                is FlushResult.Failure -> {
                    if (result.revoked) {
                        handleRevoked()
                        onStateChanged()
                        return Outcome.Stopped
                    }
                    retry = retry || result.retry
                }
            }
        }

        onStateChanged()

        if (retry) {
            return Outcome.Retry(
                prefs.lastError ?: "The server could not be reached. It will retry.",
            )
        }
        if (!sentSomething && queue.count() == 0 && point == null) {
            return Outcome.Done("Nothing new to sync.")
        }
        return Outcome.Done(
            if (queue.count() > 0) {
                "Sync incomplete. ${queue.count()} points remain queued."
            } else {
                "Synced with the Beacon server."
            },
        )
    }

    private suspend fun flushQueue(
        serverUrl: String,
        token: String,
        status: DeviceStatus,
    ): FlushResult {
        val pending = queue.pending(MAX_BATCH)
        if (pending.isEmpty()) {
            return FlushResult.Success(emptyList(), null)
        }
        val ids = pending.map { it.id }
        val fcmToSend = prefs.fcmToken?.takeIf { !prefs.fcmTokenSynced }
        return when (
            val result = api.sync(
                serverUrl = serverUrl,
                token = token,
                points = pending.map { it.payload },
                simState = status.simState,
                appVersion = BuildConfig.VERSION_NAME,
                androidVersion = android.os.Build.VERSION.RELEASE,
                fcmToken = fcmToSend,
                cadence = prefs.cadenceReport(status.isCharging),
            )
        ) {
            is ApiResult.Success -> {
                queue.delete(ids)
                if (fcmToSend != null && !result.value.failover) {
                    prefs.fcmTokenSynced = true
                }
                FlushResult.Success(result.value.commands, result.value.config)
            }
            is ApiResult.Failure -> {
                if (isPermanentRejection(result)) {
                    // One malformed point must not block newer history
                    // forever. Record the server's reason, drop this batch,
                    // and let the caller continue with the next one.
                    queue.delete(ids)
                    FlushResult.Success(
                        commands = emptyList(),
                        config = null,
                        dropped = ids.size,
                        message = result.message,
                    )
                } else {
                    queue.markAttempt(ids, result.message)
                    FlushResult.Failure(
                        networkFailure = result.kind == FailureKind.NETWORK,
                        retry = result.kind == FailureKind.NETWORK ||
                            result.kind == FailureKind.RATE_LIMITED ||
                            result.kind == FailureKind.HTTP,
                        revoked = result.kind == FailureKind.UNAUTHORIZED,
                    )
                }
            }
        }
    }

    /**
     * 408 (timeout), 429 (rate limit), and 5xx are transient. The remaining
     * 4xx responses mean this exact body will never be accepted, so retaining
     * it only delays newer points.
     */
    private fun isPermanentRejection(result: ApiResult.Failure): Boolean {
        val status = result.status ?: return false
        return result.kind == FailureKind.HTTP && status in PERMANENT_REJECTION_STATUSES
    }

    private fun applyConfig(config: DeviceConfig, point: LocationPoint?) {
        prefs.offlineAlertMinutes = config.offlineAlertMinutes
        if (config.fallbackSmsProvided) {
            prefs.fallbackSmsNumber = config.fallbackSmsNumber
        }

        if (!config.mobileSessionActive && prefs.mobileSession != null) {
            prefs.mobileSession = null
        }

        val intervalBefore = prefs.effectiveIntervalMinutes()
        val profileChanged = prefs.trackingProfile != config.trackingProfile
        if (profileChanged) {
            prefs.trackingProfile = config.trackingProfile
        }

        // Update lost mode before scheduling: leaving lost mode must restore
        // periodic work, otherwise the phone would have no next check-in.
        val lostModeChanged = prefs.lostMode != config.lostMode
        if (lostModeChanged) {
            prefs.lostMode = config.lostMode
            if (!config.lostMode) {
                prefs.ownerCallbackNumber = null
            }
        }

        val fencesChanged = prefs.geofences != config.geofences
        prefs.geofences = config.geofences
        if (point != null) {
            val decision = prefs.observeGeofence(
                latitude = point.latitude,
                longitude = point.longitude,
                accuracyM = point.accuracyM,
                recordedAt = point.recordedAt,
            )
            if (decision.reason == GeofenceDecisionReason.PENDING &&
                prefs.instantFenceAlerts &&
                !TrackingScheduler.shouldRunForegroundService(prefs)
            ) {
                TrackingScheduler.verifyFenceSoon(context, delaySeconds = 25L, forceFresh = true)
            }
        } else if (fencesChanged) {
            // Without a fix the current fence is unknown. Treat the device as
            // away from all fences so the next check-in is the attentive one.
            prefs.clearGeofenceState()
        }

        val controlIntervalMismatch =
            (prefs.fcmTokenSynced && prefs.scheduledControlMinutes in 1..60) ||
                (!prefs.fcmTokenSynced && prefs.scheduledControlMinutes > 60)

        if (intervalBefore != prefs.effectiveIntervalMinutes() ||
            profileChanged ||
            lostModeChanged ||
            fencesChanged ||
            controlIntervalMismatch
        ) {
            TrackingScheduler.scheduleFromPreferences(context, prefs)
        }
    }

    private fun loadPersistedCommands(): List<DeviceCommand> {
        val raw = prefs.pendingCommandsJson ?: return emptyList()
        return try {
            val array = JSONArray(raw)
            buildList(array.length()) {
                for (index in 0 until array.length()) {
                    val obj = array.optJSONObject(index) ?: continue
                    val id = obj.optString("id")
                    val type = obj.optString("type")
                    if (id.isBlank() || type.isBlank()) continue
                    add(
                        DeviceCommand(
                            id = id,
                            type = type,
                            payload = obj.optJSONObject("payload") ?: JSONObject(),
                            expiresAt = obj.optString("expiresAt"),
                        ),
                    )
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun savePersistedCommands(commands: List<DeviceCommand>) {
        if (commands.isEmpty()) {
            prefs.pendingCommandsJson = null
            return
        }
        val array = JSONArray()
        commands.forEach { cmd ->
            array.put(
                JSONObject().apply {
                    put("id", cmd.id)
                    put("type", cmd.type)
                    put("payload", cmd.payload)
                    put("expiresAt", cmd.expiresAt)
                },
            )
        }
        prefs.pendingCommandsJson = array.toString()
    }

    private fun handleRevoked() {
        prefs.markAuthRevoked()
        prefs.lastError = "This device was unpaired or revoked. Pair it again to resume."
        queue.clear()
        TrackingScheduler.cancel(context)
        TrackingService.stop(context)
        FcmBridge.clearRegistration(context)
        NotificationHelper.showRevoked(context)
    }

    private sealed interface FlushResult {
        data class Success(
            val commands: List<DeviceCommand>,
            val config: DeviceConfig?,
            val dropped: Int = 0,
            val message: String? = null,
        ) : FlushResult

        data class Failure(
            val networkFailure: Boolean,
            val retry: Boolean,
            val revoked: Boolean,
        ) : FlushResult
    }

    private companion object {
        val mutex = Mutex()
        const val MAX_BATCH = 200
        const val MAX_FLUSH_BATCHES = 5
        const val HEARTBEAT_INTERVAL_MS = 25 * 60_000L
        val PERMANENT_REJECTION_STATUSES = setOf(400, 413, 415, 422)
    }
}
