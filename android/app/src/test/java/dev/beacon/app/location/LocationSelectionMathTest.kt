package dev.beacon.app.location

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocationSelectionMathTest {
    @Test
    fun enforcesLastKnownCacheAgeAndAccuracyBounds() {
        assertTrue(
            LocationSelectionMath.isUsableLastKnownCache(
                ageMs = 60_000L,
                accuracyM = 25f,
                maxCacheAgeMs = 90_000L,
                maxAccuracyM = 30f,
            ),
        )
        assertFalse(
            LocationSelectionMath.isUsableLastKnownCache(
                ageMs = 95_000L,
                accuracyM = 15f,
                maxCacheAgeMs = 90_000L,
                maxAccuracyM = 30f,
            ),
        )
        assertFalse(
            LocationSelectionMath.isUsableLastKnownCache(
                ageMs = 15_000L,
                accuracyM = 65f,
                maxCacheAgeMs = 90_000L,
                maxAccuracyM = 30f,
            ),
        )
        assertFalse(
            LocationSelectionMath.isFreshEnough(ageMs = 16 * 60_000L, maxAgeMs = 15 * 60_000L),
        )
        assertFalse(
            LocationSelectionMath.isFreshEnough(ageMs = -1_000L, maxAgeMs = 15 * 60_000L),
        )
    }

    @Test
    fun skipsGpsOnLowUnpluggedBatteryIncludingZeroPercent() {
        assertTrue(
            LocationSelectionMath.shouldSkipLowBatteryGps(
                batteryLevel = 0,
                isCharging = false,
                highAccuracy = false,
                lostMode = false,
            ),
        )
        assertTrue(
            LocationSelectionMath.shouldSkipLowBatteryGps(
                batteryLevel = 15,
                isCharging = null,
                highAccuracy = false,
                lostMode = false,
            ),
        )
        assertFalse(
            LocationSelectionMath.shouldSkipLowBatteryGps(
                batteryLevel = 10,
                isCharging = true,
                highAccuracy = false,
                lostMode = false,
            ),
        )
        assertFalse(
            LocationSelectionMath.shouldSkipLowBatteryGps(
                batteryLevel = 5,
                isCharging = false,
                highAccuracy = true,
                lostMode = false,
            ),
        )
        assertFalse(
            LocationSelectionMath.shouldSkipLowBatteryGps(
                batteryLevel = 5,
                isCharging = false,
                highAccuracy = false,
                lostMode = true,
            ),
        )
    }

    @Test
    fun rejectsCoarseNetworkFixWhenPreciseGpsIsRecent() {
        assertTrue(
            LocationSelectionMath.shouldPreferRecentGps(
                isGps = false,
                accuracyM = 95f,
                recentGpsAgeMs = 60_000L,
                recentGpsAccuracyM = 18f,
            ),
        )
        assertFalse(
            LocationSelectionMath.shouldPreferRecentGps(
                isGps = false,
                accuracyM = 95f,
                recentGpsAgeMs = 240_000L,
                recentGpsAccuracyM = 18f,
            ),
        )
        assertFalse(
            LocationSelectionMath.shouldPreferRecentGps(
                isGps = false,
                accuracyM = 30f,
                recentGpsAgeMs = 60_000L,
                recentGpsAccuracyM = 18f,
            ),
        )
    }
}
