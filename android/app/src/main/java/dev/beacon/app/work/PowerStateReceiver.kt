package dev.beacon.app.work

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import dev.beacon.app.core.AppPreferences
import dev.beacon.app.location.TrackingScheduler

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
        if (action == Intent.ACTION_BATTERY_LOW &&
            now - prefs.lastSyncAt < LOW_BATTERY_GUARD_MS
        ) {
            return
        }
        TrackingScheduler.syncUrgent(context)
    }

    private companion object {
        const val LOW_BATTERY_GUARD_MS = 5 * 60_000L
    }
}
