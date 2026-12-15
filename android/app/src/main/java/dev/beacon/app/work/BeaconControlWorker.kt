package dev.beacon.app.work

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import dev.beacon.app.BeaconApplication
import dev.beacon.app.sync.SyncEngine
import dev.beacon.app.sync.SyncTrigger

/**
 * Fallback command and heartbeat poll for devices without active FCM push or
 * running outside foreground-service mode. Does not request a GPS fix.
 */
class BeaconControlWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as? BeaconApplication ?: return Result.success()
        val prefs = app.container.prefs
        if (prefs.pairing() == null || prefs.authRevoked) return Result.success()

        return when (app.container.syncEngine.run(SyncTrigger.COMMAND_POLL)) {
            is SyncEngine.Outcome.Retry -> Result.retry()
            else -> Result.success()
        }
    }
}
