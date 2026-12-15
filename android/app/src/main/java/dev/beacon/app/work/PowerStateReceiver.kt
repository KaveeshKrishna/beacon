package dev.beacon.app.work

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import dev.beacon.app.BeaconApplication
import dev.beacon.app.core.AppPreferences
import dev.beacon.app.data.DeviceStatusReader
import dev.beacon.app.location.TrackingScheduler
import dev.beacon.app.sync.SyncTrigger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Triggers a best-effort last-gasp location sync when Android reports critically
 * low battery or initiates device shutdown.
 */
class PowerStateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action != Intent.ACTION_BATTERY_LOW && action != Intent.ACTION_SHUTDOWN) {
            return
        }
        val prefs = AppPreferences(context)
        if (prefs.pairing() == null || prefs.authRevoked) return

        val now = System.currentTimeMillis()
        val level = DeviceStatusReader.read(context).batteryLevel
        val criticallyLow = level != null && level <= CRITICAL_BATTERY_PCT
        if (action == Intent.ACTION_BATTERY_LOW &&
            !criticallyLow &&
            now - prefs.lastSyncAt < LOW_BATTERY_GUARD_MS
        ) {
            return
        }

        if (action == Intent.ACTION_SHUTDOWN) {
            val app = context.applicationContext as? BeaconApplication
            if (app != null) {
                val pending = goAsync()
                app.container.scope.launch(Dispatchers.IO) {
                    try {
                        withTimeoutOrNull(SHUTDOWN_FLUSH_TIMEOUT_MS) {
                            app.container.syncEngine.run(SyncTrigger.LAST_GASP)
                        } ?: TrackingScheduler.syncUrgent(app)
                    } finally {
                        pending.finish()
                    }
                }
                return
            }
        }

        TrackingScheduler.syncUrgent(context)
    }

    private companion object {
        const val LOW_BATTERY_GUARD_MS = 5 * 60_000L
        const val CRITICAL_BATTERY_PCT = 5
        const val SHUTDOWN_FLUSH_TIMEOUT_MS = 3_500L
    }
}
