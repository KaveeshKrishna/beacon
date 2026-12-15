package dev.beacon.app.location

import android.view.Surface
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class CompassHeadingTest {
    @Test
    fun flatPortraitFacingCardinalDirections() {
        val northFlat = floatArrayOf(
            1f, 0f, 0f,
            0f, 1f, 0f,
            0f, 0f, 1f,
        )
        assertEquals(
            0f,
            CompassMath.trueNorthHeadingDegrees(northFlat, Surface.ROTATION_0, 0f)!!,
            0.1f,
        )

        val eastFlat = floatArrayOf(
            0f, 1f, 0f,
            -1f, 0f, 0f,
            0f, 0f, 1f,
        )
        assertEquals(
            90f,
            CompassMath.trueNorthHeadingDegrees(eastFlat, Surface.ROTATION_0, 0f)!!,
            0.1f,
        )
    }

    @Test
    fun uprightHeldPhoneProjectsRearCameraWithoutGimbalLock() {
        // Vertical portrait facing East: screen normal (+Z_dev) points West (-E),
        // so rear (-Z_dev) points East (+E), +Y_dev points straight Up (+U),
        // and +X_dev points South (-N).
        val uprightEast = floatArrayOf(
            0f, 0f, -1f,
            -1f, 0f, 0f,
            0f, 1f, 0f,
        )
        val heading = CompassMath.trueNorthHeadingDegrees(uprightEast, Surface.ROTATION_0, 0f)
        assertNotNull(heading)
        assertEquals(90f, heading!!, 0.1f)
    }

    @Test
    fun landscapeDisplayRotationShiftsScreenTopVector() {
        val northFlat = floatArrayOf(
            1f, 0f, 0f,
            0f, 1f, 0f,
            0f, 0f, 1f,
        )
        assertEquals(
            90f,
            CompassMath.trueNorthHeadingDegrees(northFlat, Surface.ROTATION_90, 0f)!!,
            0.1f,
        )
        assertEquals(
            270f,
            CompassMath.trueNorthHeadingDegrees(northFlat, Surface.ROTATION_270, 0f)!!,
            0.1f,
        )
    }

    @Test
    fun declinationAndWraparoundSmoothingStayNormalized() {
        val northFlat = floatArrayOf(
            1f, 0f, 0f,
            0f, 1f, 0f,
            0f, 0f, 1f,
        )
        assertEquals(
            355f,
            CompassMath.trueNorthHeadingDegrees(northFlat, Surface.ROTATION_0, -5f)!!,
            0.1f,
        )
        assertEquals(355f, CompassMath.smoothHeading(350f, 10f, 0.25f), 0.01f)
        assertEquals(5f, CompassMath.smoothHeading(10f, 350f, 0.25f), 0.01f)
    }

    @Test
    fun malformedMatrixReturnsNull() {
        assertNull(CompassMath.trueNorthHeadingDegrees(floatArrayOf(1f, 0f), Surface.ROTATION_0, 0f))
    }
}
