package dev.beacon.app.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import dev.beacon.app.BeaconApplication
import dev.beacon.app.data.DeviceStatusReader
import dev.beacon.app.location.TrackingScheduler
import dev.beacon.app.sync.SyncEngine
import dev.beacon.app.sync.SyncTrigger
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Receives FCM wake-up messages from the Beacon server and dispatches
 * immediate command checks without relying on tight HTTP polling.
 */
class BeaconMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        val app = applicationContext as? BeaconApplication ?: return
        val prefs = app.container.prefs
        prefs.fcmToken = token
        if (prefs.pairing() != null && !prefs.authRevoked) {
            TrackingScheduler.syncUrgent(
                applicationContext,
                commandOnly = true,
                requireNetwork = !DeviceStatusReader.hasInternet(applicationContext),
            )
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val app = applicationContext as? BeaconApplication ?: return
        val prefs = app.container.prefs
        if (prefs.pairing() == null || prefs.authRevoked) return

        val messageType = message.data["type"]
        if (messageType == "config_sync") {
            TrackingScheduler.syncUrgent(
                applicationContext,
                commandOnly = true,
                requireNetwork = !DeviceStatusReader.hasInternet(applicationContext),
            )
            return
        }
        if (messageType != "command") return

        if (!DeviceStatusReader.hasInternet(applicationContext)) {
            TrackingScheduler.syncUrgent(
                applicationContext,
                commandOnly = true,
                requireNetwork = true,
            )
            return
        }

        // Run a tight inline window inside Firebase's wake window so quick
        // actions (SYNC_NOW, RING, MESSAGE) finish in 1–2 s; hand off slower
        // cold-GPS LOCATE_NOW or failed requests cleanly to expedited WorkManager.
        val outcome = runBlocking {
            withTimeoutOrNull(COMMAND_SYNC_TIMEOUT_MS) {
                app.container.syncEngine.run(SyncTrigger.COMMAND_URGENT)
            }
        }
        if (outcome == null || outcome is SyncEngine.Outcome.Retry) {
            TrackingScheduler.syncUrgent(
                applicationContext,
                commandOnly = true,
                requireNetwork = !DeviceStatusReader.hasInternet(applicationContext),
            )
        }
    }

    private companion object {
        const val COMMAND_SYNC_TIMEOUT_MS = 14_000L
    }
}
