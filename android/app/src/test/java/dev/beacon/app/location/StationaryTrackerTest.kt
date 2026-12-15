package dev.beacon.app.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StationaryTrackerTest {
    @Test
    fun transitionsToStationaryAfterThreeMinutesWithinRadius() {
        val t0 = 1_000_000L
        val first = StationaryMath.evaluateSample(
            current = StationaryState(),
            latitude = 28.6139,
            longitude = 77.2090,
            speedMps = 0.1f,
            recordedAtMs = t0,
            accuracyM = 18.0,
        )
        assertFalse(first.isStationary)
        assertEquals(1, first.consecutiveFixes)

        // Two minutes is still under the 3-minute stillness window.
        val tooSoon = StationaryMath.evaluateSample(
            current = first,
            latitude = 28.61395,
            longitude = 77.20905,
            speedMps = 0.0f,
            recordedAtMs = t0 + 2 * 60_000L,
            accuracyM = 15.0,
        )
        assertFalse(tooSoon.isStationary)
        assertEquals(2, tooSoon.consecutiveFixes)

        val still = StationaryMath.evaluateSample(
            current = tooSoon,
            latitude = 28.61398,
            longitude = 77.20906,
            speedMps = null,
            recordedAtMs = t0 + 4 * 60_000L,
            accuracyM = 20.0,
        )
        assertTrue(still.isStationary)
        assertEquals(3, still.consecutiveFixes)
    }

    @Test
    fun resetsStationaryOnMovementDisplacementOrHighSpeed() {
        val t0 = 2_000_000L
        val still = StationaryState(
            anchorLat = 28.6139,
            anchorLon = 77.2090,
            anchorAtMs = t0,
            consecutiveFixes = 4,
            isStationary = true,
        )

        // Coarse >150 m fixes should be ignored without breaking stationary state.
        val noisy = StationaryMath.evaluateSample(
            current = still,
            latitude = 28.6160,
            longitude = 77.2110,
            speedMps = 0.0f,
            recordedAtMs = t0 + 10 * 60_000L,
            accuracyM = 320.0,
        )
        assertTrue(noisy.isStationary)
        assertEquals(4, noisy.consecutiveFixes)

        // Moving ~110 m (> 35 m threshold) with crisp accuracy resets to moving.
        val displaced = StationaryMath.evaluateSample(
            current = noisy,
            latitude = 28.6149,
            longitude = 77.2090,
            speedMps = 0.2f,
            recordedAtMs = t0 + 12 * 60_000L,
            accuracyM = 16.0,
        )
        assertFalse(displaced.isStationary)
        assertEquals(1, displaced.consecutiveFixes)

        // Speed >= 1.5 m/s immediately clears stillness even at small displacement.
        val fast = StationaryMath.evaluateSample(
            current = still,
            latitude = 28.6139,
            longitude = 77.2090,
            speedMps = 1.8f,
            recordedAtMs = t0 + 6 * 60_000L,
            accuracyM = 12.0,
        )
        assertFalse(fast.isStationary)
        assertEquals(1, fast.consecutiveFixes)
    }

    @Test
    fun stepsDownShortOutsideCadenceOnlyWhenUnpluggedAndStationary() {
        assertEquals(
            20,
            StationaryMath.effectiveIntervalMinutes(
                baseIntervalMinutes = 5,
                lostMode = false,
                isCharging = false,
                stationary = true,
            ),
        )
        assertEquals(
            5,
            StationaryMath.effectiveIntervalMinutes(
                baseIntervalMinutes = 5,
                lostMode = true,
                isCharging = false,
                stationary = true,
            ),
        )
        assertEquals(
            5,
            StationaryMath.effectiveIntervalMinutes(
                baseIntervalMinutes = 5,
                lostMode = false,
                isCharging = true,
                stationary = true,
            ),
        )
        assertEquals(
            60,
            StationaryMath.effectiveIntervalMinutes(
                baseIntervalMinutes = 60,
                lostMode = false,
                isCharging = false,
                stationary = true,
            ),
        )
    }
}
