package dev.beacon.app.work

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import dev.beacon.app.core.AppPreferences
import dev.beacon.app.location.GeofenceMonitor
import dev.beacon.app.location.TrackingScheduler

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED &&
            intent.action != Intent.ACTION_MY_PACKAGE_REPLACED
        ) {
            return
        }
        val prefs = AppPreferences(context)
        if (prefs.pairing() == null || prefs.authRevoked) return
        GeofenceMonitor.resetCache(context)
        // Android 15+ forbids starting foreground location services directly
        // from BOOT_COMPLETED; scheduleFromPreferences(fromBoot = true) keeps
        // WorkManager + geofences + urgent expedited sync active instead.
        TrackingScheduler.scheduleFromPreferences(context, prefs, fromBoot = true)
        TrackingScheduler.syncUrgent(context)
    }
}
