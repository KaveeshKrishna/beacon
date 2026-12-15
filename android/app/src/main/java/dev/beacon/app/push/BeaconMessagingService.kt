package dev.beacon.app.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import dev.beacon.app.BeaconApplication
import dev.beacon.app.location.TrackingScheduler
import dev.beacon.app.sync.SyncEngine
import dev.beacon.app.sync.SyncTrigger
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Receives high-priority FCM wake-up messages from the Beacon server and
 * runs an immediate command poll without relying on tight HTTP polling.
 */
class BeaconMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        val app = applicationContext as? BeaconApplication ?: return
        val prefs = app.container.prefs
        prefs.fcmToken = token
        if (prefs.pairing() != null && !prefs.authRevoked) {
            TrackingScheduler.syncSoon(applicationContext)
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val app = applicationContext as? BeaconApplication ?: return
        val prefs = app.container.prefs
        if (prefs.pairing() == null || prefs.authRevoked) return
        if (message.data["type"] != "command") return

        // Execute within Firebase's wake execution window so ring/lost-mode/locate
        // run within seconds; enqueue WorkManager only if offline or retry needed.
        val outcome = runBlocking {
            withTimeoutOrNull(COMMAND_SYNC_TIMEOUT_MS) {
                app.container.syncEngine.run(SyncTrigger.COMMAND_POLL)
            }
        }
        if (outcome == null || outcome is SyncEngine.Outcome.Retry) {
            TrackingScheduler.syncUrgent(applicationContext)
        }
    }

    private companion object {
        const val COMMAND_SYNC_TIMEOUT_MS = 18_000L
    }
}
