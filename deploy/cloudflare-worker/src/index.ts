import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

import {
  evaluateWorkerGeofence,
  haversineMeters,
  toEpochMs,
  type WorkerGeofenceState,
} from "./geofence";

export type SqlClient = NeonQueryFunction<false, false>;

export interface Env {
  DATABASE_URL: string;
  AUTH_SECRET: string;
}

export type WorkerDeps = {
  createSql?: (databaseUrl: string) => SqlClient;
  originFetch?: typeof fetch;
};

type WorkerDeviceConfig = {
  offlineAlertMinutes?: number;
  offlineAlertMode?: "adaptive" | "fixed";
  effectiveIntervalMinutes?: number | null;
  cadenceMode?: "automatic" | "fixed" | "lost" | null;
  insideGeofence?: boolean | null;
  insideGeofenceName?: string | null;
  motionState?: "moving" | "stationary" | "unknown" | null;
  cadenceReportedAt?: string | null;
};

type AuthenticatedDevice = {
  id: string;
  tracking_profile: string;
  status: string;
  config: WorkerDeviceConfig | null;
  battery_level: number | null;
  is_charging: boolean | null;
  network_type: string | null;
  sim_state: string | null;
  app_version: string;
  android_version: string;
  last_location_at: unknown;
  last_seen_at: unknown;
};

type ValidLocationRow = {
  id: string;
  recorded_at: string;
  recorded_ms: number;
  latitude: number;
  longitude: number;
  accuracy_m: number;
  altitude_m: number | null;
  speed_mps: number | null;
  heading_deg: number | null;
  battery_level: number | null;
  is_charging: boolean | null;
  provider: string;
  network_type: string | null;
  is_mocked: boolean;
  sequence: number;
};

const ORIGIN_TIMEOUT_MS = 6_500;
const MAX_BODY_LOCATIONS = 256 * 1024;
const MAX_BODY_DEFAULT = 64 * 1024;
const MAX_FUTURE_SKEW_MS = 10 * 60_000;
const MAX_AGE_MS = 30 * 86_400_000;
const GEOFENCE_CLAIM_ATTEMPTS = 3;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_OFFSET_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const ORIGIN_OUTAGE_STATUSES = new Set([
  502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530,
]);

const ROUTE_METHODS: Record<string, string[]> = {
  "/api/device/locations": ["POST"],
  "/api/device/heartbeat": ["POST"],
  "/api/device/commands": ["GET"],
  "/api/device/commands/ack": ["POST"],
};

function responseHeaders(
  failover: boolean,
  extra?: HeadersInit,
): Headers {
  const headers = new Headers(extra);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store, max-age=0");
  headers.set("Pragma", "no-cache");
  headers.set("X-Content-Type-Options", "nosniff");
  if (failover) {
    headers.set("X-Beacon-Failover", "neon-edge");
  }
  return headers;
}

function okJson(
  data: unknown,
  status = 200,
  failover = true,
  extraHeaders?: HeadersInit,
): Response {
  return new Response(JSON.stringify({ ok: true, data }), {
    status,
    headers: responseHeaders(failover, extraHeaders),
  });
}

function failJson(
  status: number,
  code: string,
  message: string,
  failover = true,
  extraHeaders?: HeadersInit,
): Response {
  return new Response(
    JSON.stringify({ ok: false, error: { code, message } }),
    {
      status,
      headers: responseHeaders(failover, extraHeaders),
    },
  );
}

