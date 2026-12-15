package dev.beacon.app.push

import android.content.Context
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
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
    fun hasBuildConfig(context: Context): Boolean = try {
        FirebaseOptions.fromResource(context) != null
    } catch (_: Exception) {
        false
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

        val appContext = context.applicationContext
        try {
            if (FirebaseApp.getApps(appContext).isEmpty()) {
                FirebaseApp.initializeApp(appContext) ?: return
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
                            TrackingScheduler.syncSoon(appContext)
                        }
                    }
                }
            }
        } catch (_: Exception) {
            // Fall back silently to periodic control polling when FCM cannot init.
        }
    }

    fun clearRegistration(context: Context) {
        val appContext = context.applicationContext
        if (!isAvailable(appContext)) return
        try {
            if (FirebaseApp.getApps(appContext).isNotEmpty()) {
                val messaging = FirebaseMessaging.getInstance()
                messaging.isAutoInitEnabled = false
                messaging.deleteToken()
            }
        } catch (_: Exception) {
            // Ignore cleanup errors when Firebase is already reset.
        }
    }
}
