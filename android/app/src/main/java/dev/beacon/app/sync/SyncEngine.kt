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
    MANUAL_SYNC,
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

        // Snapshot scheduler inputs before local geofence observations or server
        // config updates modify them so fence crossings always reschedule work.
        val intervalBefore = prefs.effectiveIntervalMinutes()
        val profileBefore = prefs.trackingProfile
        val lostModeBefore = prefs.lostMode
        val fencesBefore = prefs.geofences

        var point = providedPoint
        if (point == null &&
            trigger != SyncTrigger.COMMAND_POLL &&
            trigger != SyncTrigger.COMMAND_URGENT &&
            trigger != SyncTrigger.MANUAL_SYNC &&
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
            recordPointObservation(point, trigger, enqueueIfNew = true)
        }

        val hasInternet = DeviceStatusReader.hasInternet(context)
        val commands = loadPersistedCommands().toMutableList()
        var latestConfig: DeviceConfig? = null
        var latestPoint: LocationPoint? = point
        var networkFailure = !hasInternet
        var retry = !hasInternet && (
            trigger == SyncTrigger.COMMAND_POLL ||
                trigger == SyncTrigger.COMMAND_URGENT ||
                trigger == SyncTrigger.MANUAL ||
                trigger == SyncTrigger.MANUAL_SYNC ||
                trigger == SyncTrigger.FENCE_VERIFY
            )
        var sentSomething = false
        var sentTelemetry = false
        var droppedCount = 0
        var droppedMessage: String? = null

        if (hasInternet) {
            var batches = 0
            while (queue.count() > 0 && batches < MAX_FLUSH_BATCHES) {
                batches += 1
                when (val result = flushQueue(pairing.serverUrl, pairing.token, status)) {
                    is FlushResult.Success -> {
                        commands += result.commands
                        if (result.config != null) latestConfig = result.config
                        sentSomething = true
                        sentTelemetry = true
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

            val nowMs = System.currentTimeMillis()
            val pendingFcm = prefs.fcmToken?.takeIf { !prefs.fcmTokenSynced }
            val heartbeatDue = !sentTelemetry && (
                trigger == SyncTrigger.MANUAL_SYNC ||
                    (trigger == SyncTrigger.PERIODIC &&
                        nowMs - prefs.lastHeartbeatAt >= PERIODIC_HEARTBEAT_MIN_GAP_MS) ||
                    nowMs - prefs.lastHeartbeatAt >= HEARTBEAT_INTERVAL_MS ||
                    pendingFcm != null
                )
            if (!retry && heartbeatDue) {
                when (
                    val result = sendHeartbeat(pairing.serverUrl, pairing.token, status, pendingFcm)
                ) {
                    is ApiResult.Success -> {
                        commands += result.value.commands
                        latestConfig = result.value.config
                        sentSomething = true
                        sentTelemetry = true
                        val syncedAt = System.currentTimeMillis()
                        prefs.lastSyncAt = syncedAt
                        prefs.lastHeartbeatAt = syncedAt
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
                        latestConfig = result.value.config
                        sentSomething = true
                        prefs.lastSyncAt = System.currentTimeMillis()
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
            prefs.lastError = formatOfflineError()
        } else if (droppedCount > 0) {
            prefs.lastError = formatDroppedError(droppedCount, droppedMessage)
        }

        latestConfig?.let { applyConfigPrefs(it, latestPoint) }

        val dedupedCommands = commands.distinctBy { it.id }
        savePersistedCommands(dedupedCommands)

        val remainingCommands = mutableListOf<DeviceCommand>()
        var hasExtraClaimedCommands = false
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
                    outcome.capturedPoint?.let { captured ->
                        latestPoint = captured
                        recordPointObservation(captured, SyncTrigger.MANUAL, enqueueIfNew = false)
                    }
                    // Upload queued points or forced telemetry before acknowledging
                    // LOCATE_NOW / SYNC_NOW so the dashboard sees the fresh data as
                    // soon as the command turns "completed".
                    if (outcome.needsFlush && hasInternet && queue.count() > 0) {
                        var batches = 0
                        while (queue.count() > 0 && batches < MAX_FLUSH_BATCHES) {
                            batches += 1
                            when (val result = flushQueue(pairing.serverUrl, pairing.token, status)) {
                                is FlushResult.Success -> {
                                    val flushedAt = System.currentTimeMillis()
                                    prefs.lastSyncAt = flushedAt
                                    prefs.lastHeartbeatAt = flushedAt
                                    sentSomething = true
                                    sentTelemetry = true
                                    if (result.commands.isNotEmpty()) {
                                        remainingCommands += result.commands
                                        hasExtraClaimedCommands = true
                                    }
                                    if (result.config != null) {
                                        latestConfig = result.config
                                        applyConfigPrefs(result.config, latestPoint)
                                    }
                                    if (result.dropped > 0) {
                                        droppedCount += result.dropped
                                        droppedMessage = result.message
                                        prefs.lastError = formatDroppedError(droppedCount, droppedMessage)
                                    } else {
                                        prefs.lastError = null
                                    }
                                }
                                is FlushResult.Failure -> {
                                    if (result.revoked) {
                                        handleRevoked()
                                        onStateChanged()
                                        return Outcome.Stopped
                                    }
                                    networkFailure = networkFailure || result.networkFailure
                                    retry = retry || result.retry
                                    if (result.networkFailure) {
                                        prefs.lastError = formatOfflineError()
                                    }
                                    break
                                }
                            }
                        }
                    } else if (outcome.forceTelemetry && !sentTelemetry && hasInternet && !retry) {
                        val pendingFcm = prefs.fcmToken?.takeIf { !prefs.fcmTokenSynced }
                        when (
                            val hb = sendHeartbeat(pairing.serverUrl, pairing.token, status, pendingFcm)
                        ) {
                            is ApiResult.Success -> {
                                if (hb.value.commands.isNotEmpty()) {
                                    remainingCommands += hb.value.commands
                                    hasExtraClaimedCommands = true
                                }
                                latestConfig = hb.value.config
                                applyConfigPrefs(hb.value.config, latestPoint)
                                sentSomething = true
                                sentTelemetry = true
                                val syncedAt = System.currentTimeMillis()
                                prefs.lastSyncAt = syncedAt
                                prefs.lastHeartbeatAt = syncedAt
                                if (pendingFcm != null && !hb.value.failover) {
                                    prefs.fcmTokenSynced = true
                                }
                                prefs.lastError = null
                            }
                            is ApiResult.Failure -> {
                                if (hb.kind == FailureKind.UNAUTHORIZED) {
                                    handleRevoked()
                                    onStateChanged()
                                    return Outcome.Stopped
                                }
                                if (hb.kind == FailureKind.NETWORK) networkFailure = true
                                if (hb.kind == FailureKind.NETWORK ||
                                    hb.kind == FailureKind.RATE_LIMITED ||
                                    hb.kind == FailureKind.HTTP
                                ) {
                                    retry = true
                                }
                                prefs.lastError = hb.message
                            }
                        }
                    }

                    if (!hasInternet || (outcome.forceTelemetry && !sentTelemetry && retry)) {
                        remainingCommands += command
                        continue
                    }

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
        savePersistedCommands(remainingCommands.distinctBy { it.id })

        syncScheduleIfNeeded(
            intervalBefore = intervalBefore,
            profileBefore = profileBefore,
            lostModeBefore = lostModeBefore,
            fencesBefore = fencesBefore,
        )

        if (hasExtraClaimedCommands) {
            TrackingScheduler.syncUrgent(context, commandOnly = true)
        } else if (trigger == SyncTrigger.PERIODIC && networkFailure && !retry) {
            TrackingScheduler.syncUrgent(
                context,
                commandOnly = queue.count() == 0,
                requireNetwork = true,
            )
        }

        onStateChanged()

        if (retry) {
            return Outcome.Retry(
                prefs.lastError ?: "The server could not be reached. It will retry.",
            )
        }
        if (!sentSomething && queue.count() == 0 && latestPoint == null) {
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

    private fun formatOfflineError(): String = if (queue.count() > 0) {
        "Offline. ${queue.count()} location points are waiting to upload."
    } else {
        "Offline. Tracking continues and will sync when the connection returns."
    }

    private fun formatDroppedError(count: Int, message: String?): String = buildString {
        append(count)
        append(" queued point")
        if (count != 1) append("s")
        append(" could not be accepted and were removed")
        message?.takeIf { it.isNotBlank() }?.let {
            append(": ")
            append(it.take(160))
        }
        append('.')
    }

    private fun observeGeofenceAndVerify(observed: LocationPoint) {
        val decision = prefs.observeGeofence(
            latitude = observed.latitude,
            longitude = observed.longitude,
            accuracyM = observed.accuracyM,
            recordedAt = observed.recordedAt,
        )
        if (decision.reason == GeofenceDecisionReason.PENDING &&
            prefs.instantFenceAlerts &&
            !TrackingScheduler.shouldRunForegroundService(prefs)
        ) {
            TrackingScheduler.verifyFenceSoon(context, delaySeconds = 25L, forceFresh = true)
        }
    }

    private fun recordPointObservation(
        observed: LocationPoint,
        observedTrigger: SyncTrigger,
        enqueueIfNew: Boolean,
    ) {
        if (!observed.isMocked && observedTrigger != SyncTrigger.LAST_GASP) {
            prefs.recordStationaryFix(
                latitude = observed.latitude,
                longitude = observed.longitude,
                speedMps = observed.speedMps?.toFloat(),
                recordedAtMs = observed.recordedAt,
                accuracyM = observed.accuracyM,
            )
        }
        observeGeofenceAndVerify(observed)
        val signature = "${observed.recordedAt}|${observed.latitude}|${observed.longitude}|${observed.accuracyM}"
        if (enqueueIfNew) {
            if (prefs.lastQueuedFixSignature != signature) {
                queue.enqueue(observed)
                prefs.lastQueuedFixSignature = signature
            }
        } else {
            prefs.lastQueuedFixSignature = signature
        }
    }

    private suspend fun sendHeartbeat(
        serverUrl: String,
        token: String,
        status: DeviceStatus,
        pendingFcm: String?,
    ) = api.heartbeat(
        serverUrl = serverUrl,
        token = token,
        batteryLevel = status.batteryLevel,
        isCharging = status.isCharging,
        networkType = status.networkType,
        simState = status.simState,
        appVersion = BuildConfig.VERSION_NAME,
        androidVersion = android.os.Build.VERSION.RELEASE,
        fcmToken = pendingFcm,
        cadence = prefs.cadenceReport(status.isCharging),
    )

    private fun applyConfigPrefs(config: DeviceConfig, point: LocationPoint?) {
        prefs.offlineAlertMinutes = config.offlineAlertMinutes
        if (config.fallbackSmsProvided) {
            prefs.fallbackSmsNumber = config.fallbackSmsNumber
        }

        if (!config.mobileSessionActive && prefs.mobileSession != null) {
            prefs.mobileSession = null
        }

        if (prefs.trackingProfile != config.trackingProfile) {
            prefs.trackingProfile = config.trackingProfile
        }

        // Update lost mode before scheduling: leaving lost mode must restore
        // periodic work, otherwise the phone would have no next check-in.
        if (prefs.lostMode != config.lostMode) {
            prefs.lostMode = config.lostMode
            if (!config.lostMode) {
                prefs.ownerCallbackNumber = null
            }
        }

        val fencesChanged = prefs.geofences != config.geofences
        prefs.geofences = config.geofences
        if (point != null) {
            observeGeofenceAndVerify(point)
        } else if (fencesChanged) {
            // Without a fix the current fence is unknown. Treat the device as
            // away from all fences so the next check-in is the attentive one.
            prefs.clearGeofenceState()
        }
    }

    private fun syncScheduleIfNeeded(
        intervalBefore: Int,
        profileBefore: String,
        lostModeBefore: Boolean,
        fencesBefore: List<dev.beacon.app.core.GeofenceInfo>,
    ) {
        val intervalAfter = prefs.effectiveIntervalMinutes()
        val targetPeriodic = maxOf(intervalAfter, TrackingScheduler.MIN_PERIODIC_MINUTES)
        val controlIntervalMismatch =
            (prefs.fcmTokenSynced && prefs.scheduledControlMinutes in 1..60) ||
                (!prefs.fcmTokenSynced && prefs.scheduledControlMinutes > 60)
        val periodicIntervalMismatch =
            !TrackingScheduler.shouldRunForegroundService(prefs) &&
                prefs.scheduledIntervalMinutes != targetPeriodic

        if (intervalBefore != intervalAfter ||
            profileBefore != prefs.trackingProfile ||
            lostModeBefore != prefs.lostMode ||
            fencesBefore != prefs.geofences ||
            controlIntervalMismatch ||
            periodicIntervalMismatch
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
        const val PERIODIC_HEARTBEAT_MIN_GAP_MS = 5 * 60_000L
        val PERMANENT_REJECTION_STATUSES = setOf(400, 413, 415, 422)
    }
}