function stripControl(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  return cleaned ? cleaned.slice(0, maxLen) : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function finiteInRange(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
    ? value
    : null;
}

function intInRange(value: unknown, min: number, max: number): number | null {
  const num = finiteInRange(value, min, max);
  return num !== null && Number.isInteger(num) ? num : null;
}

function mergeWorkerCadenceConfig(
  existing: WorkerDeviceConfig | null | undefined,
  rawCadence: unknown,
  nowMs: number,
): WorkerDeviceConfig | null {
  if (!isPlainObject(rawCadence)) return null;

  const base: WorkerDeviceConfig = {
    offlineAlertMinutes:
      typeof existing?.offlineAlertMinutes === "number" &&
      Number.isFinite(existing.offlineAlertMinutes)
        ? existing.offlineAlertMinutes
        : 45,
    ...(existing?.offlineAlertMode ? { offlineAlertMode: existing.offlineAlertMode } : {}),
  };

  const interval =
    rawCadence.effectiveIntervalMinutes === null
      ? null
      : intInRange(rawCadence.effectiveIntervalMinutes, 1, 1440) ??
        existing?.effectiveIntervalMinutes ??
        null;
  const cadenceMode =
    rawCadence.cadenceMode === "automatic" ||
    rawCadence.cadenceMode === "fixed" ||
    rawCadence.cadenceMode === "lost"
      ? rawCadence.cadenceMode
      : rawCadence.cadenceMode === null
        ? null
        : existing?.cadenceMode ?? null;
  const insideGeofence =
    typeof rawCadence.insideGeofence === "boolean"
      ? rawCadence.insideGeofence
      : rawCadence.insideGeofence === null
        ? null
        : existing?.insideGeofence ?? null;
  const motionState =
    rawCadence.motionState === "moving" ||
    rawCadence.motionState === "stationary" ||
    rawCadence.motionState === "unknown"
      ? rawCadence.motionState
      : rawCadence.motionState === null
        ? null
        : existing?.motionState ?? null;
  const insideGeofenceName =
    insideGeofence === false
      ? null
      : rawCadence.insideGeofenceName === null
        ? null
        : stripControl(rawCadence.insideGeofenceName, 60) ??
          existing?.insideGeofenceName ??
          null;

  return {
    ...base,
    effectiveIntervalMinutes: interval,
    cadenceMode,
    insideGeofence,
    insideGeofenceName,
    motionState,
    cadenceReportedAt: new Date(nowMs).toISOString(),
  };
}

function effectiveWorkerOfflineMinutes(
  config: WorkerDeviceConfig | null | undefined,
): number {
  const configured =
    typeof config?.offlineAlertMinutes === "number" &&
    Number.isFinite(config.offlineAlertMinutes)
      ? Math.max(10, Math.round(config.offlineAlertMinutes))
      : 45;
  if (config?.offlineAlertMode === "fixed") return configured;
  const interval = config?.effectiveIntervalMinutes;
  if (typeof interval !== "number" || !Number.isFinite(interval) || interval < 1) {
    return configured;
  }
  return Math.min(10_080, Math.max(configured, Math.round(interval * 1.5) + 15));
}

async function readBoundedBody(
  request: Request,
  maxBytes: number,
): Promise<ArrayBuffer> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new RequestLimitError(413, "payload_too_large", "Request body is too large.");
  }

  const reader = request.body?.getReader();
  if (!reader) return new ArrayBuffer(0);

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new RequestLimitError(
          413,
          "payload_too_large",
          "Request body is too large.",
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

class RequestLimitError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function parseJsonBody(
  request: Request,
  bodyBuffer: ArrayBuffer,
): Record<string, unknown> {
  const ct = (request.headers.get("content-type") ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();
  if (ct !== "application/json") {
    throw new RequestLimitError(
      415,
      "unsupported_media_type",
      "Content-Type must be application/json.",
    );
  }

  const text = new TextDecoder().decode(bodyBuffer);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new RequestLimitError(400, "invalid_json", "Request body must be valid JSON.");
  }
  if (!isPlainObject(parsed)) {
    throw new RequestLimitError(
      422,
      "validation_error",
      "The request could not be validated.",
    );
  }
  return parsed;
}

export async function hashDeviceToken(
  token: string,
  authSecret: string,
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(authSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode(`device-token:${token}`),
  );
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function authenticateDevice(
  request: Request,
  sql: SqlClient,
  env: Env,
): Promise<AuthenticatedDevice | null> {
  const auth = request.headers.get("authorization");
  if (!auth) return null;
  const [scheme, raw] = auth.split(" ");
  const token = raw?.trim();
  if (
    scheme?.toLowerCase() !== "bearer" ||
    !token ||
    !token.startsWith("bc_dev_") ||
    token.length > 128
  ) {
    return null;
  }

  const tokenHash = await hashDeviceToken(token, env.AUTH_SECRET);
  const rows = (await sql`
    SELECT
      d.id,
      d.tracking_profile,
      d.status,
      d.config,
      d.battery_level,
      d.is_charging,
      d.network_type,
      d.sim_state,
      d.app_version,
      d.android_version,
      d.last_location_at,
      d.last_seen_at
    FROM devices d
    INNER JOIN users u ON u.id = d.user_id
    WHERE d.token_hash = ${tokenHash}
      AND d.revoked_at IS NULL
      AND u.deleted_at IS NULL
    LIMIT 1
  `) as AuthenticatedDevice[];

  return rows[0] ?? null;
}

async function loadRuntimeConfig(sql: SqlClient, device: AuthenticatedDevice) {
  const [fenceRows, mobileRows] = await Promise.all([
    sql`
      SELECT id, name, center_lat, center_lon, radius_m
      FROM geofences
      WHERE device_id = ${device.id}::uuid
      ORDER BY created_at ASC
    `,
    sql`
      SELECT id
      FROM mobile_sessions
      WHERE device_id = ${device.id}::uuid
        AND revoked_at IS NULL
        AND refresh_expires_at > NOW()
      LIMIT 1
    `,
  ]);

  // fallbackSmsNumber is omitted during edge failover so ENCRYPTION_KEY never
  // leaves the home VPS; v0.2.0+ Android preserves its local copy when absent.
  return {
    trackingProfile: device.tracking_profile,
    lostMode: device.status === "lost",
    offlineAlertMinutes:
      typeof device.config?.offlineAlertMinutes === "number"
        ? device.config.offlineAlertMinutes
        : 45,
    geofences: (fenceRows as Array<Record<string, unknown>>).map((f) => ({
      id: String(f.id),
      name: String(f.name),
      centerLat: Number(f.center_lat),
      centerLon: Number(f.center_lon),
      radiusM: Number(f.radius_m),
    })),
    mobileSessionActive: (mobileRows as unknown[]).length > 0,
  };
}

async function claimCommandsAndConfig(
  sql: SqlClient,
  device: AuthenticatedDevice,
) {
  const [claimedCommands, config] = await Promise.all([
    sql`
      UPDATE commands
      SET status = 'delivered', delivered_at = NOW()
      WHERE id IN (
        SELECT id
        FROM commands
        WHERE device_id = ${device.id}::uuid
          AND status = 'pending'
          AND expires_at > NOW()
        ORDER BY created_at ASC
        LIMIT 8
      )
      RETURNING id, type, payload, created_at, expires_at
    `,
    loadRuntimeConfig(sql, device),
  ]);

  const sortedCommands = (claimedCommands as Array<Record<string, unknown>>)
    .map((row) => ({
      id: String(row.id),
      type: String(row.type),
      payload: isPlainObject(row.payload) ? row.payload : {},
      createdAtMs: toEpochMs(row.created_at) ?? Date.now(),
      expiresAtMs: toEpochMs(row.expires_at) ?? Date.now(),
    }))
    .sort((a, b) => a.createdAtMs - b.createdAtMs)
    .map((cmd) => ({
      id: cmd.id,
      type: cmd.type,
      payload: cmd.payload,
      createdAt: new Date(cmd.createdAtMs).toISOString(),
      expiresAt: new Date(cmd.expiresAtMs).toISOString(),
    }));

  return { commands: sortedCommands, config };
}

type GeofenceDbRow = {
  id: string;
  center_lat: number;
  center_lon: number;
  radius_m: number;
  last_inside: boolean | null;
  pending_inside: boolean | null;
  pending_since: unknown;
  last_fix_at: unknown;
};

function stateOfRow(row: GeofenceDbRow): WorkerGeofenceState {
  return {
    inside: row.last_inside,
    pendingInside: row.pending_inside,
    pendingSinceMs: toEpochMs(row.pending_since),
    lastFixAtMs: toEpochMs(row.last_fix_at),
  };
}

function sameState(a: WorkerGeofenceState, b: WorkerGeofenceState): boolean {
  return (
    a.inside === b.inside &&
    a.pendingInside === b.pendingInside &&
    a.pendingSinceMs === b.pendingSinceMs &&
    a.lastFixAtMs === b.lastFixAtMs
  );
}

async function evaluateGeofencesInWorker(
  sql: SqlClient,
  deviceId: string,
  fixes: Array<{
    latitude: number;
    longitude: number;
    accuracyM: number;
    recordedAtMs: number;
    locationId: number | null;
  }>,
): Promise<void> {
  if (fixes.length === 0) return;

  const fenceRows = (await sql`
    SELECT id, center_lat, center_lon, radius_m, last_inside, pending_inside, pending_since, last_fix_at
    FROM geofences
    WHERE device_id = ${deviceId}::uuid
  `) as GeofenceDbRow[];

  for (const initialFence of fenceRows) {
    let working = initialFence;

    for (const fix of fixes) {
      let claimedDecision: WorkerGeofenceDecision | null = null;
      let current = stateOfRow(working);

      for (let attempt = 0; attempt < GEOFENCE_CLAIM_ATTEMPTS; attempt += 1) {
        const decision = evaluateWorkerGeofence(current, {
          distanceM: haversineMeters(
            { latitude: fix.latitude, longitude: fix.longitude },
            {
              latitude: Number(working.center_lat),
              longitude: Number(working.center_lon),
            },
          ),
          accuracyM: fix.accuracyM,
          recordedAtMs: fix.recordedAtMs,
          radiusM: Number(working.radius_m),
        });

        if (sameState(current, decision.state)) {
          claimedDecision = decision;
          break;
        }

        const nextPendingSince =
          decision.state.pendingSinceMs !== null
            ? new Date(decision.state.pendingSinceMs).toISOString()
            : null;
        const nextLastFix =
          decision.state.lastFixAtMs !== null
            ? new Date(decision.state.lastFixAtMs).toISOString()
            : null;
        const prevLastFix =
          current.lastFixAtMs !== null
            ? new Date(current.lastFixAtMs).toISOString()
            : null;

        const claimed = (await sql`
          UPDATE geofences
          SET
            last_inside = ${decision.state.inside},
            pending_inside = ${decision.state.pendingInside},
            pending_since = ${nextPendingSince}::timestamptz,
            last_fix_at = ${nextLastFix}::timestamptz,
            updated_at = NOW()
          WHERE id = ${working.id}::uuid
            AND last_fix_at IS NOT DISTINCT FROM ${prevLastFix}::timestamptz
            AND last_inside IS NOT DISTINCT FROM ${current.inside}::boolean
            AND pending_inside IS NOT DISTINCT FROM ${current.pendingInside}::boolean
          RETURNING id
        `) as unknown[];

        if (claimed.length > 0) {
          working = {
            ...working,
            last_inside: decision.state.inside,
            pending_inside: decision.state.pendingInside,
            pending_since: nextPendingSince,
            last_fix_at: nextLastFix,
          };
          claimedDecision = decision;
          break;
        }

        const refreshed = (await sql`
          SELECT id, center_lat, center_lon, radius_m, last_inside, pending_inside, pending_since, last_fix_at
          FROM geofences
          WHERE id = ${working.id}::uuid
          LIMIT 1
        `) as GeofenceDbRow[];
        if (!refreshed[0]) {
          claimedDecision = null;
          break;
        }
        working = refreshed[0];
        current = stateOfRow(working);
      }

      if (!claimedDecision) break;
      if (!claimedDecision.transition) continue;

      // Record event with notified_at = NULL so the home VPS maintenance job
      // dispatches pending geofence emails cleanly once connectivity recovers.
      await sql`
        INSERT INTO geofence_events (
          geofence_id,
          device_id,
          type,
          occurred_at,
          location_id,
          notified_at
        )
        VALUES (
          ${working.id}::uuid,
          ${deviceId}::uuid,
          ${claimedDecision.transition},
          ${new Date(fix.recordedAtMs).toISOString()}::timestamptz,
          ${fix.locationId},
          NULL
        )
      `.catch(() => {});
    }
  }
}

type WorkerGeofenceDecision = ReturnType<typeof evaluateWorkerGeofence>;

async function resolveOfflineAlert(sql: SqlClient, deviceId: string): Promise<void> {
  await sql`
    UPDATE device_alert_state
    SET offline_at = NULL, updated_at = NOW()
    WHERE device_id = ${deviceId}::uuid
      AND offline_at IS NOT NULL
  `.catch(() => {});
}

async function handleLocations(
  raw: Record<string, unknown>,
  sql: SqlClient,
  device: AuthenticatedDevice,
): Promise<Response> {
  if (!Array.isArray(raw.points) || raw.points.length === 0 || raw.points.length > 200) {
    return failJson(422, "validation_error", "The request could not be validated.");
  }

  const now = Date.now();
  const parsedPoints: ValidLocationRow[] = [];

  for (const item of raw.points) {
    if (!isPlainObject(item)) {
      return failJson(422, "validation_error", "The request could not be validated.");
    }
    if (typeof item.id !== "string" || !UUID_RE.test(item.id)) {
      return failJson(422, "validation_error", "The request could not be validated.");
    }
    if (typeof item.recordedAt !== "string" || !ISO_OFFSET_RE.test(item.recordedAt)) {
      return failJson(422, "validation_error", "The request could not be validated.");
    }
    const recordedMs = Date.parse(item.recordedAt);
    const lat = finiteInRange(item.latitude, -90, 90);
    const lon = finiteInRange(item.longitude, -180, 180);
    const acc = finiteInRange(item.accuracyM, 0, 100_000);
    if (!Number.isFinite(recordedMs) || lat === null || lon === null || acc === null) {
      return failJson(422, "validation_error", "The request could not be validated.");
    }

    const batteryLevel =
      item.batteryLevel === undefined || item.batteryLevel === null
        ? null
        : intInRange(item.batteryLevel, 0, 100);
    if (
      item.batteryLevel !== undefined &&
      item.batteryLevel !== null &&
      batteryLevel === null
    ) {
      return failJson(422, "validation_error", "The request could not be validated.");
    }

    const sequence =
      item.sequence === undefined
        ? 0
        : intInRange(item.sequence, 0, Number.MAX_SAFE_INTEGER);
    if (item.sequence !== undefined && sequence === null) {
      return failJson(422, "validation_error", "The request could not be validated.");
    }

    if (recordedMs > now + MAX_FUTURE_SKEW_MS || recordedMs < now - MAX_AGE_MS) {
      continue;
    }

    parsedPoints.push({
      id: item.id,
      recorded_at: new Date(recordedMs).toISOString(),
      recorded_ms: recordedMs,
      latitude: lat,
      longitude: lon,
      accuracy_m: acc,
      altitude_m:
        item.altitudeM === undefined || item.altitudeM === null
          ? null
          : finiteInRange(item.altitudeM, -1_000, 20_000),
      speed_mps:
        item.speedMps === undefined || item.speedMps === null
          ? null
          : finiteInRange(item.speedMps, 0, 400),
      heading_deg:
        item.headingDeg === undefined || item.headingDeg === null
          ? null
          : finiteInRange(item.headingDeg, 0, 360),
      battery_level: batteryLevel,
      is_charging: typeof item.isCharging === "boolean" ? item.isCharging : null,
      provider: stripControl(item.provider, 32) ?? "unknown",
      network_type: stripControl(item.networkType, 32),
      is_mocked: item.isMocked === true,
      sequence: sequence ?? 0,
    });
  }

  if (parsedPoints.length === 0) {
    const config = await loadRuntimeConfig(sql, device);
    return okJson({
      accepted: 0,
      duplicates: 0,
      skipped: raw.points.length,
      commands: [],
      config,
    });
  }

  const dedupedById = new Map<string, ValidLocationRow>();
  for (const pt of parsedPoints) {
    if (!dedupedById.has(pt.id)) {
      dedupedById.set(pt.id, pt);
    }
  }
  const sorted = [...dedupedById.values()].sort(
    (a, b) => a.recorded_ms - b.recorded_ms,
  );
  const latest = sorted[sorted.length - 1];

  const payloadRows = sorted.map((row) => ({
    id: row.id,
    recorded_at: row.recorded_at,
    latitude: row.latitude,
    longitude: row.longitude,
    accuracy_m: row.accuracy_m,
    altitude_m: row.altitude_m,
    speed_mps: row.speed_mps,
    heading_deg: row.heading_deg,
    battery_level: row.battery_level,
    is_charging: row.is_charging,
    provider: row.provider,
    network_type: row.network_type,
    is_mocked: row.is_mocked,
    sequence: row.sequence,
  }));

  const inserted = (await sql`
    INSERT INTO locations (
      device_id,
      client_point_id,
      recorded_at,
      latitude,
      longitude,
      accuracy_m,
      altitude_m,
      speed_mps,
      heading_deg,
      battery_level,
      is_charging,
      provider,
      network_type,
      is_mocked,
      sequence
    )
    SELECT
      ${device.id}::uuid,
      x.id,
      x.recorded_at,
      x.latitude,
      x.longitude,
      x.accuracy_m,
      x.altitude_m,
      x.speed_mps,
      x.heading_deg,
      x.battery_level,
      x.is_charging,
      x.provider,
      x.network_type,
      x.is_mocked,
      x.sequence
    FROM jsonb_to_recordset(${JSON.stringify(payloadRows)}::jsonb) AS x(
      id uuid,
      recorded_at timestamptz,
      latitude double precision,
      longitude double precision,
      accuracy_m real,
      altitude_m real,
      speed_mps real,
      heading_deg real,
      battery_level integer,
      is_charging boolean,
      provider text,
      network_type text,
      is_mocked boolean,
      sequence bigint
    )
    ON CONFLICT (device_id, client_point_id) DO NOTHING
    RETURNING id, client_point_id
  `) as Array<{ id: number; client_point_id: string }>;

  const insertedMap = new Map(
    inserted.map((row) => [String(row.client_point_id), Number(row.id)]),
  );
  const newlyInsertedFixes = sorted
    .filter((pt) => insertedMap.has(pt.id))
    .map((pt) => ({
      latitude: pt.latitude,
      longitude: pt.longitude,
      accuracyM: pt.accuracy_m,
      recordedAtMs: pt.recorded_ms,
      locationId: insertedMap.get(pt.id) ?? null,
    }));

  const lastLocMs = toEpochMs(device.last_location_at) ?? -Infinity;
  const newerFix = latest.recorded_ms > lastLocMs;
  const nextSim = stripControl(raw.simState, 32)?.toUpperCase() ?? device.sim_state;
  const nextApp = stripControl(raw.appVersion, 40) ?? device.app_version;
  const nextAndroid =
    stripControl(raw.androidVersion, 40) ?? device.android_version;
  const nextConfig = mergeWorkerCadenceConfig(device.config, raw.cadence, now);
  const configJson = nextConfig ? JSON.stringify(nextConfig) : null;

  await sql`
    UPDATE devices
    SET
      last_seen_at = NOW(),
      last_location_at = CASE WHEN ${newerFix} THEN ${latest.recorded_at}::timestamptz ELSE last_location_at END,
      battery_level = CASE WHEN ${newerFix} THEN COALESCE(${latest.battery_level}, battery_level) ELSE battery_level END,
      is_charging = CASE WHEN ${newerFix} THEN COALESCE(${latest.is_charging}, is_charging) ELSE is_charging END,
      network_type = CASE WHEN ${newerFix} THEN COALESCE(${latest.network_type}, network_type) ELSE network_type END,
      sim_state = ${nextSim},
      app_version = ${nextApp},
      android_version = ${nextAndroid},
      config = CASE WHEN ${configJson !== null} THEN ${configJson}::jsonb ELSE config END,
      updated_at = NOW()
    WHERE id = ${device.id}::uuid
  `;

  const resolvedConfig = nextConfig ?? device.config;
  const offlineMinutes = effectiveWorkerOfflineMinutes(resolvedConfig);
  const lastSeenMs = toEpochMs(device.last_seen_at);
  const mightHaveOfflineAlert =
    lastSeenMs === null ||
    now - lastSeenMs >= Math.max(5, offlineMinutes - 5) * 60_000;

  await Promise.all([
    mightHaveOfflineAlert ? resolveOfflineAlert(sql, device.id) : Promise.resolve(),
    newlyInsertedFixes.length > 0
      ? evaluateGeofencesInWorker(sql, device.id, newlyInsertedFixes).catch(() => {})
      : Promise.resolve(),
  ]);

  const updatedDevice: AuthenticatedDevice = {
    ...device,
    config: resolvedConfig,
    sim_state: nextSim,
    app_version: nextApp,
    android_version: nextAndroid,
  };
  const { commands, config } = await claimCommandsAndConfig(sql, updatedDevice);

  return okJson({
    accepted: inserted.length,
    duplicates: sorted.length - inserted.length,
    skipped: raw.points.length - parsedPoints.length,
    commands,
    config,
  });
}

async function handleHeartbeat(
  raw: Record<string, unknown>,
  sql: SqlClient,
  device: AuthenticatedDevice,
): Promise<Response> {
  let battery = device.battery_level;
  if (raw.batteryLevel !== undefined && raw.batteryLevel !== null) {
    const parsed = intInRange(raw.batteryLevel, 0, 100);
    if (parsed === null) {
      return failJson(422, "validation_error", "The request could not be validated.");
    }
    battery = parsed;
  }

  let charging = device.is_charging;
  if (raw.isCharging !== undefined && raw.isCharging !== null) {
    if (typeof raw.isCharging !== "boolean") {
      return failJson(422, "validation_error", "The request could not be validated.");
    }
    charging = raw.isCharging;
  }

  const net = stripControl(raw.networkType, 32) ?? device.network_type;
  const sim = stripControl(raw.simState, 32)?.toUpperCase() ?? device.sim_state;
  const appVer = stripControl(raw.appVersion, 40) ?? device.app_version;
  const androidVer = stripControl(raw.androidVersion, 40) ?? device.android_version;
  const hbConfig = mergeWorkerCadenceConfig(device.config, raw.cadence, Date.now());
  const hbConfigJson = hbConfig ? JSON.stringify(hbConfig) : null;

  await sql`
    UPDATE devices
    SET
      last_seen_at = NOW(),
      battery_level = ${battery},
      is_charging = ${charging},
      network_type = ${net},
      sim_state = ${sim},
      app_version = ${appVer},
      android_version = ${androidVer},
      config = CASE WHEN ${hbConfigJson !== null} THEN ${hbConfigJson}::jsonb ELSE config END,
      updated_at = NOW()
    WHERE id = ${device.id}::uuid
  `;

  const resolvedHbConfig = hbConfig ?? device.config;
  const hbOfflineMinutes = effectiveWorkerOfflineMinutes(resolvedHbConfig);
  const hbLastSeenMs = toEpochMs(device.last_seen_at);
  if (
    hbLastSeenMs === null ||
    Date.now() - hbLastSeenMs >= Math.max(5, hbOfflineMinutes - 5) * 60_000
  ) {
    await resolveOfflineAlert(sql, device.id);
  }

  const updatedDevice: AuthenticatedDevice = {
    ...device,
    config: resolvedHbConfig,
    battery_level: battery,
    is_charging: charging,
    sim_state: sim,
  };
  const { commands, config } = await claimCommandsAndConfig(sql, updatedDevice);
  return okJson({
    commands,
    config,
    serverTime: new Date().toISOString(),
  });
}

async function handleCommandsAck(
  raw: Record<string, unknown>,
  sql: SqlClient,
  device: AuthenticatedDevice,
): Promise<Response> {
  if (typeof raw.commandId !== "string" || !UUID_RE.test(raw.commandId)) {
    return failJson(422, "validation_error", "Invalid command acknowledgment.");
  }
  if (
    raw.status !== "completed" &&
    raw.status !== "failed" &&
    raw.status !== "unsupported"
  ) {
    return failJson(422, "validation_error", "Invalid command status.");
  }
  if (raw.result !== undefined && !isPlainObject(raw.result)) {
    return failJson(422, "validation_error", "Command result must be an object.");
  }

  let result: Record<string, unknown> | null = raw.result ?? null;
  if (result && JSON.stringify(result).length > 4000) {
    result = { truncated: true };
  }

  const updated = (await sql`
    UPDATE commands
    SET
      status = ${raw.status},
      result = ${result ? JSON.stringify(result) : null}::jsonb,
      completed_at = NOW()
    WHERE id = ${raw.commandId}::uuid
      AND device_id = ${device.id}::uuid
      AND status IN ('pending', 'delivered')
    RETURNING id
  `) as unknown[];

  if (updated.length === 0) {
    return failJson(404, "not_found", "Command not found or already closed.");
  }

  // Only load runtime config — never claim pending commands during an ack.
  const config = await loadRuntimeConfig(sql, device);
  return okJson({
    acknowledged: true,
    config,
  });
}

export function createWorker(deps: WorkerDeps = {}) {
  const makeSql = deps.createSql ?? ((url: string) => neon(url));
  const originFetch = deps.originFetch ?? fetch;

  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url);
      const allowedMethods = ROUTE_METHODS[url.pathname];

      // Non-failover routes (/pair, /photos, /geofences, /unpair, /reconnect/*)
      // pass straight through untouched so multipart/photo bodies stream without
      // an artificial 6.5s timeout.
      if (!allowedMethods) {
        try {
          const upstream = await originFetch(request);
          if (ORIGIN_OUTAGE_STATUSES.has(upstream.status)) {
            return failJson(
              503,
              "origin_unavailable",
              "Home server temporarily offline.",
            );
          }
          return upstream;
        } catch {
          return failJson(
            503,
            "origin_unavailable",
            "Home server temporarily offline.",
          );
        }
      }

      if (!allowedMethods.includes(request.method)) {
        // Still try origin first if reachable; otherwise return standard 405.
        let bodyBuffer: ArrayBuffer | null = null;
        try {
          if (request.method !== "GET" && request.method !== "HEAD") {
            bodyBuffer = await readBoundedBody(request, MAX_BODY_DEFAULT);
          }
          const originResp = await originFetch(
            new Request(request.url, {
              method: request.method,
              headers: request.headers,
              body: bodyBuffer ?? undefined,
              redirect: "manual",
            }),
            { signal: AbortSignal.timeout(ORIGIN_TIMEOUT_MS) },
          );
          if (!ORIGIN_OUTAGE_STATUSES.has(originResp.status)) {
            return originResp;
          }
        } catch (err) {
          if (err instanceof RequestLimitError) {
            return failJson(err.status, err.code, err.message);
          }
        }
        return failJson(
          405,
          "method_not_allowed",
          "Method not allowed.",
          true,
          { Allow: allowedMethods.join(", ") },
        );
      }

      const maxBytes =
        url.pathname === "/api/device/locations"
          ? MAX_BODY_LOCATIONS
          : MAX_BODY_DEFAULT;

      let bodyBuffer: ArrayBuffer | null = null;
      if (request.method !== "GET" && request.method !== "HEAD") {
        try {
          bodyBuffer = await readBoundedBody(request, maxBytes);
        } catch (err) {
          if (err instanceof RequestLimitError) {
            return failJson(err.status, err.code, err.message, false);
          }
          return failJson(400, "invalid_request", "Could not read request body.", false);
        }
      }

      try {
        const originReq = new Request(request.url, {
          method: request.method,
          headers: request.headers,
          body: bodyBuffer ? bodyBuffer.slice(0) : undefined,
          redirect: "manual",
        });
        const originResp = await originFetch(originReq, {
          signal: AbortSignal.timeout(ORIGIN_TIMEOUT_MS),
        });
        if (!ORIGIN_OUTAGE_STATUSES.has(originResp.status)) {
          return originResp;
        }
      } catch {
        // Origin tunnel / home VPS is down — fail over to Neon edge handler.
      }

      if (!env.DATABASE_URL || !env.AUTH_SECRET) {
        return failJson(
          503,
          "origin_unavailable",
          "Home server temporarily offline.",
        );
      }

      try {
        const sql = makeSql(env.DATABASE_URL);
        const device = await authenticateDevice(request, sql, env);
        if (!device) {
          return failJson(401, "unauthorized", "Invalid device credentials.");
        }

        if (url.pathname === "/api/device/commands") {
          await sql`
            UPDATE devices
            SET last_seen_at = NOW(), updated_at = NOW()
            WHERE id = ${device.id}::uuid
          `;
          const { commands, config } = await claimCommandsAndConfig(sql, device);
          return okJson({
            commands,
            config,
            serverTime: new Date().toISOString(),
          });
        }

        const raw = parseJsonBody(request, bodyBuffer ?? new ArrayBuffer(0));
        if (url.pathname === "/api/device/locations") {
          return await handleLocations(raw, sql, device);
        }
        if (url.pathname === "/api/device/heartbeat") {
          return await handleHeartbeat(raw, sql, device);
        }
        return await handleCommandsAck(raw, sql, device);
      } catch (err) {
        if (err instanceof RequestLimitError) {
          return failJson(err.status, err.code, err.message);
        }
        return failJson(
          503,
          "service_unavailable",
          "Edge failover temporarily unavailable.",
        );
      }
    },
  };
}

export default createWorker();
