package dev.beacon.app.ui.components

import android.widget.FrameLayout
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.style.layers.CircleLayer
import org.maplibre.android.style.layers.LineLayer
import org.maplibre.android.style.layers.PropertyFactory.circleColor
import org.maplibre.android.style.layers.PropertyFactory.circleRadius
import org.maplibre.android.style.layers.PropertyFactory.circleStrokeColor
import org.maplibre.android.style.layers.PropertyFactory.circleStrokeWidth
import org.maplibre.android.style.layers.PropertyFactory.lineColor
import org.maplibre.android.style.layers.PropertyFactory.lineDasharray
import org.maplibre.android.style.layers.PropertyFactory.lineWidth
import org.maplibre.android.style.sources.GeoJsonSource

private const val FIND_MY_STYLE_URL = "https://tiles.openfreemap.org/styles/positron"
private const val LINE_SOURCE = "beacon-findmy-line"
private const val ORIGIN_SOURCE = "beacon-findmy-origin"
private const val TARGET_SOURCE = "beacon-findmy-target"
private const val LINE_LAYER = "beacon-findmy-line-layer"
private const val ORIGIN_LAYER = "beacon-findmy-origin-layer"
private const val TARGET_LAYER = "beacon-findmy-target-layer"

private const val TARGET_ACCENT = 0xFFFF6A45.toInt()
private const val ORIGIN_BLUE = 0xFF2563EB.toInt()
private const val STROKE_WHITE = 0xFFFFFFFF.toInt()

/**
 * Dual-pin Find My overview map plotting this phone (blue) and the lost
 * device (orange) connected by the straight-line great-circle bearing.
 */
@Composable
fun FindMyMap(
    targetLatitude: Double,
    targetLongitude: Double,
    originLatitude: Double?,
    originLongitude: Double?,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val latTarget by rememberUpdatedState(targetLatitude)
    val lonTarget by rememberUpdatedState(targetLongitude)
    val latOrigin by rememberUpdatedState(originLatitude)
    val lonOrigin by rememberUpdatedState(originLongitude)

    val mapView = remember {
        runCatching { MapLibre.getInstance(context) }
        MapView(context)
    }
    val controller = remember { FindMyMapController() }

    DisposableEffect(mapView) {
        mapView.onStart()
        mapView.onResume()
        onDispose {
            mapView.onPause()
            mapView.onStop()
            mapView.onDestroy()
        }
    }

    AndroidView(
        modifier = modifier,
        factory = { viewContext ->
            FrameLayout(viewContext).apply {
                addView(
                    mapView,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT,
                    ),
                )
            }
        },
        update = {
            controller.bind(
                mapView = mapView,
                targetLat = latTarget,
                targetLon = lonTarget,
                originLat = latOrigin,
                originLon = lonOrigin,
            )
        },
    )
}

private class FindMyMapController {
    private var map: MapLibreMap? = null
    private var lineSource: GeoJsonSource? = null
    private var originSource: GeoJsonSource? = null
    private var targetSource: GeoJsonSource? = null
    private var styleReady = false
    private var pendingTarget: Pair<Double, Double> = 0.0 to 0.0
    private var pendingOrigin: Pair<Double, Double>? = null
    private var lastCameraKey: String? = null

