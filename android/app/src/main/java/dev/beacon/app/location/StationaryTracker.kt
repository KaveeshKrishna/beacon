package dev.beacon.app.location

import dev.beacon.app.core.GeofenceMath

data class StationaryState(
    val anchorLat: Double? = null,
    val anchorLon: Double? = null,
    val anchorAtMs: Long = 0L,
    val consecutiveFixes: Int = 0,
    val isStationary: Boolean = false,
)

/**
 * Pure stillness state machine using displacement, speed, and duration so it can
 * run without extra OS runtime permissions and be unit-tested on the JVM.
 */
object StationaryMath {
    const val DISPLACEMENT_RESET_M = 35.0
    const val MOVING_SPEED_MPS = 1.5f
    const val MAX_STILL_SPEED_MPS = 0.8f
    const val MIN_STATIONARY_FIXES = 2
    const val MIN_STATIONARY_WINDOW_MS = 3 * 60_000L
    const val STEP_DOWN_MINUTES = 20

    fun evaluateSample(
        current: StationaryState,
        latitude: Double,
        longitude: Double,
        speedMps: Float?,
        recordedAtMs: Long,
        accuracyM: Double,
    ): StationaryState {
        // Too-coarse fixes can drift across a whole neighborhood; leave the
        // existing stillness classification untouched rather than resetting cleanly.
        if (accuracyM > 150.0) {
            return current
        }
        if (speedMps != null && speedMps >= MOVING_SPEED_MPS) {
            return StationaryState(
                anchorLat = latitude,
                anchorLon = longitude,
                anchorAtMs = recordedAtMs,
                consecutiveFixes = 1,
                isStationary = false,
            )
        }

        val anchorLat = current.anchorLat
        val anchorLon = current.anchorLon
        if (anchorLat == null || anchorLon == null || current.anchorAtMs <= 0L) {
            return StationaryState(
                anchorLat = latitude,
                anchorLon = longitude,
                anchorAtMs = recordedAtMs,
                consecutiveFixes = 1,
                isStationary = false,
            )
        }

        val movedMeters = GeofenceMath.distanceMeters(anchorLat, anchorLon, latitude, longitude)
        val movementThreshold = maxOf(DISPLACEMENT_RESET_M, accuracyM * 0.65)
        if (movedMeters > movementThreshold) {
            return StationaryState(
                anchorLat = latitude,
                anchorLon = longitude,
                anchorAtMs = recordedAtMs,
                consecutiveFixes = 1,
                isStationary = false,
            )
        }

        val nextCount = (current.consecutiveFixes + 1).coerceAtMost(100)
        val elapsedMs = (recordedAtMs - current.anchorAtMs).coerceAtLeast(0L)
        val speedStill = speedMps == null || speedMps <= MAX_STILL_SPEED_MPS
        val nowStill = speedStill &&
            nextCount >= MIN_STATIONARY_FIXES &&
            elapsedMs >= MIN_STATIONARY_WINDOW_MS

        return StationaryState(
            anchorLat = anchorLat,
            anchorLon = anchorLon,
            anchorAtMs = current.anchorAtMs,
            consecutiveFixes = nextCount,
            isStationary = current.isStationary || nowStill,
        )
    }

    /**
     * Relaxes active < 15 min outside-geofence sampling (e.g. 5 min -> 20 min)
     * while the device sits still and unplugged, keeping Lost Mode and slower
     * schedules completely untouched.
     */
    fun effectiveIntervalMinutes(
        baseIntervalMinutes: Int,
        lostMode: Boolean,
        isCharging: Boolean?,
        stationary: Boolean,
    ): Int {
        if (lostMode || isCharging == true || !stationary) return baseIntervalMinutes
        if (baseIntervalMinutes in 1 until 15) {
            return maxOf(baseIntervalMinutes, STEP_DOWN_MINUTES)
        }
        return baseIntervalMinutes
    }

    fun motionStateLabel(stationary: Boolean, hasSample: Boolean): String = when {
        !hasSample -> "unknown"
        stationary -> "stationary"
        else -> "moving"
    }
}
