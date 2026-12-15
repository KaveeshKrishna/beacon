package dev.beacon.app.push

import android.content.Context
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import dev.beacon.app.core.AppPreferences
import dev.beacon.app.location.TrackingScheduler

/**
 * Safe wrapper around Firebase Cloud Messaging.
 *
 * Open-source builds without google-services.json omit Firebase resource IDs;
 * this bridge inspects resources and Play Services availability before calling
 * Firebase APIs so builds without Firebase never crash.
 */
object FcmBridge {
    fun hasBuildConfig(context: Context): Boolean {
        val id = context.resources.getIdentifier(
            "google_app_id",
            "string",
            context.packageName,
        )
        return id != 0
    }

    fun isAvailable(context: Context): Boolean {
        if (!hasBuildConfig(context)) return false
        return try {
            GoogleApiAvailability.getInstance()
                .isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS
        } catch (_: Exception) {
            false
        }
    }

    fun ensureRegistered(context: Context, prefs: AppPreferences) {
        if (prefs.pairing() == null || prefs.authRevoked) return
        if (!isAvailable(context)) return

        try {
            if (FirebaseApp.getApps(context).isEmpty()) {
                FirebaseApp.initializeApp(context) ?: return
            }
            val messaging = FirebaseMessaging.getInstance()
            if (!messaging.isAutoInitEnabled) {
                messaging.isAutoInitEnabled = true
            }
            if (prefs.fcmToken == null || !prefs.fcmTokenSynced) {
                messaging.token.addOnSuccessListener { token ->
                    if (!token.isNullOrBlank()) {
                        val changed = prefs.fcmToken != token
                        prefs.fcmToken = token
                        if (changed || !prefs.fcmTokenSynced) {
                            TrackingScheduler.syncSoon(context)
                        }
                    }
                }
            }
        } catch (_: Exception) {
            // Fall back silently to periodic control polling when FCM cannot init.
        }
    }
}
