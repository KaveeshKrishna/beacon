import { LOCATION_RANGE_HOURS, type LocationRange } from "@/lib/constants";
import type { ActivityEntry } from "@/lib/data/activity";
import type {
  CommandDto,
  DeviceSummary,
  GeofenceDto,
  LocationDto,
  ReconnectCandidate,
} from "@/lib/data/devices";
import type { OverviewPayload } from "@/lib/data/overview";
import type { DevicePhotoDto } from "@/lib/data/photos";
import { deviceStatus, resolvePresenceWindows } from "@/lib/presence";

import { getDemoState } from "./state";
import type { DemoCommand, DemoDevice, DemoGeofence, DemoPhoto } from "./types";

export function haversineDistanceM(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthR = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * earthR * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function toDeviceSummary(device: DemoDevice): DeviceSummary {
  const config = {
    offlineAlertMinutes: device.offlineAlertMinutes,
    offlineAlertMode: device.offlineAlertMode,
    effectiveIntervalMinutes: device.effectiveIntervalMinutes,
    cadenceMode: device.cadenceMode,
    insideGeofence: device.insideGeofence,
    insideGeofenceName: device.insideGeofenceName,
    motionState: device.motionState,
  };
  const windows = resolvePresenceWindows(config);
  const latest =
    device.locations.length > 0
      ? device.locations[device.locations.length - 1]
      : null;

  return {
    id: device.id,
    name: device.name,
    manufacturer: device.manufacturer,
    model: device.model,
    androidVersion: device.androidVersion,
    appVersion: device.appVersion,
    status: device.status,
    presence: deviceStatus(device.lastSeenAt, config),
    trackingProfile: device.trackingProfile,
    batteryLevel: device.batteryLevel,
    isCharging: device.isCharging,
    networkType: device.networkType,
    simState: device.simState,
    fallbackSmsConfigured: Boolean(device.fallbackSmsNumber),
    pushEnabled: device.pushEnabled,
    lostModeAt: device.lostModeAt,
    pairedAt: device.pairedAt,
    lastSeenAt: device.lastSeenAt,
    lastLocationAt: device.lastLocationAt,
    offlineAlertMinutes: windows.configuredAlertMinutes,
    offlineAlertMode: windows.offlineAlertMode,
    effectiveOfflineAlertMinutes: windows.effectiveOfflineAlertMinutes,
    expectedIntervalMinutes: windows.expectedIntervalMinutes,
    onlineWindowMinutes: windows.onlineWindowMinutes,
    cadenceMode: windows.cadenceMode,
    insideGeofence: windows.insideGeofence,
    insideGeofenceName: windows.insideGeofenceName,
    motionState: windows.motionState,
    lastLocation: latest ? ({ ...latest } satisfies LocationDto) : null,
  };
}

export function toGeofenceDto(fence: DemoGeofence): GeofenceDto {
  return {
    id: fence.id,
    name: fence.name,
    centerLat: fence.centerLat,
    centerLon: fence.centerLon,
    radiusM: fence.radiusM,
    notifyOnEnter: fence.notifyOnEnter,
    notifyOnExit: fence.notifyOnExit,
    lastInside: fence.lastInside,
  };
}

export function toCommandDto(cmd: DemoCommand): CommandDto {
  return {
    id: cmd.id,
    type: cmd.type,
    status: cmd.status,
    message: cmd.message,
    contactNumber: cmd.contactNumber,
    createdAt: cmd.createdAt,
    deliveredAt: cmd.deliveredAt,
    completedAt: cmd.completedAt,
    result: cmd.result,
  };
}

export function toPhotoDto(photo: DemoPhoto): DevicePhotoDto {
  return {
    id: photo.id,
    capturedAt: photo.capturedAt,
    width: photo.width,
    height: photo.height,
    byteSize: photo.byteSize,
    url: photo.url,
  };
}

export function getLocationsForRange(
  device: DemoDevice,
  range: LocationRange,
): LocationDto[] {
  const since = Date.now() - LOCATION_RANGE_HOURS[range] * 3_600_000;
  return device.locations
    .filter((pt) => new Date(pt.recordedAt).getTime() >= since)
    .map((pt) => ({ ...pt }));
}

export function getOverviewPayload(): OverviewPayload {
  const state = getDemoState();
  const summaries = state.devices.map(toDeviceSummary);
  const since24h = Date.now() - 24 * 3_600_000;

  let locations24h = 0;
  let geofenceCount = 0;
  let pendingCommands = 0;

  for (const device of state.devices) {
    locations24h += device.locations.filter(
      (pt) => new Date(pt.recordedAt).getTime() >= since24h,
    ).length;
    geofenceCount += device.geofences.length;
    pendingCommands += device.commands.filter(
      (cmd) => cmd.status === "pending",
    ).length;
  }

  const selected =
    summaries.find((d) => d.status === "lost") ??
    summaries.find((d) => d.presence === "online") ??
    summaries[0] ??
    null;

  const selectedDevice = selected
    ? state.devices.find((d) => d.id === selected.id) ?? null
    : null;

  return {
    devices: summaries,
    stats: {
      locations24h,
      geofenceCount,
      pendingCommands,
    },
    activity: state.activity.slice(0, 6) satisfies ActivityEntry[],
    selectedId: selected?.id ?? null,
    points: selectedDevice ? getLocationsForRange(selectedDevice, "24h") : [],
    geofences: selectedDevice
      ? selectedDevice.geofences.map(toGeofenceDto)
      : [],
  };
}

export function getDeviceSnapshot(deviceId: string, range: LocationRange = "24h") {
  const state = getDemoState();
  const device = state.devices.find((d) => d.id === deviceId);
  if (!device) return null;

  return {
    summary: toDeviceSummary(device),
    points: getLocationsForRange(device, range),
    geofences: device.geofences.map(toGeofenceDto),
    commands: device.commands.slice(0, 20).map(toCommandDto),
    photosCount: device.photos.length,
    range,
  };
}

export function getReconnectCandidates(installHash: string): ReconnectCandidate[] {
  const state = getDemoState();
  return state.devices.map((device, index) => {
    const summary = toDeviceSummary(device);
    return {
      id: device.id,
      name: device.name,
      manufacturer: device.manufacturer,
      model: device.model,
      androidVersion: device.androidVersion,
      appVersion: device.appVersion,
      presence: summary.presence,
      batteryLevel: summary.batteryLevel,
      isCharging: summary.isCharging,
      lastSeenAt: summary.lastSeenAt,
      lastLocationAt: summary.lastLocationAt,
      matched: index === 0 && installHash.length === 64,
    };
  });
}

export function buildExportPayload() {
  const state = getDemoState();
  return {
    exportedAt: new Date().toISOString(),
    demoNotice:
      "All data in this export is 100% fabricated inside your browser session by the Beacon interactive demo.",
    account: {
      id: state.user.id,
      name: state.user.name,
      email: state.user.email,
      timezone: state.user.timezone,
      createdAt: state.user.createdAt,
      notifyGeofence: state.user.notifyGeofence,
      notifyOffline: state.user.notifyOffline,
      notifyLowBattery: state.user.notifyLowBattery,
      notifySecurity: state.user.notifySecurity,
    },
    devices: state.devices.map((device) => ({
      id: device.id,
      name: device.name,
      manufacturer: device.manufacturer,
      model: device.model,
      status: device.status,
      trackingProfile: device.trackingProfile,
      locationsCount: device.locations.length,
      geofences: device.geofences.map(toGeofenceDto),
      recentCommands: device.commands.map(toCommandDto),
    })),
    activity: state.activity,
  };
}

export function downloadDemoExport(): void {
  const blob = new Blob([JSON.stringify(buildExportPayload(), null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `beacon-demo-export-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
