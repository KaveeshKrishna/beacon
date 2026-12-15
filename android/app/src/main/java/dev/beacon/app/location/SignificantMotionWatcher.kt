package dev.beacon.app.location

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorManager
import android.hardware.TriggerEvent
import android.hardware.TriggerEventListener
import dev.beacon.app.core.AppPreferences
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Play-Services-free low-power motion wake-up using hardware Significant Motion.
 *
 * When a stationary phone begins moving across a city block or building exit,
 * this one-shot trigger schedules a debounced geofence verification sync without
 * running a 24/7 location foreground service.
 */
object SignificantMotionWatcher {
    private const val MOTION_DEBOUNCE_MS = 90_000L
    private val armed = AtomicBoolean(false)
    @Volatile
    private var activeListener: TriggerEventListener? = null

    fun sync(context: Context, prefs: AppPreferences) {
        if (shouldWatch(prefs)) {
            arm(context.applicationContext, prefs)
        } else {
            disarm(context.applicationContext)
        }
    }

    private fun shouldWatch(prefs: AppPreferences): Boolean {
        if (prefs.pairing() == null || prefs.authRevoked || prefs.lostMode) return false
        val watchingFences = prefs.instantFenceAlerts && prefs.geofences.isNotEmpty()
        val fastOutsideCadence = prefs.effectiveIntervalMinutes() in 1 until TrackingScheduler.MIN_PERIODIC_MINUTES
        return watchingFences || fastOutsideCadence
    }

    private fun arm(appContext: Context, prefs: AppPreferences) {
        if (!armed.compareAndSet(false, true)) return
        val manager = appContext.getSystemService(SensorManager::class.java)
        val sensor = manager?.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION)
        if (manager == null || sensor == null) {
            armed.set(false)
            return
        }

        val listener = object : TriggerEventListener() {
            override fun onTrigger(event: TriggerEvent?) {
                armed.set(false)
                if (!shouldWatch(prefs)) return

                val wasStationary = prefs.markDeviceMoved()
                val now = System.currentTimeMillis()
                if (wasStationary && TrackingScheduler.shouldRunForegroundService(prefs)) {
                    TrackingScheduler.onMotionResumed(appContext, prefs)
                }
                if (prefs.instantFenceAlerts &&
                    prefs.geofences.isNotEmpty() &&
                    now - prefs.lastMotionTriggerAt >= MOTION_DEBOUNCE_MS
                ) {
                    prefs.lastMotionTriggerAt = now
                    TrackingScheduler.verifyFenceSoon(appContext, delaySeconds = 10L)
                }
                arm(appContext, prefs)
            }
        }
        activeListener = listener
        val started = runCatching { manager.requestTriggerSensor(listener, sensor) }
            .getOrDefault(false)
        if (!started) {
            armed.set(false)
            activeListener = null
        }
    }

    fun disarm(appContext: Context) {
        val listener = activeListener ?: run {
            armed.set(false)
            return
        }
        val manager = appContext.getSystemService(SensorManager::class.java)
        val sensor = manager?.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION)
        if (manager != null && sensor != null) {
            runCatching { manager.cancelTriggerSensor(listener, sensor) }
        }
        activeListener = null
        armed.set(false)
    }
}