    fun bind(
        mapView: MapView,
        targetLat: Double,
        targetLon: Double,
        originLat: Double?,
        originLon: Double?,
    ) {
        pendingTarget = targetLat to targetLon
        pendingOrigin = if (originLat != null && originLon != null) originLat to originLon else null

        if (map != null) {
            if (styleReady) updateSourcesAndCamera(targetLat, targetLon, originLat, originLon)
            return
        }

        mapView.getMapAsync { loaded ->
            map = loaded
            loaded.uiSettings.isRotateGesturesEnabled = false
            loaded.uiSettings.isAttributionEnabled = true
            loaded.setStyle(Style.Builder().fromUri(FIND_MY_STYLE_URL)) { style ->
                val targetSrc = GeoJsonSource(TARGET_SOURCE, pointFeature(pendingTarget.first, pendingTarget.second))
                val originSrc = GeoJsonSource(
                    ORIGIN_SOURCE,
                    pendingOrigin?.let { pointFeature(it.first, it.second) } ?: emptyCollection(),
                )
                val lineSrc = GeoJsonSource(
                    LINE_SOURCE,
                    pendingOrigin?.let { lineFeature(it.first, it.second, pendingTarget.first, pendingTarget.second) }
                        ?: emptyCollection(),
                )
                style.addSource(lineSrc)
                style.addSource(originSrc)
                style.addSource(targetSrc)

                style.addLayer(
                    LineLayer(LINE_LAYER, LINE_SOURCE).withProperties(
                        lineColor(TARGET_ACCENT),
                        lineWidth(2.5f),
                        lineDasharray(arrayOf(2.5f, 2f)),
                    ),
                )
                style.addLayer(
                    CircleLayer(ORIGIN_LAYER, ORIGIN_SOURCE).withProperties(
                        circleColor(ORIGIN_BLUE),
                        circleRadius(7f),
                        circleStrokeColor(STROKE_WHITE),
                        circleStrokeWidth(2.5f),
                    ),
                )
                style.addLayer(
                    CircleLayer(TARGET_LAYER, TARGET_SOURCE).withProperties(
                        circleColor(TARGET_ACCENT),
                        circleRadius(8.5f),
                        circleStrokeColor(STROKE_WHITE),
                        circleStrokeWidth(2.5f),
                    ),
                )

                lineSource = lineSrc
                originSource = originSrc
                targetSource = targetSrc
                styleReady = true
                updateSourcesAndCamera(
                    pendingTarget.first,
                    pendingTarget.second,
                    pendingOrigin?.first,
                    pendingOrigin?.second,
                )
            }
        }
    }

    private fun updateSourcesAndCamera(
        targetLat: Double,
        targetLon: Double,
        originLat: Double?,
        originLon: Double?,
    ) {
        targetSource?.setGeoJson(pointFeature(targetLat, targetLon))
        if (originLat != null && originLon != null) {
            originSource?.setGeoJson(pointFeature(originLat, originLon))
            lineSource?.setGeoJson(lineFeature(originLat, originLon, targetLat, targetLon))
        } else {
            originSource?.setGeoJson(emptyCollection())
            lineSource?.setGeoJson(emptyCollection())
        }

        val cameraKey = "$targetLat|$targetLon|${originLat ?: "x"}|${originLon ?: "x"}"
        if (cameraKey == lastCameraKey) return
        lastCameraKey = cameraKey

        val mapInstance = map ?: return
        if (originLat != null && originLon != null &&
            (kotlin.math.abs(originLat - targetLat) > 0.0004 ||
                kotlin.math.abs(originLon - targetLon) > 0.0004)
        ) {
            val bounds = LatLngBounds.Builder()
                .include(LatLng(targetLat, targetLon))
                .include(LatLng(originLat, originLon))
                .build()
            mapInstance.moveCamera(CameraUpdateFactory.newLatLngBounds(bounds, 96))
        } else {
            mapInstance.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(targetLat, targetLon), 15.0))
        }
    }

    private fun pointFeature(lat: Double, lon: Double): String =
        """{"type":"Feature","geometry":{"type":"Point","coordinates":[$lon,$lat]},"properties":{}}"""

    private fun lineFeature(
        fromLat: Double,
        fromLon: Double,
        toLat: Double,
        toLon: Double,
    ): String =
        """{"type":"Feature","geometry":{"type":"LineString","coordinates":[[$fromLon,$fromLat],[$toLon,$toLat]]},"properties":{}}"""

    private fun emptyCollection(): String =
        """{"type":"FeatureCollection","features":[]}"""
}
