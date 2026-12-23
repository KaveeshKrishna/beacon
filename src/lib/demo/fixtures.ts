import { DEMO_PHOTO_ASSETS } from "./assets";
import type {
  DemoActivityEntry,
  DemoDevice,
  DemoEmailLog,
  DemoGeofence,
  DemoLocation,
  DemoMobileSessionRow,
  DemoSessionRow,
  DemoState,
} from "./types";

/**
 * 100% fabricated Portland, Oregon dataset. Uses RFC 2606 reserved `.invalid`
 * email addresses and FCC reserved `555-01xx` phone numbers so nothing can
 * correlate with any real person, device, or location.
 */
export const DEMO_USER_ID = "00000000-0000-4000-8000-000000000001";
export const DEMO_DEVICE_PIXEL_ID = "11111111-1111-4111-8111-111111111101";
export const DEMO_DEVICE_GALAXY_ID = "11111111-1111-4111-8111-111111111102";
export const DEMO_DEVICE_ONEPLUS_ID = "11111111-1111-4111-8111-111111111103";

export const DEMO_CREDENTIALS = {
  email: "maya.demo@beacon.invalid",
  password: "demo-password-2026",
};

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

// Public landmark loop in Portland, OR (no residences or private locations).
export const PORTLAND_HOME = { lat: 45.5262, lon: -122.6819 }; // NW Pearl District plaza area
export const PORTLAND_STUDIO = { lat: 45.5152, lon: -122.6754 }; // Downtown transit corridor
export const PORTLAND_TRAILHEAD = { lat: 45.5318, lon: -122.7104 }; // Forest Park edge

export const GALAXY_LOST_LOOP: Array<[number, number]> = [
  [45.5286, -122.6694], // Union Station riverfront
  [45.5264, -122.6691],
  [45.5237, -122.6696],
  [45.5214, -122.6709],
  [45.5193, -122.6716], // Waterfront Park promenade
  [45.5171, -122.6725],
  [45.5159, -122.6747],
  [45.5162, -122.6780],
  [45.5180, -122.6798],
  [45.5205, -122.6792],
  [45.5228, -122.6776],
  [45.5249, -122.6751],
  [45.5271, -122.6729],
  [45.5284, -122.6711],
];

function headingBetween(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLon = lon2 - lon1;
  const dLat = lat2 - lat1;
  const angle = (Math.atan2(dLon, dLat) * 180) / Math.PI;
  return Math.round((angle + 360) % 360);
}

