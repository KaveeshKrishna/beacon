import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

type SqlClient = NeonQueryFunction<false, false>;

export interface Env {
  DATABASE_URL: string;
  AUTH_SECRET: string;
}

type AuthenticatedDevice = {
  id: string;
  tracking_profile: string;
  status: string;
  config: { offlineAlertMinutes?: number } | null;
  battery_level: number | null;
  is_charging: boolean | null;
  network_type: string | null;
  sim_state: string | null;
  app_version: string;
  android_version: string;
  last_location_at: string | null;
};

type LocationInput = {
  id?: unknown;
  recordedAt?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  accuracyM?: unknown;
  altitudeM?: unknown;
  speedMps?: unknown;
  headingDeg?: unknown;
  batteryLevel?: unknown;
  isCharging?: unknown;
  provider?: unknown;
  networkType?: unknown;
  isMocked?: unknown;
  sequence?: unknown;
};

const ORIGIN_TIMEOUT_MS = 6_500;
const MAX_FUTURE_SKEW_MS = 10 * 60_000;
const MAX_AGE_MS = 30 * 86_400_000;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ORIGIN_OUTAGE_STATUSES = new Set([
  502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530,
]);

function json(body: unknown, status = 200, failover = false): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  if (failover) {
    headers.set("X-Beacon-Failover", "neon-edge");
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function stripControl(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  return cleaned ? cleaned.slice(0, maxLen) : null;
}

async function hashDeviceToken(token: string, authSecret: string): Promise<string> {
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
      d.last_location_at
    FROM devices d
    INNER JOIN users u ON u.id = d.user_id
    WHERE d.token_hash = ${tokenHash}
      AND d.revoked_at IS NULL
      AND u.deleted_at IS NULL
    LIMIT 1
  `) as AuthenticatedDevice[];

  return rows[0] ?? null;
}

async function loadCommandsAndConfig(
  sql: SqlClient,
  device: AuthenticatedDevice,
) {
  const [claimedCommands, fenceRows, mobileRows] = await Promise.all([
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

  const now = new Date();
  return {
    commands: (claimedCommands as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      type: String(row.type),
      payload: (row.payload as Record<string, unknown>) ?? {},
      createdAt: new Date(String(row.created_at)).toISOString(),
      expiresAt: new Date(String(row.expires_at)).toISOString(),
    })),
    // fallbackSmsNumber is deliberately omitted during edge failover so
    // ENCRYPTION_KEY never leaves the home VPS; Android preserves its local copy.
    config: {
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
      serverTime: now.toISOString(),
    },
  };
}

function finiteInRange(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? value
    : null;
}

async function handleLocations(
  request: Request,
  sql: SqlClient,
  device: AuthenticatedDevice,
): Promise<Response> {
  const raw = (await request.json().catch(() => null)) as {
    points?: unknown;
    simState?: unknown;
    appVersion?: unknown;
    androidVersion?: unknown;
  } | null;

  if (!raw || !Array.isArray(raw.points) || raw.points.length === 0 || raw.points.length > 200) {
    return json({ error: "validation_error", message: "Invalid location batch." }, 400, true);
  }

  const now = Date.now();
  const validRows: Array<{
    id: string;
    recorded_at: string;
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
  }> = [];

  for (const item of raw.points as LocationInput[]) {
    if (!item || typeof item !== "object") continue;
    if (typeof item.id !== "string" || !UUID_RE.test(item.id)) continue;
    if (typeof item.recordedAt !== "string") continue;
    const recordedMs = Date.parse(item.recordedAt);
    if (!Number.isFinite(recordedMs)) continue;
    if (recordedMs > now + MAX_FUTURE_SKEW_MS || recordedMs < now - MAX_AGE_MS) continue;

    const lat = finiteInRange(item.latitude, -90, 90);
    const lon = finiteInRange(item.longitude, -180, 180);
    const acc = finiteInRange(item.accuracyM, 0, 100_000);
    if (lat === null || lon === null || acc === null) continue;

    const batteryRaw = finiteInRange(item.batteryLevel, 0, 100);
    const seqRaw = finiteInRange(item.sequence, 0, Number.MAX_SAFE_INTEGER);

    validRows.push({
      id: item.id,
      recorded_at: new Date(recordedMs).toISOString(),
      latitude: lat,
      longitude: lon,
      accuracy_m: acc,
      altitude_m: finiteInRange(item.altitudeM, -1000, 20_000),
      speed_mps: finiteInRange(item.speedMps, 0, 400),
      heading_deg: finiteInRange(item.headingDeg, 0, 360),
      battery_level: batteryRaw === null ? null : Math.trunc(batteryRaw),
      is_charging: typeof item.isCharging === "boolean" ? item.isCharging : null,
      provider: stripControl(item.provider, 32) ?? "unknown",
      network_type: stripControl(item.networkType, 32),
      is_mocked: item.isMocked === true,
      sequence: seqRaw === null ? 0 : Math.trunc(seqRaw),
    });
  }

  if (validRows.length === 0) {
    const { commands, config } = await loadCommandsAndConfig(sql, device);
    return json(
      {
        accepted: 0,
        duplicates: 0,
        skipped: raw.points.length,
        commands,
        config,
      },
      200,
      true,
    );
  }

  validRows.sort((a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at));
  const latest = validRows[validRows.length - 1];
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
    FROM jsonb_to_recordset(${JSON.stringify(validRows)}::jsonb) AS x(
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
    RETURNING id
  `) as unknown[];

  const lastLocMs = device.last_location_at ? Date.parse(device.last_location_at) : -Infinity;
  const newerFix = Date.parse(latest.recorded_at) > lastLocMs;
  const nextSim = stripControl(raw.simState, 32)?.toUpperCase() ?? device.sim_state;
  const nextApp = stripControl(raw.appVersion, 40) ?? device.app_version;
  const nextAndroid = stripControl(raw.androidVersion, 40) ?? device.android_version;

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
      updated_at = NOW()
    WHERE id = ${device.id}::uuid
  `;

  const { commands, config } = await loadCommandsAndConfig(sql, device);
  return json(
    {
      accepted: inserted.length,
      duplicates: validRows.length - inserted.length,
      skipped: raw.points.length - validRows.length,
      commands,
      config,
    },
    200,
    true,
  );
}

async function handleHeartbeat(
  request: Request,
  sql: SqlClient,
  device: AuthenticatedDevice,
): Promise<Response> {
  const raw = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const batteryRaw = finiteInRange(raw.batteryLevel, 0, 100);
  const battery = batteryRaw === null ? device.battery_level : Math.trunc(batteryRaw);
  const charging =
    typeof raw.isCharging === "boolean" ? raw.isCharging : device.is_charging;
  const net = stripControl(raw.networkType, 32) ?? device.network_type;
  const sim = stripControl(raw.simState, 32)?.toUpperCase() ?? device.sim_state;
  const appVer = stripControl(raw.appVersion, 40) ?? device.app_version;
  const androidVer = stripControl(raw.androidVersion, 40) ?? device.android_version;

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
      updated_at = NOW()
    WHERE id = ${device.id}::uuid
  `;

  const { commands, config } = await loadCommandsAndConfig(sql, device);
  return json({ commands, config }, 200, true);
}

