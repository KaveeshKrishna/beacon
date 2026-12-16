package dev.beacon.app.location

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import dev.beacon.app.core.AppPreferences
import dev.beacon.app.core.TrackingIntervals
import dev.beacon.app.push.FcmBridge
import dev.beacon.app.tracking.TrackingService
import dev.beacon.app.work.BeaconControlWorker
import dev.beacon.app.work.BeaconWorker
import java.util.concurrent.TimeUnit

object TrackingScheduler {
    private const val PERIODIC_WORK = "beacon.periodic-sync"
    private const val INITIAL_WORK = "beacon.initial-sync"
    private const val URGENT_WORK = "beacon.urgent-sync"
    private const val URGENT_CMD_WORK = "beacon.urgent-cmd-sync"
    private const val FENCE_CHECK_WORK = "beacon.fence-check"
    private const val CONTROL_WORK = "beacon.control-poll"
    private const val BALANCED_CONTROL_MINUTES = 30L
    private const val LOW_CONTROL_MINUTES = 60L
    private const val FCM_SAFETY_CONTROL_MINUTES = 720L

    /** WorkManager refuses periodic work shorter than this. */
    const val MIN_PERIODIC_MINUTES = 15

    /**
     * Only lost mode or an explicit check-in interval under 15 minutes needs a
     * foreground service. Instant fence alerts use Play Services GeofencingClient
     * and hardware significant-motion + Wi-Fi edge triggers instead of a 24/7
     * polling foreground service.
     */
    fun shouldRunForegroundService(prefs: AppPreferences): Boolean =
        prefs.lostMode || prefs.effectiveIntervalMinutes() in 1 until MIN_PERIODIC_MINUTES

    fun scheduleFromPreferences(
        context: Context,
        prefs: AppPreferences,
        fromBoot: Boolean = false,
    ) {
        if (prefs.pairing() == null || prefs.authRevoked) {
            cancel(context)
            return
        }

        FcmBridge.ensureRegistered(context, prefs)
        GeofenceMonitor.sync(context, prefs, force = fromBoot)
        SignificantMotionWatcher.sync(context, prefs)

        // Always keep WorkManager fallback workers armed before attempting to
        // start the foreground service. TrackingService cancels periodic work
        // only once startForeground() actually succeeds (Android 15+ forbids
        // starting location foreground services directly from BOOT_COMPLETED).
        scheduleFallbackWorkers(context, prefs)

        if (shouldRunForegroundService(prefs) && !fromBoot) {
            try {
                TrackingService.start(context)
            } catch (_: Exception) {
                // Fallback WorkManager jobs remain scheduled above.
            }
            return
        }

        if (!shouldRunForegroundService(prefs)) {
            TrackingService.stop(context)
        }
    }

    fun scheduleFallbackWorkers(context: Context, prefs: AppPreferences) {
        val interval = prefs.effectiveIntervalMinutes()
        enqueuePeriodic(context, prefs, maxOf(interval, MIN_PERIODIC_MINUTES))
        enqueueControl(context, prefs)
    }

    fun onForegroundTrackingStarted(context: Context, prefs: AppPreferences) {
        WorkManager.getInstance(context).cancelUniqueWork(PERIODIC_WORK)
        prefs.scheduledIntervalMinutes = -1
        cancelControl(context, prefs)
    }

