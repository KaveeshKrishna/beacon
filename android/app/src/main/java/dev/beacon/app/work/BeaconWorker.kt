package dev.beacon.app.work

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import dev.beacon.app.BeaconApplication
import dev.beacon.app.sync.SyncEngine
import dev.beacon.app.sync.SyncTrigger

class BeaconWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as? BeaconApplication ?: return Result.success()
        val trigger = when {
            inputData.getBoolean(KEY_COMMAND_ONLY, false) -> SyncTrigger.COMMAND_URGENT
            inputData.getBoolean(KEY_FENCE_VERIFY, false) -> SyncTrigger.FENCE_VERIFY
            else -> SyncTrigger.PERIODIC
        }
        return when (app.container.syncEngine.run(trigger)) {
            is SyncEngine.Outcome.Retry -> Result.retry()
            else -> Result.success()
        }
    }

    companion object {
        const val KEY_FENCE_VERIFY = "fence_verify"
        const val KEY_COMMAND_ONLY = "command_only"
    }
}
