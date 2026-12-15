package dev.beacon.app.location

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import dev.beacon.app.core.AppPreferences
import dev.beacon.app.data.DeviceStatusReader
import dev.beacon.app.data.LocationPoint
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull

class LocationSampler(
    private val context: Context,
    private val prefs: AppPreferences,
) {
    fun hasForegroundPermission(): Boolean {
        val fine = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_COARSE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    suspend fun collect(highAccuracy: Boolean = false): LocationPoint? {
        if (!hasForegroundPermission()) return null
        val manager = context.getSystemService(LocationManager::class.java) ?: return null
        val status = DeviceStatusReader.read(context)
        val lowBattery = !highAccuracy &&
            !prefs.lostMode &&
            status.batteryLevel in 1..LOW_BATTERY_GPS_SKIP_PCT &&
            status.isCharging != true

        val providers = availableProviders(manager, highAccuracy, lowBattery)
        if (providers.isEmpty() && !isPlayServicesAvailable()) return null

        val now = System.currentTimeMillis()
        val maxCacheAgeMs = if (highAccuracy) 90_000L else 5 * 60_000L
        val allLastKnown = providers.mapNotNull { provider -> safeLastKnown(manager, provider) }
        val usableLastKnown = allLastKnown
            .filter { loc ->
                val age = now - loc.time
                age in 0..maxCacheAgeMs &&
                    loc.accuracy <= if (highAccuracy) 30f else 100f
            }
            .minByOrNull { loc -> quality(loc) }
        if (usableLastKnown != null) {
            return toPoint(usableLastKnown)
        }

        val fused = if (isPlayServicesAvailable()) {
            collectFused(highAccuracy, lowBattery)
        } else {
            null
        }
        val fusedGoodEnough = fused != null &&
            fused.accuracy <= if (highAccuracy) HIGH_ACCURACY_M else LOW_POWER_TARGET_M
        if (fusedGoodEnough) {
            return toPoint(fused!!)
        }

        val fresh = if (providers.isEmpty()) {
            null
        } else if (highAccuracy) {
            requestCurrent(
                manager = manager,
                providers = providers,
                targetAccuracy = HIGH_ACCURACY_M,
                timeoutMs = HIGH_ACCURACY_TIMEOUT_MS,
            )
        } else {
            collectLowPower(manager, providers, lowBattery)
        }

        val maxFallbackAgeMs = if (highAccuracy) 2 * 60_000L else MAX_FALLBACK_AGE_MS
        val boundedLastKnown = allLastKnown
            .filter { loc -> (System.currentTimeMillis() - loc.time) in 0..maxFallbackAgeMs }
            .minByOrNull { loc -> quality(loc) }

        val best = listOfNotNull(fused, fresh, boundedLastKnown)
            .minByOrNull { location -> quality(location) }
        return best?.let(::toPoint)
    }

    private fun isPlayServicesAvailable(): Boolean = try {
        GoogleApiAvailability.getInstance()
            .isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS
    } catch (_: Exception) {
        false
    }

    @SuppressLint("MissingPermission")
    private suspend fun collectFused(
        highAccuracy: Boolean,
        lowBattery: Boolean,
    ): Location? {
        if (!hasForegroundPermission()) return null
        val fine = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        val priority = when {
            !fine || lowBattery -> Priority.PRIORITY_LOW_POWER
            highAccuracy -> Priority.PRIORITY_HIGH_ACCURACY
            else -> Priority.PRIORITY_BALANCED_POWER_ACCURACY
        }
        val timeoutMs = if (highAccuracy) FUSED_HIGH_TIMEOUT_MS else FUSED_BALANCED_TIMEOUT_MS
        return withTimeoutOrNull(timeoutMs) {
            suspendCancellableCoroutine { continuation ->
                val cts = CancellationTokenSource()
                val req = CurrentLocationRequest.Builder()
                    .setPriority(priority)
                    .setDurationMillis(timeoutMs - 500L)
                    .setMaxUpdateAgeMillis(if (highAccuracy) 30_000L else 120_000L)
                    .build()
                try {
                    LocationServices.getFusedLocationProviderClient(context)
                        .getCurrentLocation(req, cts.token)
                        .addOnSuccessListener { location ->
                            if (continuation.isActive) continuation.resume(location)
                        }
                        .addOnFailureListener {
                            if (continuation.isActive) continuation.resume(null)
                        }
                        .addOnCanceledListener {
                            if (continuation.isActive) continuation.resume(null)
                        }
                    continuation.invokeOnCancellation { cts.cancel() }
                } catch (_: Exception) {
                    if (continuation.isActive) continuation.resume(null)
                }
            }
        }
    }

    /**
     * Cheap check-in without Play Services: ask the network provider first.
     * GPS is only started when network did not produce a usable fix and battery
     * is above the low-battery guard.
     */
    private suspend fun collectLowPower(
        manager: LocationManager,
        providers: List<String>,
        lowBattery: Boolean,
    ): Location? {
        val networkProviders = providers.filter {
            it == LocationManager.NETWORK_PROVIDER || it == LocationManager.PASSIVE_PROVIDER
        }
        val network = if (networkProviders.isEmpty()) {
            null
        } else {
            requestCurrent(
                manager = manager,
                providers = networkProviders,
                targetAccuracy = LOW_POWER_TARGET_M,
                timeoutMs = LOW_POWER_NETWORK_TIMEOUT_MS,
            )
        }

        val networkUsable = network != null &&
            network.accuracy <= LOW_POWER_TARGET_M &&
            System.currentTimeMillis() - network.time <= LOW_POWER_MAX_AGE_MS
        if (networkUsable || lowBattery) return network

        if (!providers.contains(LocationManager.GPS_PROVIDER)) return network
        val gps = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            requestCurrentPlatform(
                manager = manager,
                provider = LocationManager.GPS_PROVIDER,
                timeoutMs = LOW_POWER_GPS_TIMEOUT_MS,
            )
        } else {
            requestCurrent(
                manager = manager,
                providers = listOf(LocationManager.GPS_PROVIDER),
                targetAccuracy = LOW_POWER_TARGET_M,
                timeoutMs = LOW_POWER_GPS_TIMEOUT_MS,
            )
        }
        return listOfNotNull(network, gps).minByOrNull { location -> quality(location) }
    }

    @SuppressLint("MissingPermission")
    private suspend fun requestCurrentPlatform(
        manager: LocationManager,
        provider: String,
        timeoutMs: Long,
    ): Location? {
        if (!hasForegroundPermission() || Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
        return withTimeoutOrNull(timeoutMs) {
            suspendCancellableCoroutine { continuation ->
                val signal = CancellationSignal()
                continuation.invokeOnCancellation { signal.cancel() }
                try {
                    manager.getCurrentLocation(
                        provider,
                        signal,
                        ContextCompat.getMainExecutor(context),
                    ) { location ->
                        if (continuation.isActive) continuation.resume(location)
                    }
                } catch (_: Exception) {
                    if (continuation.isActive) continuation.resume(null)
                }
            }
        }
    }

    fun fromLocation(location: Location): LocationPoint = toPoint(location)

    @SuppressLint("MissingPermission")
    private suspend fun requestCurrent(
        manager: LocationManager,
        providers: List<String>,
        targetAccuracy: Float,
        timeoutMs: Long,
    ): Location? = suspendCancellableCoroutine { continuation ->
        if (!hasForegroundPermission()) {
            continuation.resume(null)
            return@suspendCancellableCoroutine
        }
        val handler = Handler(Looper.getMainLooper())
        val finished = AtomicBoolean(false)
        val listeners = mutableMapOf<String, LocationListener>()
        var best: Location? = null

        fun cleanup() {
            listeners.forEach { (_, listener) ->
                try {
                    manager.removeUpdates(listener)
                } catch (_: Exception) {
                    // Provider may have disappeared; nothing else to release.
                }
            }
            listeners.clear()
            handler.removeCallbacksAndMessages(null)
        }

        fun finish(location: Location?) {
            if (!finished.compareAndSet(false, true)) return
            cleanup()
            if (continuation.isActive) continuation.resume(location)
        }

        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                val current = best
                if (current == null || quality(location) < quality(current)) {
                    best = location
                }
                if (location.accuracy <= targetAccuracy) {
                    finish(location)
                }
            }

            override fun onProviderEnabled(provider: String) = Unit
            override fun onProviderDisabled(provider: String) = Unit

            @Suppress("OVERRIDE_DEPRECATION")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
        }

        val timeout = Runnable { finish(best) }
        for (provider in providers) {
            try {
                manager.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper())
                listeners[provider] = listener
            } catch (_: SecurityException) {
                // Coarse-only permission cannot use GPS on some releases.
            } catch (_: Exception) {
                // Ignore a provider that disappeared between enumeration and use.
            }
        }

        if (listeners.isEmpty()) {
            finish(null)
            return@suspendCancellableCoroutine
        }

        handler.postDelayed(timeout, timeoutMs)
        continuation.invokeOnCancellation {
            handler.post {
                if (finished.compareAndSet(false, true)) cleanup()
            }
        }
    }

    private fun availableProviders(
        manager: LocationManager,
        highAccuracy: Boolean,
        lowBattery: Boolean,
    ): List<String> {
        val preferred = when {
            lowBattery -> listOf(LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER)
            highAccuracy -> listOf(
                LocationManager.GPS_PROVIDER,
                LocationManager.NETWORK_PROVIDER,
                LocationManager.PASSIVE_PROVIDER,
            )
            else -> listOf(
                LocationManager.NETWORK_PROVIDER,
                LocationManager.GPS_PROVIDER,
                LocationManager.PASSIVE_PROVIDER,
            )
        }
        return preferred.filter { provider ->
            try {
                manager.allProviders.contains(provider) && manager.isProviderEnabled(provider)
            } catch (_: Exception) {
                false
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun safeLastKnown(manager: LocationManager, provider: String): Location? = try {
        manager.getLastKnownLocation(provider)
    } catch (_: SecurityException) {
        null
    } catch (_: Exception) {
        null
    }

    private fun quality(location: Location): Double {
        val ageSeconds = ((System.currentTimeMillis() - location.time).coerceAtLeast(0L)) / 1000.0
        val accuracy = if (location.hasAccuracy()) location.accuracy.toDouble() else 2_000.0
        val providerPenalty = if (location.provider == LocationManager.GPS_PROVIDER) 0.0 else 10.0
        return accuracy + ageSeconds * 1.2 + providerPenalty
    }

    private fun toPoint(location: Location): LocationPoint {
        val status = DeviceStatusReader.read(context)
        val heading = if (location.hasBearing()) {
            ((location.bearing % 360f) + 360f) % 360f
        } else {
            null
        }
        return LocationPoint(
            recordedAt = if (location.time > 0) location.time else System.currentTimeMillis(),
            latitude = location.latitude,
            longitude = location.longitude,
            accuracyM = if (location.hasAccuracy()) location.accuracy.toDouble().coerceAtLeast(0.0) else 0.0,
            altitudeM = if (location.hasAltitude()) location.altitude else null,
            speedMps = if (location.hasSpeed()) location.speed.toDouble().coerceAtLeast(0.0) else null,
            headingDeg = heading?.toDouble(),
            batteryLevel = status.batteryLevel,
            isCharging = status.isCharging,
            provider = location.provider?.take(32) ?: "unknown",
            networkType = status.networkType,
            isMocked = isMocked(location),
            sequence = prefs.nextSequence(),
        )
    }

    @Suppress("DEPRECATION")
    private fun isMocked(location: Location): Boolean = location.isFromMockProvider

    private companion object {
        const val HIGH_ACCURACY_M = 35f
        const val HIGH_ACCURACY_TIMEOUT_MS = 22_000L
        const val FUSED_HIGH_TIMEOUT_MS = 14_000L
        const val FUSED_BALANCED_TIMEOUT_MS = 9_000L
        const val LOW_POWER_TARGET_M = 120f
        const val LOW_POWER_NETWORK_TIMEOUT_MS = 6_000L
        const val LOW_POWER_GPS_TIMEOUT_MS = 8_000L
        const val LOW_POWER_MAX_AGE_MS = 2 * 60_000L
        const val MAX_FALLBACK_AGE_MS = 15 * 60_000L
        const val LOW_BATTERY_GPS_SKIP_PCT = 15
    }
}
