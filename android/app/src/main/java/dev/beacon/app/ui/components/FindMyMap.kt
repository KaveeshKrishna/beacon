package dev.beacon.app.ui.components

import android.annotation.SuppressLint
import android.view.MotionEvent
import android.widget.FrameLayout
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.style.layers.CircleLayer
import org.maplibre.android.style.layers.FillLayer
import org.maplibre.android.style.layers.LineLayer
import org.maplibre.android.style.layers.PropertyFactory.circleColor
import org.maplibre.android.style.layers.PropertyFactory.circleRadius
import org.maplibre.android.style.layers.PropertyFactory.circleStrokeColor
import org.maplibre.android.style.layers.PropertyFactory.circleStrokeWidth
import org.maplibre.android.style.layers.PropertyFactory.fillColor
import org.maplibre.android.style.layers.PropertyFactory.fillOpacity
import org.maplibre.android.style.layers.PropertyFactory.lineColor
import org.maplibre.android.style.layers.PropertyFactory.lineDasharray
import org.maplibre.android.style.layers.PropertyFactory.lineOpacity
import org.maplibre.android.style.layers.PropertyFactory.lineWidth
import org.maplibre.android.style.sources.GeoJsonSource

private const val FIND_MY_STYLE_URL = "https://tiles.openfreemap.org/styles/positron"
private const val LINE_SOURCE = "beacon-findmy-line"
private const val ORIGIN_ACC_SOURCE = "beacon-findmy-origin-acc"
private const val TARGET_ACC_SOURCE = "beacon-findmy-target-acc"
private const val ORIGIN_SOURCE = "beacon-findmy-origin"
private const val TARGET_SOURCE = "beacon-findmy-target"

private const val ORIGIN_ACC_FILL_LAYER = "beacon-findmy-origin-acc-fill"
private const val TARGET_ACC_FILL_LAYER = "beacon-findmy-target-acc-fill"
private const val LINE_LAYER = "beacon-findmy-line-layer"
private const val ORIGIN_LAYER = "beacon-findmy-origin-layer"
private const val TARGET_LAYER = "beacon-findmy-target-layer"

private const val TARGET_ACCENT = 0xFFFF6A45.toInt()
private const val ORIGIN_BLUE = 0xFF2563EB.toInt()
private const val STROKE_WHITE = 0xFFFFFFFF.toInt()

/**
 * Dual-pin Find My overview map plotting this phone (blue) and the lost
 * device (orange) with accuracy rings and the straight-line great-circle path.
 */
@Composable
fun FindMyMap(
    targetLatitude: Double,
    targetLongitude: Double,
    targetAccuracyM: Double?,
    originLatitude: Double?,
    originLongitude: Double?,
    originAccuracyM: Double?,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val latTarget by rememberUpdatedState(targetLatitude)
    val lonTarget by rememberUpdatedState(targetLongitude)
    val accTarget by rememberUpdatedState(targetAccuracyM)
    val latOrigin by rememberUpdatedState(originLatitude)
    val lonOrigin by rememberUpdatedState(originLongitude)
    val accOrigin by rememberUpdatedState(originAccuracyM)

    val mapView = remember {
        runCatching { MapLibre.getInstance(context) }
        MapView(context).also(::allowMapDragInsideScroll)
    }
    val controller = remember { FindMyMapController() }

    DisposableEffect(mapView, lifecycleOwner) {
        var started = false
        var resumed = false
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> if (!started) {
                    mapView.onStart()
                    started = true
                }
                Lifecycle.Event.ON_RESUME -> if (!resumed) {
                    mapView.onResume()
                    resumed = true
                }
                Lifecycle.Event.ON_PAUSE -> if (resumed) {
                    mapView.onPause()
                    resumed = false
                }
                Lifecycle.Event.ON_STOP -> if (started) {
                    mapView.onStop()
                    started = false
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            controller.dispose()
            if (resumed) mapView.onPause()
            if (started) mapView.onStop()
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
                targetAcc = accTarget,
                originLat = latOrigin,
                originLon = lonOrigin,
                originAcc = accOrigin,
            )
        },
    )
}

