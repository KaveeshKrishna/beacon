import {
  DEMO_DEVICE_GALAXY_ID,
  DEMO_DEVICE_PIXEL_ID,
  GALAXY_LOST_LOOP,
} from "./fixtures";
import { emitDemoEvent, getDemoState, notifyState } from "./state";

let started = false;
let intervalId: number | null = null;

function headingBetween(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const angle = (Math.atan2(lon2 - lon1, lat2 - lat1) * 180) / Math.PI;
  return Math.round((angle + 360) % 360);
}

/**
 * Gentle client-side simulator that moves the Lost Mode handset along its
 * Portland riverfront loop and adds tiny indoor jitter inside Pixel 9 Pro's
 * Home fence (demonstrating why hysteresis avoids false enter/exit alerts).
 */
export function startDemoLiveSim(): void {
  if (typeof window === "undefined" || started) return;
  started = true;

  intervalId = window.setInterval(() => {
    if (document.visibilityState === "hidden") return;
    const state = getDemoState();
    if (!state.authenticated) return;
    const nowIso = new Date().toISOString();

    const galaxy = state.devices.find((d) => d.id === DEMO_DEVICE_GALAXY_ID);
    if (galaxy && galaxy.status === "lost") {
      galaxy.simLoopPhase = (galaxy.simLoopPhase + 1) % GALAXY_LOST_LOOP.length;
      const [lat, lon] = GALAXY_LOST_LOOP[galaxy.simLoopPhase];
      const [nextLat, nextLon] =
        GALAXY_LOST_LOOP[(galaxy.simLoopPhase + 1) % GALAXY_LOST_LOOP.length];
      const prev = galaxy.locations[galaxy.locations.length - 1];
      // Keep battery realistic inside 12%..26% while visitors watch.
      const nextBattery =
        galaxy.batteryLevel !== null && galaxy.batteryLevel > 12
          ? Math.max(12, galaxy.batteryLevel - (galaxy.simLoopPhase % 4 === 0 ? 1 : 0))
          : 24;
      galaxy.batteryLevel = nextBattery;
      galaxy.lastSeenAt = nowIso;
      galaxy.lastLocationAt = nowIso;
      galaxy.locations.push({
        id: state.nextLocationId++,
        recordedAt: nowIso,
        receivedAt: nowIso,
        latitude: lat,
        longitude: lon,
        accuracyM: Math.round(5 + Math.random() * 5),
        altitudeM: 13,
        speedMps: 2.2,
        headingDeg: headingBetween(lat, lon, nextLat, nextLon),
        batteryLevel: nextBattery,
        isCharging: false,
        provider: "gps",
        networkType: "lte",
        isMocked: false,
        sequence: (prev?.sequence ?? 0) + 1,
      });
      if (galaxy.locations.length > 350) galaxy.locations.shift();
      emitDemoEvent({ kind: "device", deviceId: galaxy.id });
    }

    const pixel = state.devices.find((d) => d.id === DEMO_DEVICE_PIXEL_ID);
    if (pixel && pixel.lastSeenAt) {
      // Refresh check-in heartbeat occasionally without generating false crossings.
      pixel.lastSeenAt = nowIso;
      const latest = pixel.locations[pixel.locations.length - 1];
      if (latest && Math.random() < 0.35) {
        pixel.locations.push({
          id: state.nextLocationId++,
          recordedAt: nowIso,
          receivedAt: nowIso,
          latitude: Number((latest.latitude + (Math.random() - 0.5) * 0.00009).toFixed(6)),
          longitude: Number((latest.longitude + (Math.random() - 0.5) * 0.00011).toFixed(6)),
          accuracyM: Math.round(14 + Math.random() * 8),
          altitudeM: 22,
          speedMps: 0,
          headingDeg: null,
          batteryLevel: pixel.batteryLevel,
          isCharging: false,
          provider: "fused",
          networkType: "wifi",
          isMocked: false,
          sequence: latest.sequence + 1,
        });
        pixel.lastLocationAt = nowIso;
        if (pixel.locations.length > 400) pixel.locations.shift();
        emitDemoEvent({ kind: "device", deviceId: pixel.id });
      }
    }

    notifyState();
  }, 15_000);
}

export function stopDemoLiveSim(): void {
  if (intervalId !== null) {
    window.clearInterval(intervalId);
    intervalId = null;
  }
  started = false;
}
