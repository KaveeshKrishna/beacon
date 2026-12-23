import QRCode from "qrcode";

import {
  COMMAND_LABELS,
  LOCATION_RANGE_HOURS,
  type CommandType,
  type EmailProviderPriority,
  type LocationRange,
} from "@/lib/constants";

import { DEMO_PHOTO_ASSETS } from "./assets";
import { PORTLAND_STUDIO } from "./fixtures";
import {
  buildExportPayload,
  getLocationsForRange,
  haversineDistanceM,
  toCommandDto,
  toDeviceSummary,
  toGeofenceDto,
  toPhotoDto,
  getOverviewPayload,
} from "./selectors";
import {
  emitDemoEvent,
  getDemoState,
  notifyState,
  pushDemoActivity,
  resetDemoState,
} from "./state";
import type { DemoCommand, DemoDevice } from "./types";

let installed = false;
let realFetch: typeof window.fetch | null = null;

function randomUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function randomCode(len: number): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < len; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

function ok<T>(data: T, status = 200): Response {
  return new Response(JSON.stringify({ ok: true, data }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fail(
  code: string,
  message: string,
  status = 400,
): Response {
  return new Response(JSON.stringify({ ok: false, error: { code, message } }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function readJson(init?: RequestInit): Promise<Record<string, unknown>> {
  if (!init?.body || typeof init.body !== "string") return {};
  try {
    return JSON.parse(init.body) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function generateRecoveryCodes(): string[] {
  return Array.from({ length: 10 }, () => {
    return `DEMO-${randomCode(4)}-${randomCode(4)}`;
  });
}

function appendSimulatedFix(
  device: DemoDevice,
  accuracyM: number,
  provider: string,
): void {
  const state = getDemoState();
  const prev = device.locations[device.locations.length - 1];
  const baseLat = prev?.latitude ?? PORTLAND_STUDIO.lat;
  const baseLon = prev?.longitude ?? PORTLAND_STUDIO.lon;
  const nowIso = new Date().toISOString();
  const jitterLat = (Math.random() - 0.5) * 0.00022;
  const jitterLon = (Math.random() - 0.5) * 0.00028;

  device.locations.push({
    id: state.nextLocationId++,
    recordedAt: nowIso,
    receivedAt: nowIso,
    latitude: Number((baseLat + jitterLat).toFixed(6)),
    longitude: Number((baseLon + jitterLon).toFixed(6)),
    accuracyM,
    altitudeM: prev?.altitudeM ?? 20,
    speedMps: device.motionState === "moving" ? 1.8 : 0,
    headingDeg: prev?.headingDeg ?? null,
    batteryLevel: device.batteryLevel,
    isCharging: device.isCharging,
    provider,
    networkType: device.networkType ?? "wifi",
    isMocked: false,
    sequence: (prev?.sequence ?? 0) + 1,
  });
  if (device.locations.length > 500) {
    device.locations.shift();
  }
  device.lastSeenAt = nowIso;
  device.lastLocationAt = nowIso;
}

function scheduleCommandSimulation(deviceId: string, command: DemoCommand): void {
  window.setTimeout(() => {
    const state = getDemoState();
    const device = state.devices.find((d) => d.id === deviceId);
    if (!device) return;
    const liveCmd = device.commands.find((c) => c.id === command.id);
    if (!liveCmd || liveCmd.status !== "pending") return;

    liveCmd.status = "delivered";
    liveCmd.deliveredAt = new Date().toISOString();
    emitDemoEvent({ kind: "command", deviceId });
  }, 1_100);

  window.setTimeout(() => {
    const state = getDemoState();
    const device = state.devices.find((d) => d.id === deviceId);
    if (!device) return;
    const liveCmd = device.commands.find((c) => c.id === command.id);
    if (!liveCmd || liveCmd.status === "completed") return;

    const nowIso = new Date().toISOString();

    if (liveCmd.type === "LOCATE_NOW") {
      appendSimulatedFix(device, Math.round(6 + Math.random() * 7), "gps");
      liveCmd.result = {
        note: "Fresh GPS fix uploaded (simulated)",
        accuracyM: device.locations[device.locations.length - 1]?.accuracyM ?? 8,
      };
      emitDemoEvent({ kind: "device", deviceId });
    } else if (liveCmd.type === "SYNC_NOW") {
      // Honor real Beacon invariant: SYNC_NOW updates lastSeenAt with zero GPS wake.
      device.lastSeenAt = nowIso;
      liveCmd.result = {
        note: "Heartbeat uploaded (zero GPS wake, simulated)",
        queueFlushed: 0,
      };
      emitDemoEvent({ kind: "device", deviceId });
    } else if (liveCmd.type === "CAPTURE_PHOTO") {
      const asset =
        DEMO_PHOTO_ASSETS[state.photoCounter % DEMO_PHOTO_ASSETS.length];
      state.photoCounter += 1;
      device.photos.unshift({
        id: randomUuid(),
        deviceId: device.id,
        capturedAt: nowIso,
        width: asset.width,
        height: asset.height,
        byteSize: asset.byteSize,
        url: asset.url,
      });
      liveCmd.result = { note: "Simulated user camera upload completed" };
      device.lastSeenAt = nowIso;
      emitDemoEvent({ kind: "photo", deviceId });
    } else if (liveCmd.type === "LOST_MODE_ON") {
      device.status = "lost";
      device.lostModeAt = nowIso;
      device.cadenceMode = "lost";
      device.effectiveIntervalMinutes = 1;
      device.lastSeenAt = nowIso;
      liveCmd.result = { note: "Read-only lost status active (simulated)" };
      emitDemoEvent({ kind: "device", deviceId });
    } else if (liveCmd.type === "LOST_MODE_OFF") {
      device.status = "active";
      device.lostModeAt = null;
      device.cadenceMode = "automatic";
      device.effectiveIntervalMinutes = device.insideGeofence ? 60 : 5;
      device.lastSeenAt = nowIso;
      liveCmd.result = { note: "Returned to configured tracking profile (simulated)" };
      emitDemoEvent({ kind: "device", deviceId });
    } else if (liveCmd.type === "RING") {
      device.lastSeenAt = nowIso;
      liveCmd.result = { note: "Alarm sounded on device for 10s (simulated)" };
    } else if (liveCmd.type === "LOCK_DEVICE") {
      device.lastSeenAt = nowIso;
      liveCmd.result = { note: "Screen locked via DevicePolicyManager (simulated)" };
    } else if (liveCmd.type === "MESSAGE") {
      device.lastSeenAt = nowIso;
      liveCmd.result = { note: "Notification displayed on handset (simulated)" };
    }

    liveCmd.status = "completed";
    liveCmd.completedAt = nowIso;
    const act = state.activity.find((a) => a.key === `cmd-act-${liveCmd.id}`);
    if (act) act.detail = "completed";
    emitDemoEvent({ kind: "command", deviceId });
    emitDemoEvent({ kind: "activity", deviceId });
    notifyState();
  }, 2_800);
}

/**
 * Adds a fabricated 4th device so visitors on /app/pair can watch Beacon's
 * real PairingPanel detect the SSE event and auto-redirect to the new device.
 */
export function simulatePairDevice(): DemoDevice {
  const state = getDemoState();
  const idx = state.pairCounter++;
  const nowIso = new Date().toISOString();
  const id = randomUuid();
  const lat = Number((PORTLAND_STUDIO.lat + (idx % 5) * 0.0008).toFixed(6));
  const lon = Number((PORTLAND_STUDIO.lon - (idx % 5) * 0.0006).toFixed(6));

  const device: DemoDevice = {
    id,
    name: idx === 1 ? "Nothing Phone (2a)" : `Demo Android #${idx + 3}`,
    manufacturer: idx === 1 ? "Nothing" : "Google",
    model: idx === 1 ? "A142" : "Pixel 8a",
    androidVersion: "15",
    appVersion: "0.3.1",
    status: "active",
    trackingProfile: "balanced",
    batteryLevel: 92,
    isCharging: true,
    networkType: "wifi",
    simState: "READY",
    fallbackSmsNumber: null,
    pushEnabled: true,
    lostModeAt: null,
    pairedAt: nowIso,
    lastSeenAt: nowIso,
    lastLocationAt: nowIso,
    offlineAlertMinutes: 45,
    offlineAlertMode: "adaptive",
    effectiveIntervalMinutes: 15,
    cadenceMode: "automatic",
    insideGeofence: false,
    insideGeofenceName: null,
    motionState: "stationary",
    simLoopPhase: 0,
    locations: [
      {
        id: state.nextLocationId++,
        recordedAt: nowIso,
        receivedAt: nowIso,
        latitude: lat,
        longitude: lon,
        accuracyM: 12,
        altitudeM: 18,
        speedMps: 0,
        headingDeg: null,
        batteryLevel: 92,
        isCharging: true,
        provider: "fused",
        networkType: "wifi",
        isMocked: false,
        sequence: 1,
      },
    ],
    geofences: [],
    commands: [],
    photos: [],
  };

  state.devices.unshift(device);
  pushDemoActivity({
    category: "device",
    action: "device.paired",
    targetType: "device",
    targetId: device.id,
    deviceName: device.name,
  });
  notifyState();
  emitDemoEvent({ kind: "device", deviceId: device.id });
  return device;
}

async function handleApiRequest(url: URL, init?: RequestInit): Promise<Response> {
  const path = url.pathname;
  const method = (init?.method ?? "GET").toUpperCase();
  const state = getDemoState();

  // --- Auth & session routes ---
  if (path === "/api/auth/session" && method === "GET") {
    if (!state.authenticated) {
      return fail("unauthorized", "Session ended", 401);
    }
    return ok({
      sessionId: state.sessions.find((s) => s.current)?.id ?? "sess-demo-current",
      expiresAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
    });
  }

  if (path === "/api/auth/login" && method === "POST") {
    const body = await readJson(init);
    const password = String(body.password ?? "");
    const email = String(body.email ?? state.user.email).trim() || state.user.email;
    if (password.toLowerCase() === "mfa") {
      state.mfaPending = true;
      state.pendingMfaEmail = email;
      return ok({
        mfaRequired: true,
        methods: ["totp", "email", "recovery"],
        email,
      });
    }
    state.authenticated = true;
    state.mfaPending = false;
    state.pendingMfaEmail = null;
    pushDemoActivity({
      category: "security",
      action: "auth.login.succeeded",
      targetType: "session",
      targetId: "sess-demo-current",
    });
    notifyState();
    return ok({ mfaRequired: false, redirect: "/app" });
  }

  if (path === "/api/auth/logout" && method === "POST") {
    state.authenticated = false;
    state.mfaPending = false;
    notifyState();
    return ok({ loggedOut: true });
  }

  if (path === "/api/auth/signup" && method === "POST") {
    return ok({
      message:
        "Demo mode: no real verification email is sent. Sign in directly with the demo button to explore the console.",
    });
  }

  if (path === "/api/auth/forgot-password" && method === "POST") {
    return ok({
      message:
        "Demo mode: password reset emails are simulated locally. Return to Sign in to continue.",
    });
  }

  if (path === "/api/auth/reset-password" && method === "POST") {
    return ok({ message: "Demo password updated in memory." });
  }

  if (path === "/api/auth/verify-email" && method === "POST") {
    return ok({ message: "Demo email verified." });
  }

  if (path === "/api/auth/resend-verification" && method === "POST") {
    return ok({ message: "Simulated verification email logged." });
  }

  if (
    (path === "/api/auth/mfa/totp" ||
      path === "/api/auth/mfa/email/verify" ||
      path === "/api/auth/mfa/recovery") &&
    method === "POST"
  ) {
    state.authenticated = true;
    state.mfaPending = false;
    notifyState();
    return ok({ redirect: "/app" });
  }

  if (path === "/api/auth/mfa/email/send" && method === "POST") {
    return ok({
      email: state.pendingMfaEmail ?? state.user.email,
      expiresInMinutes: 10,
    });
  }

  if (path === "/api/auth/password" && method === "POST") {
    pushDemoActivity({
      category: "security",
      action: "auth.password.changed",
      targetType: "user",
      targetId: state.user.id,
    });
    return ok({ message: "Password updated for this demo session." });
  }

  if (path === "/api/auth/mfa/totp/setup" && method === "POST") {
    const secret = "JBSWY3DPEHPK3PXP";
    state.pendingTotpSecret = secret;
    const uri = `otpauth://totp/Beacon%20Demo:${encodeURIComponent(state.user.email)}?secret=${secret}&issuer=Beacon%20Demo`;
    const qrDataUrl = await QRCode.toDataURL(uri, {
      margin: 1,
      width: 220,
      color: { dark: "#111214", light: "#FFFFFF" },
    });
    return ok({ secret, uri, qrDataUrl });
  }

  if (path === "/api/auth/mfa/totp/enable" && method === "POST") {
    const nowIso = new Date().toISOString();
    state.user.totpEnabledAt = nowIso;
    state.user.recoveryCodesGeneratedAt = nowIso;
    state.recoveryCodes = generateRecoveryCodes();
    state.pendingTotpSecret = null;
    pushDemoActivity({
      category: "security",
      action: "auth.mfa.totp_enabled",
      targetType: "user",
      targetId: state.user.id,
    });
    notifyState();
    return ok({ recoveryCodes: state.recoveryCodes });
  }

  if (path === "/api/auth/mfa/totp/disable" && method === "POST") {
    state.user.totpEnabledAt = null;
    pushDemoActivity({
      category: "security",
      action: "auth.mfa.totp_disabled",
      targetType: "user",
      targetId: state.user.id,
    });
    notifyState();
    return ok({ disabled: true });
  }

  if (path === "/api/auth/mfa/email/toggle" && method === "POST") {
    const body = await readJson(init);
    state.user.emailMfaEnabled = Boolean(body.enabled);
    pushDemoActivity({
      category: "security",
      action: state.user.emailMfaEnabled
        ? "auth.mfa.email_enabled"
        : "auth.mfa.email_disabled",
      targetType: "user",
      targetId: state.user.id,
    });
    notifyState();
    return ok({ emailMfaEnabled: state.user.emailMfaEnabled });
  }

  if (path === "/api/auth/mfa/recovery/regenerate" && method === "POST") {
    state.user.recoveryCodesGeneratedAt = new Date().toISOString();
    state.recoveryCodes = generateRecoveryCodes();
    pushDemoActivity({
      category: "security",
      action: "auth.mfa.recovery_regenerated",
      targetType: "user",
      targetId: state.user.id,
    });
    notifyState();
    return ok({ recoveryCodes: state.recoveryCodes });
  }

  if (path === "/api/auth/sessions" && method === "GET") {
    return ok({ sessions: state.sessions });
  }

  const sessMatch = path.match(/^\/api\/auth\/sessions\/([^/]+)$/);
  if (sessMatch && method === "DELETE") {
    const id = decodeURIComponent(sessMatch[1]);
    const target = state.sessions.find((s) => s.id === id);
    if (!target) return fail("not_found", "Session not found", 404);
    state.sessions = state.sessions.filter((s) => s.id !== id);
    pushDemoActivity({
      category: "security",
      action: "auth.session.revoked",
      targetType: "session",
      targetId: id,
    });
    if (target.current) {
      state.authenticated = false;
      notifyState();
      return ok({ revoked: true, current: true });
    }
    notifyState();
    return ok({ revoked: true, current: false });
  }

  if (path === "/api/mobile/sessions" && method === "GET") {
    return ok({ sessions: state.mobileSessions });
  }

  const mobMatch = path.match(/^\/api\/mobile\/sessions\/([^/]+)$/);
  if (mobMatch && method === "DELETE") {
    const id = decodeURIComponent(mobMatch[1]);
    state.mobileSessions = state.mobileSessions.filter((s) => s.id !== id);
    pushDemoActivity({
      category: "security",
      action: "mobile.session.revoked",
      targetType: "mobile_session",
      targetId: id,
    });
    notifyState();
    return ok({ revoked: true });
  }

  if (path === "/api/mobile/link/approve" && method === "POST") {
    const body = await readJson(init);
    const device = state.devices.find((d) => d.id === body.deviceId);
    const deviceName = device?.name ?? "Demo Android";
    const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
    return ok({
      redirectUrl: `beacon://linked?code=DEMO_${randomCode(8)}&state=${String(body.state ?? "")}`,
      expiresAt,
      deviceName,
    });
  }

  if (path === "/api/device/reconnect/approve" && method === "POST") {
    const body = await readJson(init);
    const device = state.devices.find((d) => d.id === body.deviceId);
    const deviceName = device?.name ?? "Demo Android";
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    return ok({
      redirectUrl: `beacon://reconnected?code=DEMO_${randomCode(8)}&state=${String(body.state ?? "")}`,
      expiresAt,
      deviceName,
    });
  }

  // --- Console data routes ---
  if (path === "/api/overview" && method === "GET") {
    return ok(getOverviewPayload());
  }

  if (path === "/api/activity" && method === "GET") {
    return ok({ entries: state.activity.slice(0, 140) });
  }

  if (path === "/api/devices" && method === "GET") {
    return ok({ devices: state.devices.map(toDeviceSummary) });
  }

  if (path === "/api/devices/pairing-code" && method === "POST") {
    const code = randomCode(8);
    const serverUrl =
      typeof window !== "undefined"
        ? window.location.origin
        : (process.env.NEXT_PUBLIC_DEMO_URL || "https://demo.beacon.example.com");
    const deepLink = `beacon://pair?server=${encodeURIComponent(serverUrl)}&code=${code}`;
    const qrDataUrl = await QRCode.toDataURL(deepLink, {
      margin: 1,
      width: 240,
      color: { dark: "#111214", light: "#FFFFFF" },
    });
    return ok({
      code,
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      serverUrl,
      deepLink,
      qrDataUrl,
    });
  }

  // --- Per-device routes ---
  const devLocationsMatch = path.match(/^\/api\/devices\/([^/]+)\/locations$/);
  if (devLocationsMatch && method === "GET") {
    const device = state.devices.find((d) => d.id === devLocationsMatch[1]);
    if (!device) return fail("not_found", "Device not found", 404);

    const sinceParam = url.searchParams.get("since");
    const rangeParam = url.searchParams.get("range") as LocationRange | null;
    const range: LocationRange =
      rangeParam && rangeParam in LOCATION_RANGE_HOURS ? rangeParam : "24h";

    const points = sinceParam
      ? device.locations.filter(
          (pt) =>
            new Date(pt.recordedAt).getTime() > new Date(sinceParam).getTime(),
        )
      : getLocationsForRange(device, range);

    return ok({
      points: points.map((pt) => ({ ...pt })),
      summary: toDeviceSummary(device),
    });
  }

  const devCommandsMatch = path.match(/^\/api\/devices\/([^/]+)\/commands$/);
  if (devCommandsMatch) {
    const device = state.devices.find((d) => d.id === devCommandsMatch[1]);
    if (!device) return fail("not_found", "Device not found", 404);

    if (method === "GET") {
      return ok({ commands: device.commands.slice(0, 20).map(toCommandDto) });
    }
    if (method === "POST") {
      const body = await readJson(init);
      const type = String(body.type ?? "") as CommandType;
      if (!(type in COMMAND_LABELS)) {
        return fail("invalid_command", "Unsupported command type.", 400);
      }

      const cmd: DemoCommand = {
        id: randomUuid(),
        deviceId: device.id,
        type,
        status: "pending",
        message: typeof body.message === "string" && body.message.trim()
          ? body.message.trim().slice(0, 280)
          : null,
        contactNumber:
          typeof body.contactNumber === "string" && body.contactNumber.trim()
            ? body.contactNumber.trim().slice(0, 40)
            : null,
        createdAt: new Date().toISOString(),
        deliveredAt: null,
        completedAt: null,
        result: null,
      };
      device.commands.unshift(cmd);

      if (type === "LOST_MODE_ON") {
        device.status = "lost";
        device.lostModeAt = new Date().toISOString();
      } else if (type === "LOST_MODE_OFF") {
        device.status = "active";
        device.lostModeAt = null;
      }

      state.activity.unshift({
        key: `cmd-act-${cmd.id}`,
        category: "command",
        action: type,
        occurredAt: cmd.createdAt,
        targetType: "device",
        targetId: device.id,
        deviceName: device.name,
        detail: "pending",
      });

      emitDemoEvent({ kind: "command", deviceId: device.id });
      emitDemoEvent({ kind: "activity", deviceId: device.id });
      notifyState();
      scheduleCommandSimulation(device.id, cmd);

      return ok({ command: toCommandDto(cmd), label: COMMAND_LABELS[type] }, 201);
    }
  }

  const devGeofencesMatch = path.match(/^\/api\/devices\/([^/]+)\/geofences$/);
  if (devGeofencesMatch) {
    const device = state.devices.find((d) => d.id === devGeofencesMatch[1]);
    if (!device) return fail("not_found", "Device not found", 404);

    if (method === "GET") {
      return ok({ geofences: device.geofences.map(toGeofenceDto) });
    }
    if (method === "POST") {
      const body = await readJson(init);
      const name = String(body.name ?? "").trim();
      const centerLat = Number(body.centerLat);
      const centerLon = Number(body.centerLon);
      const radiusM = Math.round(Number(body.radiusM));
      if (!name || !Number.isFinite(centerLat) || !Number.isFinite(centerLon)) {
        return fail("validation_error", "Provide a name and valid coordinates.", 400);
      }
      if (!Number.isFinite(radiusM) || radiusM < 50 || radiusM > 50_000) {
        return fail("validation_error", "Radius must be between 50 m and 50 km.", 400);
      }
      const latest = device.locations[device.locations.length - 1] ?? null;
      const insideNow = latest
        ? haversineDistanceM(latest.latitude, latest.longitude, centerLat, centerLon) <= radiusM
        : null;

      const fence = {
        id: randomUuid(),
        deviceId: device.id,
        name: name.slice(0, 80),
        centerLat,
        centerLon,
        radiusM,
        notifyOnEnter: body.notifyOnEnter !== false,
        notifyOnExit: body.notifyOnExit !== false,
        lastInside: insideNow,
        pendingInside: null,
        pendingSince: null,
        lastFixAt: latest?.recordedAt ?? null,
        createdAt: new Date().toISOString(),
      };
      device.geofences.unshift(fence);
      pushDemoActivity({
        category: "geofence",
        action: "geofence.created",
        targetType: "device",
        targetId: device.id,
        deviceName: device.name,
        geofenceName: fence.name,
      });
      emitDemoEvent({ kind: "geofence", deviceId: device.id });
      notifyState();
      return ok({ geofence: toGeofenceDto(fence) }, 201);
    }
    if (method === "DELETE") {
      const geofenceId = url.searchParams.get("geofenceId");
      const target = device.geofences.find((g) => g.id === geofenceId);
      if (!target) return fail("not_found", "Geofence not found", 404);
      device.geofences = device.geofences.filter((g) => g.id !== geofenceId);
      if (device.insideGeofenceName === target.name) {
        device.insideGeofence = false;
        device.insideGeofenceName = null;
      }
      pushDemoActivity({
        category: "geofence",
        action: "geofence.deleted",
        targetType: "device",
        targetId: device.id,
        deviceName: device.name,
        geofenceName: target.name,
      });
      emitDemoEvent({ kind: "geofence", deviceId: device.id });
      notifyState();
      return ok({ deleted: true });
    }
  }

  const fenceMatch = path.match(/^\/api\/geofences\/([^/]+)$/);
  if (fenceMatch && method === "PATCH") {
    const fenceId = fenceMatch[1];
    const body = await readJson(init);
    for (const device of state.devices) {
      const fence = device.geofences.find((g) => g.id === fenceId);
      if (!fence) continue;
      if (typeof body.notifyOnEnter === "boolean") {
        fence.notifyOnEnter = body.notifyOnEnter;
      }
      if (typeof body.notifyOnExit === "boolean") {
        fence.notifyOnExit = body.notifyOnExit;
      }
      if (typeof body.name === "string" && body.name.trim()) {
        fence.name = body.name.trim().slice(0, 80);
      }
      emitDemoEvent({ kind: "geofence", deviceId: device.id });
      notifyState();
      return ok({ geofence: toGeofenceDto(fence) });
    }
    return fail("not_found", "Geofence not found", 404);
  }

  const devPhotosMatch = path.match(/^\/api\/devices\/([^/]+)\/photos$/);
  if (devPhotosMatch && method === "GET") {
    const device = state.devices.find((d) => d.id === devPhotosMatch[1]);
    if (!device) return fail("not_found", "Device not found", 404);
    return ok({ photos: device.photos.map(toPhotoDto) });
  }

  const devPhotoItemMatch = path.match(
    /^\/api\/devices\/([^/]+)\/photos\/([^/]+)$/,
  );
  if (devPhotoItemMatch && method === "DELETE") {
    const device = state.devices.find((d) => d.id === devPhotoItemMatch[1]);
    if (!device) return fail("not_found", "Device not found", 404);
    device.photos = device.photos.filter((p) => p.id !== devPhotoItemMatch[2]);
    emitDemoEvent({ kind: "photo", deviceId: device.id });
    notifyState();
    return ok({ deleted: true });
  }

  const appAccessMatch = path.match(/^\/api\/devices\/([^/]+)\/app-access$/);
  if (appAccessMatch && method === "DELETE") {
    const device = state.devices.find((d) => d.id === appAccessMatch[1]);
    if (!device) return fail("not_found", "Device not found", 404);
    const before = state.mobileSessions.length;
    state.mobileSessions = state.mobileSessions.filter(
      (s) => s.deviceId !== device.id,
    );
    const revoked = before - state.mobileSessions.length;
    pushDemoActivity({
      category: "security",
      action: "device.app_access_revoked",
      targetType: "device",
      targetId: device.id,
      deviceName: device.name,
    });
    notifyState();
    return ok({ revoked });
  }

  const devItemMatch = path.match(/^\/api\/devices\/([^/]+)$/);
  if (devItemMatch) {
    const device = state.devices.find((d) => d.id === devItemMatch[1]);
    if (!device) return fail("not_found", "Device not found", 404);

    if (method === "GET") {
      return ok({ summary: toDeviceSummary(device) });
    }
    if (method === "PATCH") {
      const body = await readJson(init);
      if (typeof body.name === "string" && body.name.trim()) {
        device.name = body.name.trim().slice(0, 80);
      }
      if (
        body.trackingProfile === "low" ||
        body.trackingProfile === "balanced" ||
        body.trackingProfile === "high"
      ) {
        device.trackingProfile = body.trackingProfile;
      }
      if (typeof body.offlineAlertMinutes === "number" && Number.isFinite(body.offlineAlertMinutes)) {
        device.offlineAlertMinutes = Math.min(
          10_080,
          Math.max(10, Math.round(body.offlineAlertMinutes)),
        );
      }
      if (body.offlineAlertMode === "adaptive" || body.offlineAlertMode === "fixed") {
        device.offlineAlertMode = body.offlineAlertMode;
      }
      if (typeof body.fallbackSmsNumber === "string") {
        device.fallbackSmsNumber = body.fallbackSmsNumber.trim() || null;
      }
      pushDemoActivity({
        category: "device",
        action: "device.updated",
        targetType: "device",
        targetId: device.id,
        deviceName: device.name,
      });
      emitDemoEvent({ kind: "device", deviceId: device.id });
      notifyState();
      return ok({ summary: toDeviceSummary(device) });
    }
    if (method === "DELETE") {
      state.devices = state.devices.filter((d) => d.id !== device.id);
      state.mobileSessions = state.mobileSessions.filter(
        (s) => s.deviceId !== device.id,
      );
      pushDemoActivity({
        category: "device",
        action: url.searchParams.get("purge") === "true"
          ? "device.purged"
          : "device.unpaired",
        targetType: "device",
        targetId: device.id,
        deviceName: device.name,
      });
      emitDemoEvent({ kind: "device" });
      notifyState();
      return ok({ deleted: true });
    }
  }

  // --- Account & settings routes ---
  if (path === "/api/settings/profile" && method === "PATCH") {
    const body = await readJson(init);
    if (typeof body.name === "string" && body.name.trim()) {
      state.user.name = body.name.trim().slice(0, 80);
    }
    if (typeof body.timezone === "string" && body.timezone.trim()) {
      state.user.timezone = body.timezone.trim();
    }
    notifyState();
    return ok({
      name: state.user.name,
      timezone: state.user.timezone,
    });
  }

  if (path === "/api/settings/notifications" && method === "PATCH") {
    const body = await readJson(init);
    if (typeof body.notifyGeofence === "boolean") {
      state.user.notifyGeofence = body.notifyGeofence;
    }
    if (typeof body.notifyOffline === "boolean") {
      state.user.notifyOffline = body.notifyOffline;
    }
    if (typeof body.notifyLowBattery === "boolean") {
      state.user.notifyLowBattery = body.notifyLowBattery;
    }
    if (typeof body.notifySecurity === "boolean") {
      state.user.notifySecurity = body.notifySecurity;
    }
    notifyState();
    return ok({ saved: true });
  }

  if (path === "/api/settings/email") {
    if (method === "GET") {
      return ok({
        providers: [
          {
            name: "relay",
            configured: true,
            from: "alerts@beacon.invalid",
          },
          {
            name: "resend",
            configured: true,
            from: "noreply@beacon.invalid",
          },
        ],
        defaultPriority: "relay_first",
        priority: state.user.emailProviderPriority,
        recent: state.emailLogs.slice(0, 20),
      });
    }
    if (method === "PATCH") {
      const body = await readJson(init);
      const priority = String(body.priority ?? "default") as EmailProviderPriority;
      const allowed: EmailProviderPriority[] = [
        "default",
        "relay_first",
        "resend_first",
        "relay_only",
        "resend_only",
      ];
      if (allowed.includes(priority)) {
        state.user.emailProviderPriority = priority;
      }
      notifyState();
      return ok({ priority: state.user.emailProviderPriority });
    }
  }

  if (path === "/api/settings/email/test" && method === "POST") {
    const provider: "relay" | "resend" =
      state.user.emailProviderPriority === "resend_first" ||
      state.user.emailProviderPriority === "resend_only"
        ? "resend"
        : "relay";
    state.emailLogs.unshift({
      id: state.nextEmailLogId++,
      template: "test_email",
      provider,
      status: "sent",
      latencyMs: provider === "relay" ? 162 : 318,
      createdAt: new Date().toISOString(),
    });
    notifyState();
    return ok({ sent: true, provider });
  }

  if (path === "/api/account/export" && method === "GET") {
    return new Response(JSON.stringify(buildExportPayload(), null, 2), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (path === "/api/account" && method === "DELETE") {
    resetDemoState();
    getDemoState().authenticated = false;
    notifyState();
    return ok({ deleted: true, redirect: "/login" });
  }

  if (path === "/api/health/live" || path === "/api/health") {
    return ok({ status: "ok", mode: "demo" });
  }

  return fail(
    "demo_unsupported",
    "This endpoint is simulated or disabled in the browser-only demo.",
    404,
  );
}

export function installDemoFetch(): void {
  if (typeof window === "undefined" || installed) return;
  installed = true;
  realFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const rawUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const parsed = new URL(rawUrl, window.location.origin);

      // Only intercept same-origin /api/* requests. OpenFreeMap tiles,
      // MapLibre worker JS, static chunks, and local demo assets pass through.
      if (
        parsed.origin === window.location.origin &&
        parsed.pathname.startsWith("/api/")
      ) {
        return await handleApiRequest(parsed, init);
      }
    } catch {
      // Fall through to real fetch if URL parsing somehow fails.
    }
    return realFetch!(input, init);
  };
}
