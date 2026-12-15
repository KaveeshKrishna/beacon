package dev.beacon.app.location

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.google.android.gms.location.GeofencingEvent
import dev.beacon.app.BeaconApplication

/**
 * Handles Play Services GeofencingClient enter/exit transitions.
 *
 * Rather than firing a geofence alert directly from an unverified OS fence
 * event, this schedules an immediate location verification sync so the shared
 * two-reading GeofenceEvaluator confirms the crossing.
 */
class GeofenceTransitionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as? BeaconApplication ?: return
        val prefs = app.container.prefs
        if (prefs.pairing() == null || prefs.authRevoked) return

        val event = GeofencingEvent.fromIntent(intent)
        if (event == null || event.hasError()) return
        if (!prefs.instantFenceAlerts) return

        TrackingScheduler.verifyFenceSoon(context, delaySeconds = 0L)
    }
}
