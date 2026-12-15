package dev.beacon.app.location

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationServices
import dev.beacon.app.core.AppPreferences
import dev.beacon.app.core.GeofenceInfo

/**
 * Registers or clears OS-level geofences via Play Services when available.
 * Falls back cleanly on de-Googled devices where Play Services are absent.
 */
object GeofenceMonitor {
    private const val PREFS_NAME = "beacon.geofence.monitor"
    private const val KEY_SIGNATURE = "fence-sig"
    private const val MIN_OS_RADIUS_M = 100f
    private const val NOTIFICATION_RESPONSIVENESS_MS = 15_000

    fun isPlayServicesAvailable(context: Context): Boolean = try {
        GoogleApiAvailability.getInstance()
            .isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS
    } catch (_: Exception) {
        false
    }

    fun hasBackgroundPermission(context: Context): Boolean {
        val fine = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        if (!fine) return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.ACCESS_BACKGROUND_LOCATION,
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    fun resetCache(context: Context) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_SIGNATURE)
            .apply()
    }

    @Synchronized
    fun sync(
        context: Context,
        prefs: AppPreferences,
        force: Boolean = false,
    ): Boolean {
        if (!isPlayServicesAvailable(context)) return false
        val fences = prefs.geofences
        if (prefs.pairing() == null ||
            prefs.authRevoked ||
            !prefs.instantFenceAlerts ||
            fences.isEmpty() ||
            !hasBackgroundPermission(context)
        ) {
            clear(context)
            return false
        }

        val locationManager = context.getSystemService(LocationManager::class.java)
        val locationEnabled =
            locationManager != null && LocationManagerCompat.isLocationEnabled(locationManager)
        if (!locationEnabled) {
            resetCache(context)
            return false
        }

        val bootCount = runCatching {
            Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, 0)
        }.getOrDefault(0)
        val signature = "boot=$bootCount|" + fences.joinToString("|") {
            "${it.id}:${it.centerLat}:${it.centerLon}:${it.radiusM}"
        }
        val store = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (!force && store.getString(KEY_SIGNATURE, null) == signature) {
            return true
        }

        return registerFences(context, fences, signature, store, KEY_SIGNATURE)
    }

    @Synchronized
    fun clear(context: Context) {
        resetCache(context)
        if (!isPlayServicesAvailable(context)) return
        try {
            LocationServices.getGeofencingClient(context)
                .removeGeofences(transitionIntent(context))
        } catch (_: Exception) {
            // Ignore cleanup errors when Play Services is restarting or unavailable.
        }
    }

    @SuppressLint("MissingPermission")
    private fun registerFences(
        context: Context,
        fences: List<GeofenceInfo>,
        signature: String,
        store: android.content.SharedPreferences,
        key: String,
    ): Boolean {
        if (!hasBackgroundPermission(context)) return false
        return try {
            val client = LocationServices.getGeofencingClient(context)
            val pending = transitionIntent(context)
            val regions = fences.take(20).map { fence ->
                Geofence.Builder()
                    .setRequestId(fence.id)
                    .setCircularRegion(
                        fence.centerLat,
                        fence.centerLon,
                        fence.radiusM.toFloat().coerceAtLeast(MIN_OS_RADIUS_M),
                    )
                    .setExpirationDuration(Geofence.NEVER_EXPIRE)
                    .setNotificationResponsiveness(NOTIFICATION_RESPONSIVENESS_MS)
                    .setTransitionTypes(
                        Geofence.GEOFENCE_TRANSITION_ENTER or Geofence.GEOFENCE_TRANSITION_EXIT,
                    )
                    .build()
            }
            val request = GeofencingRequest.Builder()
                .setInitialTrigger(0)
                .addGeofences(regions)
                .build()

            client.removeGeofences(pending).addOnCompleteListener {
                try {
                    client.addGeofences(request, pending)
                        .addOnSuccessListener {
                            store.edit().putString(key, signature).apply()
                        }
                        .addOnFailureListener {
                            store.edit().remove(key).apply()
                        }
                } catch (_: SecurityException) {
                    store.edit().remove(key).apply()
                }
            }
            true
        } catch (_: SecurityException) {
            false
        } catch (_: Exception) {
            false
        }
    }

    private fun transitionIntent(context: Context): PendingIntent {
        val intent = Intent(context, GeofenceTransitionReceiver::class.java).apply {
            setPackage(context.packageName)
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return PendingIntent.getBroadcast(context, 4101, intent, flags)
    }
}
