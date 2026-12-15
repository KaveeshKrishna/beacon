package dev.beacon.app.tracking

import android.Manifest
import android.annotation.SuppressLint
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.Looper
import androidx.core.content.ContextCompat
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import dev.beacon.app.BeaconApplication
import dev.beacon.app.core.AppPreferences
import dev.beacon.app.data.DeviceStatusReader
import dev.beacon.app.location.GeofenceMonitor
import dev.beacon.app.location.SignificantMotionWatcher
import dev.beacon.app.location.TrackingScheduler
import dev.beacon.app.notifications.NotificationHelper
import dev.beacon.app.sync.SyncTrigger
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class TrackingService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var pollJob: Job? = null
    private var cadenceJob: Job? = null
    private var locationManager: LocationManager? = null
    private var listener: LocationListener? = null
    private var fusedClient: FusedLocationProviderClient? = null
    private var fusedCallback: LocationCallback? = null
    private val lastSyncAttempt = AtomicLong(0L)
    private val lastGpsFixAt = AtomicLong(0L)
    private var lastGpsAccuracyM: Float = Float.MAX_VALUE
    private var cadenceKey: String? = null
    private var foregroundStarted = false

    private val app: BeaconApplication
        get() = application as BeaconApplication

    override fun onCreate() {
        super.onCreate()
        val notification = NotificationHelper.trackingNotification(
            this,
            lostMode = app.container.prefs.lostMode,
            ownerMessage = app.container.prefs.lastOwnerMessage,
            ownerCallbackNumber = app.container.prefs.ownerCallbackNumber,
        )
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NotificationHelper.ID_TRACKING,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
                )
            } else {
                startForeground(NotificationHelper.ID_TRACKING, notification)
            }
            foregroundStarted = true
        } catch (_: Exception) {
            foregroundStarted = false
            TrackingScheduler.scheduleFallbackWorkers(this, app.container.prefs)
            stopSelf()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val prefs = app.container.prefs
        val interval = activeIntervalMinutes(prefs)
        if (!foregroundStarted ||
            prefs.pairing() == null ||
            prefs.authRevoked ||
            !TrackingScheduler.shouldRunForegroundService(prefs)
        ) {
            if (!foregroundStarted && prefs.pairing() != null && !prefs.authRevoked) {
                TrackingScheduler.scheduleFallbackWorkers(this, prefs)
            }
            stopSelf()
            return START_NOT_STICKY
        }

        TrackingScheduler.onForegroundTrackingStarted(this, prefs)

        val motionWake = intent?.action == ACTION_MOTION_WAKE
        val key = "${prefs.lostMode}|$interval|${prefs.isStationary}"
        if (motionWake || key != cadenceKey || (!prefs.isStationary && !hasActiveLocationListener())) {
            cadenceKey = key
            stopLocationUpdates()
            pollJob?.cancel()
            cadenceJob?.cancel()
            startLocationUpdates(prefs)

            val now = System.currentTimeMillis()
            val launchedStartupSync = if (now - lastSyncAttempt.get() >= STARTUP_SYNC_GUARD_MS) {
                lastSyncAttempt.set(now)
                scope.launch {
                    app.container.syncEngine.run(SyncTrigger.LIVE)
                    syncStationaryState(prefs)
                }
                true
            } else {
                false
            }
            startPolling(prefs, delayFirst = launchedStartupSync)
            startCadenceTicker(prefs)
        }
        NotificationHelper.updateTracking(
            this,
            lostMode = prefs.lostMode,
            fenceWatch = false,
            ownerMessage = prefs.lastOwnerMessage,
            ownerCallbackNumber = prefs.ownerCallbackNumber,
        )
        return START_STICKY
    }

    override fun onDestroy() {
        pollJob?.cancel()
        cadenceJob?.cancel()
        scope.coroutineContext[Job]?.cancel()
        stopLocationUpdates()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun handleLocation(prefs: AppPreferences, location: Location) {
        val now = System.currentTimeMillis()
        if (location.provider == LocationManager.GPS_PROVIDER) {
            lastGpsFixAt.set(now)
            lastGpsAccuracyM = if (location.hasAccuracy()) location.accuracy else 100f
        } else {
            val recentGps = now - lastGpsFixAt.get() <= GPS_DOMINANCE_WINDOW_MS
            val networkAccuracy = if (location.hasAccuracy()) location.accuracy else 2_000f
            if (recentGps && lastGpsAccuracyM <= 45f && networkAccuracy > lastGpsAccuracyM * 1.5f) {
                return
            }
        }

        val point = app.container.sampler.fromLocation(location)
        val decision = if (prefs.lostMode) {
            prefs.observeGeofence(
                latitude = point.latitude,
                longitude = point.longitude,
                accuracyM = point.accuracyM,
                recordedAt = point.recordedAt,
            )
        } else {
            null
        }
        val crossed = decision?.crossing != null

        val gap = when {
            prefs.lostMode -> LIVE_GAP_MS
            crossed -> 0L
            else -> intervalMs(prefs)
        }
        if (now - lastSyncAttempt.get() < gap) return
        lastSyncAttempt.set(now)

        if (crossed) {
            TrackingScheduler.scheduleFromPreferences(this, prefs)
        }
        scope.launch {
            app.container.syncEngine.run(SyncTrigger.LIVE, point)
            syncStationaryState(prefs)
        }
    }

    private fun hasActiveLocationListener(): Boolean =
        listener != null || fusedCallback != null

    private fun hasLocationPermission(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    private fun syncStationaryState(prefs: AppPreferences) {
        val nextKey = "${prefs.lostMode}|${activeIntervalMinutes(prefs)}|${prefs.isStationary}"
        if (nextKey == cadenceKey) return
        cadenceKey = nextKey
        SignificantMotionWatcher.sync(this, prefs)
        if (!prefs.lostMode && prefs.isStationary) {
            // While stationary inside the faster outside cadence, release continuous
            // balanced batch listeners until SignificantMotionWatcher fires or the
            // 20-minute stationary ticker performs a lightweight check-in.
            stopLocationUpdates()
        } else if (!hasActiveLocationListener()) {
            startLocationUpdates(prefs)
        }
    }

    @SuppressLint("MissingPermission")
    private fun startLocationUpdates(prefs: AppPreferences) {
        if (hasActiveLocationListener() || !hasLocationPermission()) return
        if (!prefs.lostMode && prefs.isStationary) {
            SignificantMotionWatcher.sync(this, prefs)
            return
        }

        if (!prefs.lostMode && GeofenceMonitor.isPlayServicesAvailable(this)) {
            val interval = intervalMs(prefs)
            val request = LocationRequest.Builder(Priority.PRIORITY_BALANCED_POWER_ACCURACY, interval)
                .setMinUpdateIntervalMillis(MIN_BALANCED_UPDATE_MS.coerceAtMost(interval))
                .setMinUpdateDistanceMeters(35f)
                .setMaxUpdateDelayMillis(interval)
                .build()
            val callback = object : LocationCallback() {
                override fun onLocationResult(result: LocationResult) {
                    result.lastLocation?.let { handleLocation(prefs, it) }
                }
            }
            try {
                val client = LocationServices.getFusedLocationProviderClient(this)
                client.requestLocationUpdates(request, callback, Looper.getMainLooper())
                fusedClient = client
                fusedCallback = callback
                return
            } catch (_: Exception) {
                // Fall back to passive network provider below if Play Services fails.
            }
        }

        val manager = getSystemService(LocationManager::class.java) ?: return
        locationManager = manager
        val locationListener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                handleLocation(prefs, location)
            }

            override fun onProviderEnabled(provider: String) = Unit
            override fun onProviderDisabled(provider: String) = Unit

            @Suppress("OVERRIDE_DEPRECATION")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
        }
        this.listener = locationListener

        val lostMode = prefs.lostMode
        val requestInterval = if (lostMode) LOST_UPDATE_INTERVAL_MS else intervalMs(prefs)
        val minDistance = if (lostMode) 20f else 50f
        val providers = if (lostMode) {
            listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
        } else {
            listOf(LocationManager.NETWORK_PROVIDER)
        }

        for (provider in providers) {
            try {
                if (manager.isProviderEnabled(provider)) {
                    manager.requestLocationUpdates(
                        provider,
                        requestInterval,
                        minDistance,
                        locationListener,
                        Looper.getMainLooper(),
                    )
                }
            } catch (_: SecurityException) {
                // Background location may not be granted; periodic work remains.
            } catch (_: Exception) {
                // Ignore unavailable providers.
            }
        }
    }

    private fun stopLocationUpdates() {
        val fused = fusedClient
        val callback = fusedCallback
        if (fused != null && callback != null) {
            try {
                fused.removeLocationUpdates(callback)
            } catch (_: Exception) {
                // Already removed.
            }
        }
        fusedCallback = null
        fusedClient = null

        val manager = locationManager
        val listener = listener
        if (manager != null && listener != null) {
            try {
                manager.removeUpdates(listener)
            } catch (_: Exception) {
                // Already removed.
            }
        }
        this.listener = null
        locationManager = null
    }

    private fun startPolling(prefs: AppPreferences, delayFirst: Boolean = false) {
        if (pollJob?.isActive == true) return
        pollJob = scope.launch {
            if (delayFirst) {
                delay(pollIntervalMs(prefs))
            }
            while (isActive) {
                if (!prefs.fcmTokenSynced || prefs.lostMode) {
                    app.container.syncEngine.run(SyncTrigger.COMMAND_POLL)
                }
                delay(pollIntervalMs(prefs))
            }
        }
    }

    private fun startCadenceTicker(prefs: AppPreferences) {
        if (cadenceJob?.isActive == true) return
        cadenceJob = scope.launch {
            while (isActive) {
                val interval = intervalMs(prefs)
                val elapsed = System.currentTimeMillis() - lastSyncAttempt.get()
                val remaining = (interval - elapsed).coerceAtLeast(MIN_POLL_INTERVAL_MS)
                delay(remaining)
                if (prefs.lostMode) continue
                val now = System.currentTimeMillis()
                if (now - lastSyncAttempt.get() < interval) continue
                lastSyncAttempt.set(now)
                app.container.syncEngine.run(SyncTrigger.LIVE)
                syncStationaryState(prefs)
            }
        }
    }

    private fun activeIntervalMinutes(prefs: AppPreferences): Int =
        prefs.activeIntervalMinutes(DeviceStatusReader.read(this).isCharging)

    private fun intervalMs(prefs: AppPreferences): Long =
        activeIntervalMinutes(prefs).coerceIn(1, 1440) * 60_000L

    private fun pollIntervalMs(prefs: AppPreferences): Long = when {
        prefs.lostMode -> LOST_POLL_INTERVAL_MS
        else -> intervalMs(prefs)
    }.coerceAtLeast(MIN_POLL_INTERVAL_MS)

    companion object {
        private const val ACTION_MOTION_WAKE = "dev.beacon.app.action.MOTION_WAKE"
        private const val LOST_UPDATE_INTERVAL_MS = 30_000L
        private const val MIN_BALANCED_UPDATE_MS = 2 * 60_000L
        private const val LIVE_GAP_MS = 30_000L
        private const val LOST_POLL_INTERVAL_MS = 2 * 60_000L
        private const val MIN_POLL_INTERVAL_MS = 60_000L
        private const val STARTUP_SYNC_GUARD_MS = 30_000L
        private const val GPS_DOMINANCE_WINDOW_MS = 90_000L

        fun start(context: Context) {
            val intent = Intent(context, TrackingService::class.java)
            ContextCompat.startForegroundService(context, intent)
        }

        fun wakeFromMotion(context: Context) {
            val intent = Intent(context, TrackingService::class.java).setAction(ACTION_MOTION_WAKE)
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, TrackingService::class.java))
        }
    }
}
