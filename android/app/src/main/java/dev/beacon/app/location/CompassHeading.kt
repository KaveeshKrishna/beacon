package dev.beacon.app.location

import kotlin.math.atan2
import kotlin.math.hypot

/**
 * Pure 3D compass projection from a row-major 3x3 rotation matrix mapping
 * device coordinates (X right, Y top, Z out of screen) to world ENU coordinates
 * (X East, Y North, Z Up).
 *
 * Projecting both the rotated screen-top vector and the camera-forward vector
 * (-Z) onto the horizontal East-North plane and picking whichever has the larger
 * horizontal lever arm avoids Euler gimbal lock when the phone is held upright
 * while keeping flat tabletop use identical.
 */
object CompassMath {
    const val ROTATION_0 = 0
    const val ROTATION_90 = 1
    const val ROTATION_180 = 2
    const val ROTATION_270 = 3

    fun trueNorthHeadingDegrees(
        rotationMatrix: FloatArray,
        displayRotation: Int,
        declinationDegrees: Float,
    ): Float? {
        if (rotationMatrix.size < 9) return null
        val (tx, ty) = when (displayRotation) {
            ROTATION_90 -> 1f to 0f
            ROTATION_180 -> 0f to -1f
            ROTATION_270 -> -1f to 0f
            else -> 0f to 1f
        }

        // Row 0 of R is world East; row 1 of R is world North.
        val topEast = rotationMatrix[0] * tx + rotationMatrix[1] * ty
        val topNorth = rotationMatrix[3] * tx + rotationMatrix[4] * ty
        val topNorm = hypot(topEast.toDouble(), topNorth.toDouble())

        // Rear camera faces -Z_dev = (0, 0, -1).
        val camEast = -rotationMatrix[2]
        val camNorth = -rotationMatrix[5]
        val camNorm = hypot(camEast.toDouble(), camNorth.toDouble())

        val (east, north, norm) = if (camNorm > topNorm) {
            Triple(camEast.toDouble(), camNorth.toDouble(), camNorm)
        } else {
            Triple(topEast.toDouble(), topNorth.toDouble(), topNorm)
        }
        if (norm < 1e-3) return null

        val magneticDeg = Math.toDegrees(atan2(east, north)).toFloat()
        return normalizeDegrees(magneticDeg + declinationDegrees)
    }

    fun smoothHeading(
        previous: Float?,
        next: Float,
        alpha: Float = 0.25f,
    ): Float {
        val target = normalizeDegrees(next)
        if (previous == null) return target
        var delta = target - previous
        if (delta > 180f) delta -= 360f
        if (delta < -180f) delta += 360f
        return normalizeDegrees(previous + delta * alpha)
    }

    fun normalizeDegrees(degrees: Float): Float = ((degrees % 360f) + 360f) % 360f
}