function buildPixelLocations(now: number, startId: number): {
  rows: DemoLocation[];
  nextId: number;
} {
  const rows: DemoLocation[] = [];
  let id = startId;
  let seq = 1;

  // Older 7d-to-24h commuter breadcrumbs (every 6h)
  const longWaypoints: Array<[number, number, number, string]> = [
    [PORTLAND_HOME.lat, PORTLAND_HOME.lon, 6 * DAY, "wifi"],
    [PORTLAND_STUDIO.lat, PORTLAND_STUDIO.lon, 5.5 * DAY, "5g"],
    [PORTLAND_HOME.lat, PORTLAND_HOME.lon, 5 * DAY, "wifi"],
    [PORTLAND_TRAILHEAD.lat, PORTLAND_TRAILHEAD.lon, 4 * DAY, "lte"],
    [PORTLAND_HOME.lat, PORTLAND_HOME.lon, 3.5 * DAY, "wifi"],
    [PORTLAND_STUDIO.lat, PORTLAND_STUDIO.lon, 2.5 * DAY, "5g"],
    [PORTLAND_HOME.lat, PORTLAND_HOME.lon, 1.8 * DAY, "wifi"],
    [PORTLAND_TRAILHEAD.lat, PORTLAND_TRAILHEAD.lon, 30 * HOUR, "lte"],
  ];

  for (const [lat, lon, age, net] of longWaypoints) {
    const t = now - age;
    rows.push({
      id: id++,
      recordedAt: iso(t),
      receivedAt: iso(t + 4_000),
      latitude: lat,
      longitude: lon,
      accuracyM: net === "wifi" ? 18 : 11,
      altitudeM: 22,
      speedMps: 0,
      headingDeg: null,
      batteryLevel: 84,
      isCharging: net === "wifi",
      provider: net === "wifi" ? "fused" : "gps",
      networkType: net,
      isMocked: false,
      sequence: seq++,
    });
  }

  // Last 24h morning walk -> Studio -> Home (rich trail for scrubber)
  const trail24h: Array<{ lat: number; lon: number; agoMin: number; net: string; bat: number; charging: boolean; acc: number }> = [
    { lat: 45.5262, lon: -122.6819, agoMin: 1260, net: "wifi", bat: 96, charging: true, acc: 16 },
    { lat: 45.5263, lon: -122.6817, agoMin: 1080, net: "wifi", bat: 100, charging: true, acc: 18 },
    { lat: 45.5256, lon: -122.6808, agoMin: 840, net: "5g", bat: 98, charging: false, acc: 9 },
    { lat: 45.5238, lon: -122.6793, agoMin: 825, net: "5g", bat: 97, charging: false, acc: 8 },
    { lat: 45.5214, lon: -122.6778, agoMin: 810, net: "5g", bat: 95, charging: false, acc: 7 },
    { lat: 45.5186, lon: -122.6765, agoMin: 795, net: "5g", bat: 94, charging: false, acc: 8 },
    { lat: 45.5162, lon: -122.6757, agoMin: 780, net: "5g", bat: 93, charging: false, acc: 7 },
    { lat: 45.5152, lon: -122.6754, agoMin: 760, net: "wifi", bat: 91, charging: false, acc: 15 },
    { lat: 45.5153, lon: -122.6753, agoMin: 640, net: "wifi", bat: 88, charging: false, acc: 17 },
    { lat: 45.5151, lon: -122.6755, agoMin: 520, net: "wifi", bat: 84, charging: false, acc: 14 },
    { lat: 45.5152, lon: -122.6754, agoMin: 400, net: "wifi", bat: 86, charging: true, acc: 15 },
    { lat: 45.5174, lon: -122.6763, agoMin: 260, net: "5g", bat: 89, charging: false, acc: 8 },
    { lat: 45.5204, lon: -122.6779, agoMin: 245, net: "5g", bat: 88, charging: false, acc: 9 },
    { lat: 45.5236, lon: -122.6798, agoMin: 230, net: "5g", bat: 86, charging: false, acc: 7 },
    { lat: 45.5259, lon: -122.6815, agoMin: 215, net: "wifi", bat: 84, charging: false, acc: 15 },
    { lat: 45.5261, lon: -122.6818, agoMin: 155, net: "wifi", bat: 82, charging: false, acc: 19 },
    { lat: 45.5263, lon: -122.6820, agoMin: 95, net: "wifi", bat: 81, charging: false, acc: 21 },
    { lat: 45.5262, lon: -122.6818, agoMin: 35, net: "wifi", bat: 79, charging: false, acc: 16 },
    { lat: 45.5262, lon: -122.6819, agoMin: 4, net: "wifi", bat: 78, charging: false, acc: 14 },
  ];

  for (let i = 0; i < trail24h.length; i += 1) {
    const pt = trail24h[i];
    const prev = i > 0 ? trail24h[i - 1] : null;
    const t = now - pt.agoMin * MINUTE;
    rows.push({
      id: id++,
      recordedAt: iso(t),
      receivedAt: iso(t + 2_500),
      latitude: pt.lat,
      longitude: pt.lon,
      accuracyM: pt.acc,
      altitudeM: 21 + (i % 4),
      speedMps: pt.net === "5g" ? 1.4 : 0,
      headingDeg: prev ? headingBetween(prev.lat, prev.lon, pt.lat, pt.lon) : null,
      batteryLevel: pt.bat,
      isCharging: pt.charging,
      provider: pt.net === "wifi" ? "fused" : "gps",
      networkType: pt.net,
      isMocked: false,
      sequence: seq++,
    });
  }

  return { rows, nextId: id };
}