@SuppressLint("ClickableViewAccessibility")
private fun allowMapDragInsideScroll(mapView: MapView) {
    mapView.setOnTouchListener { view, event ->
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE ->
                view.parent?.requestDisallowInterceptTouchEvent(true)
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
                view.parent?.requestDisallowInterceptTouchEvent(false)
        }
        false
    }
}

private data class PinState(
    val lat: Double,
    val lon: Double,
    val accuracyM: Double?,
)

private class FindMyMapController {
    @Volatile
    private var disposed = false
    private var map: MapLibreMap? = null
    private var lineSource: GeoJsonSource? = null
    private var originAccSource: GeoJsonSource? = null
    private var targetAccSource: GeoJsonSource? = null
    private var originSource: GeoJsonSource? = null
    private var targetSource: GeoJsonSource? = null
    private var styleReady = false
    private var pendingTarget = PinState(0.0, 0.0, null)
    private var pendingOrigin: PinState? = null
    private var hasFramed = false
    private var framedTargetLat = 0.0
    private var framedTargetLon = 0.0
    private var framedOriginLat = 0.0
    private var framedOriginLon = 0.0
    private var framedWithOrigin = false

    fun dispose() {
        disposed = true
        styleReady = false
        map = null
    }

    fun bind(
        mapView: MapView,
        targetLat: Double,
        targetLon: Double,
        targetAcc: Double?,
        originLat: Double?,
        originLon: Double?,
        originAcc: Double?,
    ) {
        if (disposed) return
        pendingTarget = PinState(targetLat, targetLon, targetAcc)
        pendingOrigin = if (originLat != null && originLon != null) {
            PinState(originLat, originLon, originAcc)
        } else {
            null
        }

        if (map != null) {
            if (styleReady) updateSourcesAndCamera(pendingTarget, pendingOrigin)
            return
        }

        mapView.getMapAsync { loaded ->
            if (disposed) return@getMapAsync
            map = loaded
            loaded.uiSettings.isRotateGesturesEnabled = false
            loaded.uiSettings.isAttributionEnabled = true
            loaded.setStyle(Style.Builder().fromUri(FIND_MY_STYLE_URL)) { style ->
                if (disposed) return@setStyle
                val targetAccSrc = GeoJsonSource(
                    TARGET_ACC_SOURCE,
                    accuracyCircleFeature(pendingTarget.lat, pendingTarget.lon, pendingTarget.accuracyM)
                        ?: emptyCollection(),
                )
                val originAccSrc = GeoJsonSource(
                    ORIGIN_ACC_SOURCE,
                    pendingOrigin?.let { accuracyCircleFeature(it.lat, it.lon, it.accuracyM) }
                        ?: emptyCollection(),
                )
                val targetSrc = GeoJsonSource(
                    TARGET_SOURCE,
                    pointFeature(pendingTarget.lat, pendingTarget.lon),
                )
                val originSrc = GeoJsonSource(
                    ORIGIN_SOURCE,
                    pendingOrigin?.let { pointFeature(it.lat, it.lon) } ?: emptyCollection(),
                )
                val lineSrc = GeoJsonSource(
                    LINE_SOURCE,
                    pendingOrigin?.let {
                        lineFeature(it.lat, it.lon, pendingTarget.lat, pendingTarget.lon)
                    } ?: emptyCollection(),
                )
                style.addSource(originAccSrc)
                style.addSource(targetAccSrc)
                style.addSource(lineSrc)
                style.addSource(originSrc)
                style.addSource(targetSrc)

                style.addLayer(
                    FillLayer(ORIGIN_ACC_FILL_LAYER, ORIGIN_ACC_SOURCE).withProperties(
                        fillColor(ORIGIN_BLUE),
                        fillOpacity(0.12f),
                    ),
                )
                style.addLayer(
                    FillLayer(TARGET_ACC_FILL_LAYER, TARGET_ACC_SOURCE).withProperties(
                        fillColor(TARGET_ACCENT),
                        fillOpacity(0.14f),
                    ),
                )
                style.addLayer(
                    LineLayer(LINE_LAYER, LINE_SOURCE).withProperties(
                        lineColor(TARGET_ACCENT),
                        lineWidth(2.5f),
                        lineOpacity(0.85f),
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

                originAccSource = originAccSrc
                targetAccSource = targetAccSrc
                lineSource = lineSrc
                originSource = originSrc
                targetSource = targetSrc
                styleReady = true
                updateSourcesAndCamera(pendingTarget, pendingOrigin)
            }
        }
    }

    private fun updateSourcesAndCamera(target: PinState, origin: PinState?) {
        if (disposed) return
        targetSource?.setGeoJson(pointFeature(target.lat, target.lon))
        targetAccSource?.setGeoJson(
            accuracyCircleFeature(target.lat, target.lon, target.accuracyM) ?: emptyCollection(),
        )
        if (origin != null) {
            originSource?.setGeoJson(pointFeature(origin.lat, origin.lon))
            originAccSource?.setGeoJson(
                accuracyCircleFeature(origin.lat, origin.lon, origin.accuracyM) ?: emptyCollection(),
            )
            lineSource?.setGeoJson(lineFeature(origin.lat, origin.lon, target.lat, target.lon))
        } else {
            originSource?.setGeoJson(emptyCollection())
            originAccSource?.setGeoJson(emptyCollection())
            lineSource?.setGeoJson(emptyCollection())
        }

        val originJustAppeared = origin != null && !framedWithOrigin
        val originMoved =
            origin != null &&
                framedWithOrigin &&
                (abs(origin.lat - framedOriginLat) > 0.001 || abs(origin.lon - framedOriginLon) > 0.001)
        val targetMoved =
            !hasFramed ||
                abs(target.lat - framedTargetLat) > 0.0003 ||
                abs(target.lon - framedTargetLon) > 0.0003
        if (!originJustAppeared && !originMoved && !targetMoved) return

        hasFramed = true
        framedTargetLat = target.lat
        framedTargetLon = target.lon
        framedOriginLat = origin?.lat ?: 0.0
        framedOriginLon = origin?.lon ?: 0.0
        framedWithOrigin = origin != null

        val mapInstance = map ?: return
        if (origin != null &&
            (abs(origin.lat - target.lat) > 0.0004 || abs(origin.lon - target.lon) > 0.0004)
        ) {
            val bounds = LatLngBounds.Builder()
                .include(LatLng(target.lat, target.lon))
                .include(LatLng(origin.lat, origin.lon))
                .build()
            mapInstance.moveCamera(CameraUpdateFactory.newLatLngBounds(bounds, 96))
        } else {
            mapInstance.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(target.lat, target.lon), 15.0))
        }
    }

    private fun accuracyCircleFeature(lat: Double, lon: Double, radiusM: Double?): String? {
        if (radiusM == null || !radiusM.isFinite() || radiusM < 5.0) return null
        val clampedRadius = radiusM.coerceIn(5.0, 20_000.0)
        val latRad = lat * PI / 180.0
        val cosLat = cos(latRad).coerceAtLeast(0.01)
        val steps = 40
        val ring = StringBuilder("[")
        for (i in 0..steps) {
            val angle = (i.toDouble() / steps) * 2.0 * PI
            val dLat = (clampedRadius * cos(angle)) / 111_320.0
            val dLon = (clampedRadius * sin(angle)) / (111_320.0 * cosLat)
            if (i > 0) ring.append(',')
            ring.append('[').append(lon + dLon).append(',').append(lat + dLat).append(']')
        }
        ring.append(']')
        return """{"type":"Feature","geometry":{"type":"Polygon","coordinates":[$ring]},"properties":{}}"""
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