    private fun enqueuePeriodic(
        context: Context,
        prefs: AppPreferences,
        intervalMinutes: Int,
    ) {
        val interval = intervalMinutes.coerceAtLeast(MIN_PERIODIC_MINUTES).toLong()
        val flexMinutes = TrackingIntervals.periodicFlexMinutes(intervalMinutes)
        val request = PeriodicWorkRequestBuilder<BeaconWorker>(
            interval,
            TimeUnit.MINUTES,
            flexMinutes,
            TimeUnit.MINUTES,
        )
            .setBackoffCriteria(
                BackoffPolicy.EXPONENTIAL,
                30,
                TimeUnit.SECONDS,
            )
            .build()
        val policy = if (prefs.scheduledIntervalMinutes == intervalMinutes) {
            ExistingPeriodicWorkPolicy.UPDATE
        } else {
            ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE
        }
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            PERIODIC_WORK,
            policy,
            request,
        )
        prefs.scheduledIntervalMinutes = intervalMinutes
    }

    private fun enqueueControl(context: Context, prefs: AppPreferences) {
        val minutes = when {
            prefs.fcmTokenSynced -> FCM_SAFETY_CONTROL_MINUTES
            prefs.trackingProfile == "low" -> LOW_CONTROL_MINUTES
            else -> BALANCED_CONTROL_MINUTES
        }
        val request = PeriodicWorkRequestBuilder<BeaconControlWorker>(
            minutes,
            TimeUnit.MINUTES,
            maxOf(5L, minutes / 6L),
            TimeUnit.MINUTES,
        )
            .setBackoffCriteria(
                BackoffPolicy.EXPONENTIAL,
                30,
                TimeUnit.SECONDS,
            )
            .build()
        val policy = if (prefs.scheduledControlMinutes.toLong() == minutes) {
            ExistingPeriodicWorkPolicy.UPDATE
        } else {
            ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE
        }
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            CONTROL_WORK,
            policy,
            request,
        )
        prefs.scheduledControlMinutes = minutes.toInt()
    }

    private fun cancelControl(context: Context, prefs: AppPreferences) {
        WorkManager.getInstance(context).cancelUniqueWork(CONTROL_WORK)
        prefs.scheduledControlMinutes = -1
    }

    fun syncSoon(context: Context) {
        val request = OneTimeWorkRequestBuilder<BeaconWorker>()
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(
            INITIAL_WORK,
            ExistingWorkPolicy.REPLACE,
            request,
        )
    }

    fun syncUrgent(
        context: Context,
        commandOnly: Boolean = false,
        requireNetwork: Boolean = false,
    ) {
        val builder = OneTimeWorkRequestBuilder<BeaconWorker>()
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
        if (commandOnly) {
            builder.setInputData(workDataOf(BeaconWorker.KEY_COMMAND_ONLY to true))
        }
        if (requireNetwork) {
            builder.setConstraints(
                Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build(),
            )
        }
        val workName = if (commandOnly) URGENT_CMD_WORK else URGENT_WORK
        WorkManager.getInstance(context).enqueueUniqueWork(
            workName,
            ExistingWorkPolicy.REPLACE,
            builder.build(),
        )
    }

    fun onMotionResumed(context: Context, prefs: AppPreferences) {
        if (prefs.pairing() == null || prefs.authRevoked) return
        if (shouldRunForegroundService(prefs)) {
            try {
                TrackingService.wakeFromMotion(context)
            } catch (_: Exception) {
                scheduleFallbackWorkers(context, prefs)
                syncUrgent(context)
            }
        } else {
            scheduleFromPreferences(context, prefs)
        }
    }

    fun verifyFenceSoon(
        context: Context,
        delaySeconds: Long = 0L,
        forceFresh: Boolean = true,
    ) {
        val builder = OneTimeWorkRequestBuilder<BeaconWorker>()
            .setInputData(workDataOf(BeaconWorker.KEY_FENCE_VERIFY to forceFresh))
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 20, TimeUnit.SECONDS)
        if (delaySeconds > 0L) {
            builder.setInitialDelay(delaySeconds, TimeUnit.SECONDS)
        }
        WorkManager.getInstance(context).enqueueUniqueWork(
            FENCE_CHECK_WORK,
            if (delaySeconds > 0L) ExistingWorkPolicy.KEEP else ExistingWorkPolicy.REPLACE,
            builder.build(),
        )
    }

    fun cancel(context: Context) {
        val work = WorkManager.getInstance(context)
        work.cancelUniqueWork(PERIODIC_WORK)
        work.cancelUniqueWork(INITIAL_WORK)
        work.cancelUniqueWork(URGENT_WORK)
        work.cancelUniqueWork(URGENT_CMD_WORK)
        work.cancelUniqueWork(FENCE_CHECK_WORK)
        cancelControl(context, AppPreferences(context))
        GeofenceMonitor.clear(context)
        SignificantMotionWatcher.disarm(context.applicationContext)
        TrackingService.stop(context)
    }
}