function buildGalaxyLocations(now: number, startId: number): {
  rows: DemoLocation[];
  nextId: number;
} {
  const rows: DemoLocation[] = [];
  let id = startId;
  let seq = 1;

  // Earlier 24h breadcrumb
  const count = 10;
  for (let i = 0; i < count; i += 1) {
    const [lat, lon] = GALAXY_LOST_LOOP[i];
    const next = GALAXY_LOST_LOOP[(i + 1) % GALAXY_LOST_LOOP.length];
    const t = now - (count - i) * 3.5 * MINUTE;
    rows.push({
      id: id++,
      recordedAt: iso(t),
      receivedAt: iso(t + 1_800),
      latitude: lat,
      longitude: lon,
      accuracyM: 6 + (i % 5),
      altitudeM: 12 + (i % 3),
      speedMps: 2.1 + (i % 3) * 0.4,
      headingDeg: headingBetween(lat, lon, next[0], next[1]),
      batteryLevel: Math.max(24, 38 - i),
      isCharging: false,
      provider: "gps",
      networkType: "lte",
      isMocked: false,
      sequence: seq++,
    });
  }

  // Add a couple of 6h/18h older anchor points near Burnside/downtown
  const older: Array<[number, number, number, number]> = [
    [45.5245, -122.6710, 18 * HOUR, 64],
    [45.5270, -122.6698, 9 * HOUR, 52],
    [45.5290, -122.6692, 4 * HOUR, 43],
  ];
  const olderRows: DemoLocation[] = older.map(([lat, lon, age, bat], idx) => ({
    id: id++,
    recordedAt: iso(now - age),
    receivedAt: iso(now - age + 3_000),
    latitude: lat,
    longitude: lon,
    accuracyM: 12,
    altitudeM: 15,
    speedMps: 0.6,
    headingDeg: 180,
    batteryLevel: bat,
    isCharging: false,
    provider: "fused",
    networkType: "lte",
    isMocked: false,
    sequence: idx + 1,
  }));

  return {
    rows: [...olderRows, ...rows.map((r, idx) => ({ ...r, sequence: olderRows.length + idx + 1 }))],
    nextId: id,
  };
}

function buildOnePlusLocations(now: number, startId: number): {
  rows: DemoLocation[];
  nextId: number;
} {
  const rows: DemoLocation[] = [];
  let id = startId;
  const pts: Array<[number, number, number, number]> = [
    [PORTLAND_HOME.lat, PORTLAND_HOME.lon, 3 * DAY, 62],
    [PORTLAND_STUDIO.lat, PORTLAND_STUDIO.lon, 2 * DAY, 48],
    [45.5208, -122.6798, 22 * HOUR, 31],
    [45.5221, -122.6789, 14 * HOUR, 24],
    [45.5234, -122.6781, 8 * HOUR, 19],
    [45.5239, -122.6776, 4 * HOUR + 12 * MINUTE, 14],
  ];

  pts.forEach(([lat, lon, age, bat], idx) => {
    const t = now - age;
    rows.push({
      id: id++,
      recordedAt: iso(t),
      receivedAt: iso(t + 5_000),
      latitude: lat,
      longitude: lon,
      accuracyM: 28,
      altitudeM: 19,
      speedMps: 0,
      headingDeg: null,
      batteryLevel: bat,
      isCharging: false,
      provider: "fused",
      networkType: "5g",
      isMocked: false,
      sequence: idx + 1,
    });
  });

  return { rows, nextId: id };
}