async function handleCommandsAck(
  request: Request,
  sql: SqlClient,
  device: AuthenticatedDevice,
): Promise<Response> {
  const raw = (await request.json().catch(() => null)) as {
    commandId?: unknown;
    status?: unknown;
    result?: unknown;
  } | null;

  if (!raw || typeof raw.commandId !== "string" || !UUID_RE.test(raw.commandId)) {
    return json({ error: "validation_error", message: "Invalid command acknowledgment." }, 400, true);
  }
  const status =
    raw.status === "completed"
      ? "completed"
      : raw.status === "unsupported"
        ? "unsupported"
        : "failed";
  const result =
    raw.result && typeof raw.result === "object"
      ? JSON.stringify(raw.result).length <= 4000
        ? raw.result
        : { truncated: true }
      : null;

  const updated = (await sql`
    UPDATE commands
    SET
      status = ${status},
      result = ${result ? JSON.stringify(result) : null}::jsonb,
      completed_at = NOW()
    WHERE id = ${raw.commandId}::uuid
      AND device_id = ${device.id}::uuid
      AND status IN ('pending', 'delivered')
    RETURNING id
  `) as unknown[];

  if (updated.length === 0) {
    return json({ error: "not_found", message: "Command not found or already closed." }, 404, true);
  }

  const { config } = await loadCommandsAndConfig(sql, device);
  return json({ acknowledged: true, config }, 200, true);
}

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const shouldFailover =
      url.pathname === "/api/device/locations" ||
      url.pathname === "/api/device/heartbeat" ||
      url.pathname === "/api/device/commands" ||
      url.pathname === "/api/device/commands/ack";

    let bodyBuffer: ArrayBuffer | null = null;
    if (shouldFailover && request.method !== "GET" && request.method !== "HEAD") {
      bodyBuffer = await request.arrayBuffer();
    }

    try {
      const originReq = new Request(request.url, {
        method: request.method,
        headers: request.headers,
        body: bodyBuffer ? bodyBuffer.slice(0) : undefined,
        redirect: "manual",
      });
      const originResp = await fetch(originReq, {
        signal: AbortSignal.timeout(ORIGIN_TIMEOUT_MS),
      });
      if (!ORIGIN_OUTAGE_STATUSES.has(originResp.status)) {
        return originResp;
      }
    } catch {
      // Origin tunnel / home VPS is down — handle critical device endpoints via Neon.
    }

    if (!shouldFailover || !env.DATABASE_URL || !env.AUTH_SECRET) {
      return json(
        {
          error: "origin_unavailable",
          message: "Home server temporarily offline.",
        },
        503,
        true,
      );
    }

    const replayReq = new Request(request.url, {
      method: request.method,
      headers: request.headers,
      body: bodyBuffer ? bodyBuffer : undefined,
    });

    const sql = neon(env.DATABASE_URL);
    const device = await authenticateDevice(replayReq, sql, env);
    if (!device) {
      return json({ error: "unauthorized", message: "Invalid device credentials." }, 401, true);
    }

    if (url.pathname === "/api/device/locations" && request.method === "POST") {
      return handleLocations(replayReq, sql, device);
    }
    if (url.pathname === "/api/device/heartbeat" && request.method === "POST") {
      return handleHeartbeat(replayReq, sql, device);
    }
    if (url.pathname === "/api/device/commands" && request.method === "GET") {
      await sql`UPDATE devices SET last_seen_at = NOW(), updated_at = NOW() WHERE id = ${device.id}::uuid`;
      const { commands, config } = await loadCommandsAndConfig(sql, device);
      return json({ commands, config }, 200, true);
    }
    if (url.pathname === "/api/device/commands/ack" && request.method === "POST") {
      return handleCommandsAck(replayReq, sql, device);
    }

    return json({ error: "method_not_allowed", message: "Unsupported method." }, 405, true);
  },
};

export default worker;