export function createInitialDemoState(): DemoState {
  const now = Date.now();
  let nextLocationId = 1;

  const pixelLocs = buildPixelLocations(now, nextLocationId);
  nextLocationId = pixelLocs.nextId;

  const galaxyLocs = buildGalaxyLocations(now, nextLocationId);
  nextLocationId = galaxyLocs.nextId;

  const onePlusLocs = buildOnePlusLocations(now, nextLocationId);
  nextLocationId = onePlusLocs.nextId;

  const pixelGeofences: DemoGeofence[] = [
    {
      id: "22222222-2222-4222-8222-222222222201",
      deviceId: DEMO_DEVICE_PIXEL_ID,
      name: "Home",
      centerLat: PORTLAND_HOME.lat,
      centerLon: PORTLAND_HOME.lon,
      radiusM: 220,
      notifyOnEnter: true,
      notifyOnExit: true,
      lastInside: true,
      pendingInside: null,
      pendingSince: null,
      lastFixAt: iso(now - 4 * MINUTE),
      createdAt: iso(now - 24 * DAY),
    },
    {
      id: "22222222-2222-4222-8222-222222222202",
      deviceId: DEMO_DEVICE_PIXEL_ID,
      name: "Studio Office",
      centerLat: PORTLAND_STUDIO.lat,
      centerLon: PORTLAND_STUDIO.lon,
      radiusM: 180,
      notifyOnEnter: true,
      notifyOnExit: true,
      lastInside: false,
      pendingInside: null,
      pendingSince: null,
      lastFixAt: iso(now - 4 * MINUTE),
      createdAt: iso(now - 20 * DAY),
    },
    {
      id: "22222222-2222-4222-8222-222222222203",
      deviceId: DEMO_DEVICE_PIXEL_ID,
      name: "Forest Park Trailhead",
      centerLat: PORTLAND_TRAILHEAD.lat,
      centerLon: PORTLAND_TRAILHEAD.lon,
      radiusM: 350,
      notifyOnEnter: false,
      notifyOnExit: true,
      lastInside: false,
      pendingInside: null,
      pendingSince: null,
      lastFixAt: iso(now - 4 * MINUTE),
      createdAt: iso(now - 14 * DAY),
    },
  ];

  const galaxyGeofences: DemoGeofence[] = [
    {
      id: "22222222-2222-4222-8222-222222222204",
      deviceId: DEMO_DEVICE_GALAXY_ID,
      name: "Downtown Transit Zone",
      centerLat: 45.5249,
      centerLon: -122.6751,
      radiusM: 500,
      notifyOnEnter: true,
      notifyOnExit: true,
      lastInside: true,
      pendingInside: null,
      pendingSince: null,
      lastFixAt: iso(now - 3.5 * MINUTE),
      createdAt: iso(now - 10 * DAY),
    },
  ];

  const devices: DemoDevice[] = [
    {
      id: DEMO_DEVICE_PIXEL_ID,
      name: "Pixel 9 Pro",
      manufacturer: "Google",
      model: "Pixel 9 Pro",
      androidVersion: "16",
      appVersion: "0.3.1",
      status: "active",
      trackingProfile: "balanced",
      batteryLevel: 78,
      isCharging: false,
      networkType: "wifi",
      simState: "READY",
      fallbackSmsNumber: "+15035550118",
      pushEnabled: true,
      lostModeAt: null,
      pairedAt: iso(now - 42 * DAY),
      lastSeenAt: iso(now - 3 * MINUTE),
      lastLocationAt: iso(now - 4 * MINUTE),
      offlineAlertMinutes: 45,
      offlineAlertMode: "adaptive",
      effectiveIntervalMinutes: 60,
      cadenceMode: "automatic",
      insideGeofence: true,
      insideGeofenceName: "Home",
      motionState: "stationary",
      simLoopPhase: 0,
      locations: pixelLocs.rows,
      geofences: pixelGeofences,
      commands: [
        {
          id: "33333333-3333-4333-8333-333333333301",
          deviceId: DEMO_DEVICE_PIXEL_ID,
          type: "SYNC_NOW",
          status: "completed",
          message: null,
          contactNumber: null,
          createdAt: iso(now - 52 * MINUTE),
          deliveredAt: iso(now - 52 * MINUTE + 1_400),
          completedAt: iso(now - 52 * MINUTE + 3_200),
          result: { note: "Heartbeat uploaded (zero GPS wake)", queueFlushed: 0 },
        },
        {
          id: "33333333-3333-4333-8333-333333333302",
          deviceId: DEMO_DEVICE_PIXEL_ID,
          type: "LOCATE_NOW",
          status: "completed",
          message: null,
          contactNumber: null,
          createdAt: iso(now - 3 * HOUR - 38 * MINUTE),
          deliveredAt: iso(now - 3 * HOUR - 38 * MINUTE + 1_200),
          completedAt: iso(now - 3 * HOUR - 38 * MINUTE + 6_100),
          result: { accuracyM: 14, provider: "fused" },
        },
        {
          id: "33333333-3333-4333-8333-333333333303",
          deviceId: DEMO_DEVICE_PIXEL_ID,
          type: "CAPTURE_PHOTO",
          status: "completed",
          message: null,
          contactNumber: null,
          createdAt: iso(now - 2 * DAY),
          deliveredAt: iso(now - 2 * DAY + 1_500),
          completedAt: iso(now - 2 * DAY + 29_000),
          result: { note: "User captured image via system camera" },
        },
      ],
      photos: DEMO_PHOTO_ASSETS.map((asset, idx) => ({
        id: `44444444-4444-4444-8444-44444444440${idx + 1}`,
        deviceId: DEMO_DEVICE_PIXEL_ID,
        capturedAt: iso(now - (idx * 18 + 6) * HOUR),
        width: asset.width,
        height: asset.height,
        byteSize: asset.byteSize,
        url: asset.url,
      })),
    },
    {
      id: DEMO_DEVICE_GALAXY_ID,
      name: "Galaxy S24",
      manufacturer: "Samsung",
      model: "SM-S921U",
      androidVersion: "15",
      appVersion: "0.3.1",
      status: "lost",
      trackingProfile: "high",
      batteryLevel: 24,
      isCharging: false,
      networkType: "lte",
      simState: "READY",
      fallbackSmsNumber: "+15035550142",
      pushEnabled: true,
      lostModeAt: iso(now - 36 * MINUTE),
      pairedAt: iso(now - 30 * DAY),
      lastSeenAt: iso(now - 45_000),
      lastLocationAt: iso(now - 3.5 * MINUTE),
      offlineAlertMinutes: 30,
      offlineAlertMode: "adaptive",
      effectiveIntervalMinutes: 1,
      cadenceMode: "lost",
      insideGeofence: true,
      insideGeofenceName: "Downtown Transit Zone",
      motionState: "moving",
      simLoopPhase: 9,
      locations: galaxyLocs.rows,
      geofences: galaxyGeofences,
      commands: [
        {
          id: "33333333-3333-4333-8333-333333333304",
          deviceId: DEMO_DEVICE_GALAXY_ID,
          type: "LOST_MODE_ON",
          status: "completed",
          message: "Please call to return — reward offered.",
          contactNumber: "+1 (503) 555-0199",
          createdAt: iso(now - 36 * MINUTE),
          deliveredAt: iso(now - 36 * MINUTE + 1_100),
          completedAt: iso(now - 36 * MINUTE + 2_600),
          result: { note: "Read-only lost status active on device" },
        },
        {
          id: "33333333-3333-4333-8333-333333333305",
          deviceId: DEMO_DEVICE_GALAXY_ID,
          type: "LOCK_DEVICE",
          status: "completed",
          message: null,
          contactNumber: null,
          createdAt: iso(now - 35 * MINUTE),
          deliveredAt: iso(now - 35 * MINUTE + 900),
          completedAt: iso(now - 35 * MINUTE + 1_900),
          result: { note: "Screen locked via DevicePolicyManager" },
        },
      ],
      photos: [],
    },
    {
      id: DEMO_DEVICE_ONEPLUS_ID,
      name: "OnePlus 12R (Backup)",
      manufacturer: "OnePlus",
      model: "CPH2611",
      androidVersion: "15",
      appVersion: "0.3.0",
      status: "active",
      trackingProfile: "low",
      batteryLevel: 14,
      isCharging: false,
      networkType: "5g",
      simState: "READY",
      fallbackSmsNumber: null,
      pushEnabled: false,
      lostModeAt: null,
      pairedAt: iso(now - 68 * DAY),
      lastSeenAt: iso(now - 4 * HOUR - 12 * MINUTE),
      lastLocationAt: iso(now - 4 * HOUR - 12 * MINUTE),
      offlineAlertMinutes: 45,
      offlineAlertMode: "adaptive",
      effectiveIntervalMinutes: 60,
      cadenceMode: "automatic",
      insideGeofence: false,
      insideGeofenceName: null,
      motionState: "unknown",
      simLoopPhase: 0,
      locations: onePlusLocs.rows,
      geofences: [],
      commands: [
        {
          id: "33333333-3333-4333-8333-333333333306",
          deviceId: DEMO_DEVICE_ONEPLUS_ID,
          type: "RING",
          status: "pending",
          message: null,
          contactNumber: null,
          createdAt: iso(now - 2 * HOUR),
          deliveredAt: null,
          completedAt: null,
          result: null,
        },
      ],
      photos: [],
    },
  ];

  const activity: DemoActivityEntry[] = [
    {
      key: "act-1",
      category: "command",
      action: "LOCK_DEVICE",
      occurredAt: iso(now - 35 * MINUTE),
      targetType: "device",
      targetId: DEMO_DEVICE_GALAXY_ID,
      deviceName: "Galaxy S24",
      detail: "completed",
    },
    {
      key: "act-2",
      category: "command",
      action: "LOST_MODE_ON",
      occurredAt: iso(now - 36 * MINUTE),
      targetType: "device",
      targetId: DEMO_DEVICE_GALAXY_ID,
      deviceName: "Galaxy S24",
      detail: "completed",
    },
    {
      key: "act-3",
      category: "device",
      action: "device.low_battery",
      occurredAt: iso(now - 4 * HOUR - 10 * MINUTE),
      targetType: "device",
      targetId: DEMO_DEVICE_ONEPLUS_ID,
      deviceName: "OnePlus 12R (Backup)",
      detail: "14%",
    },
    {
      key: "act-4",
      category: "geofence",
      action: "geofence.entered",
      occurredAt: iso(now - 3 * HOUR - 35 * MINUTE),
      targetType: "device",
      targetId: DEMO_DEVICE_PIXEL_ID,
      deviceName: "Pixel 9 Pro",
      geofenceName: "Home",
    },
    {
      key: "act-5",
      category: "geofence",
      action: "geofence.exited",
      occurredAt: iso(now - 4 * HOUR - 22 * MINUTE),
      targetType: "device",
      targetId: DEMO_DEVICE_PIXEL_ID,
      deviceName: "Pixel 9 Pro",
      geofenceName: "Studio Office",
    },
    {
      key: "act-6",
      category: "command",
      action: "SYNC_NOW",
      occurredAt: iso(now - 52 * MINUTE),
      targetType: "device",
      targetId: DEMO_DEVICE_PIXEL_ID,
      deviceName: "Pixel 9 Pro",
      detail: "completed",
    },
    {
      key: "act-7",
      category: "security",
      action: "auth.login.succeeded",
      occurredAt: iso(now - 6 * HOUR),
      targetType: "session",
      targetId: "sess-demo-current",
    },
    {
      key: "act-8",
      category: "geofence",
      action: "geofence.entered",
      occurredAt: iso(now - 12 * HOUR - 40 * MINUTE),
      targetType: "device",
      targetId: DEMO_DEVICE_PIXEL_ID,
      deviceName: "Pixel 9 Pro",
      geofenceName: "Studio Office",
    },
    {
      key: "act-9",
      category: "geofence",
      action: "geofence.exited",
      occurredAt: iso(now - 14 * HOUR),
      targetType: "device",
      targetId: DEMO_DEVICE_PIXEL_ID,
      deviceName: "Pixel 9 Pro",
      geofenceName: "Home",
    },
    {
      key: "act-10",
      category: "device",
      action: "device.paired",
      occurredAt: iso(now - 30 * DAY),
      targetType: "device",
      targetId: DEMO_DEVICE_GALAXY_ID,
      deviceName: "Galaxy S24",
    },
    {
      key: "act-11",
      category: "security",
      action: "auth.mfa.totp_enabled",
      occurredAt: iso(now - 60 * DAY),
      targetType: "user",
      targetId: DEMO_USER_ID,
    },
  ];

  const sessions: DemoSessionRow[] = [
    {
      id: "sess-demo-current",
      current: true,
      device: "Desktop · Firefox 133 on Linux",
      userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
      createdAt: iso(now - 6 * HOUR),
      lastSeenAt: iso(now - 2 * MINUTE),
      expiresAt: iso(now + 14 * DAY),
      mfaVerified: true,
    },
    {
      id: "sess-demo-laptop",
      current: false,
      device: "Laptop · Chrome 131 on macOS",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0",
      createdAt: iso(now - 3 * DAY),
      lastSeenAt: iso(now - 9 * HOUR),
      expiresAt: iso(now + 11 * DAY),
      mfaVerified: true,
    },
  ];

  const mobileSessions: DemoMobileSessionRow[] = [
    {
      id: "mob-demo-1",
      deviceId: DEMO_DEVICE_PIXEL_ID,
      deviceName: "Pixel 9 Pro",
      device: "Beacon Android 0.3.1 (Android 16)",
      userAgent: "BeaconAndroid/0.3.1 (Pixel 9 Pro; Android 16)",
      createdAt: iso(now - 18 * DAY),
      lastUsedAt: iso(now - 12 * MINUTE),
      accessExpiresAt: iso(now + 14 * MINUTE),
      refreshExpiresAt: iso(now + 12 * DAY),
      recoveryEligible: true,
    },
  ];

  const emailLogs: DemoEmailLog[] = [
    {
      id: 101,
      template: "geofence_entered",
      provider: "relay",
      status: "sent",
      latencyMs: 184,
      createdAt: iso(now - 3 * HOUR - 35 * MINUTE),
    },
    {
      id: 102,
      template: "low_battery",
      provider: "relay",
      status: "sent",
      latencyMs: 211,
      createdAt: iso(now - 4 * HOUR - 10 * MINUTE),
    },
    {
      id: 103,
      template: "geofence_exited",
      provider: "resend",
      status: "sent",
      latencyMs: 412,
      createdAt: iso(now - 4 * HOUR - 22 * MINUTE),
    },
    {
      id: 104,
      template: "new_signin",
      provider: "relay",
      status: "sent",
      latencyMs: 159,
      createdAt: iso(now - 6 * HOUR),
    },
  ];

  return {
    authenticated: true,
    mfaPending: false,
    pendingMfaEmail: null,
    user: {
      id: DEMO_USER_ID,
      name: "Maya Chen",
      email: DEMO_CREDENTIALS.email,
      emailVerifiedAt: iso(now - 90 * DAY),
      timezone: "America/Los_Angeles",
      createdAt: iso(now - 90 * DAY),
      totpEnabledAt: iso(now - 60 * DAY),
      emailMfaEnabled: false,
      recoveryCodesGeneratedAt: iso(now - 60 * DAY),
      emailProviderPriority: "default",
      notifyGeofence: true,
      notifyOffline: true,
      notifyLowBattery: true,
      notifySecurity: true,
    },
    devices,
    activity,
    sessions,
    mobileSessions,
    emailLogs,
    recoveryCodes: [
      "DEMO-7K2M-9P4Q",
      "DEMO-3W8N-5R1T",
      "DEMO-6B9V-2X7C",
      "DEMO-4H5J-8L3D",
      "DEMO-9F1G-6S4Z",
      "DEMO-2Y7P-3M8K",
      "DEMO-5N4R-7T2W",
      "DEMO-8C6V-1Q9B",
      "DEMO-3D5L-4J7H",
      "DEMO-1Z8S-9G2F",
    ],
    pendingTotpSecret: null,
    nextLocationId,
    nextEmailLogId: 105,
    nextActivityId: 12,
    pairCounter: 1,
    photoCounter: 5,
    demoModalDismissed: false,
  };
}
