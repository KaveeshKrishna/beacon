import { describe, expect, it } from "vitest";

import { evaluateWorkerGeofence } from "../deploy/cloudflare-worker/src/geofence";
import {
  createWorker,
  effectiveWorkerOfflineMinutes,
  hashDeviceToken as workerHashDeviceToken,
  type Env,
  type SqlClient,
} from "../deploy/cloudflare-worker/src/index";
import { resolvePresenceWindows } from "@/lib/presence";
import { hashDeviceToken as serverHashDeviceToken } from "@/lib/auth/device";
import { getEnv } from "@/lib/env";

const TEST_ENV: Env = {
  DATABASE_URL: "postgresql://beacon:pass@ep-test-pooler.us-east-2.aws.neon.tech/beacon",
  AUTH_SECRET: getEnv().AUTH_SECRET,
};

function makeFakeSql(options?: { fail?: boolean }) {
  const queries: string[] = [];
  const cmdId = "00000000-0000-4000-8000-000000000099";

  const sql = (async (strings: TemplateStringsArray) => {
    const query = strings.join(" ").replace(/\s+/g, " ").trim();
    queries.push(query);
    if (options?.fail) {
      throw new Error("Simulated Neon error");
    }

    if (query.includes("FROM devices d INNER JOIN users u")) {
      return [
        {
          id: "00000000-0000-4000-8000-000000000010",
          tracking_profile: "balanced",
          status: "active",
          config: { offlineAlertMinutes: 45 },
          battery_level: 80,
          is_charging: false,
          network_type: "wifi",
          sim_state: "READY",
          app_version: "0.2.1",
          android_version: "15",
          last_location_at: new Date("2026-12-15T05:00:00.000Z"),
          last_seen_at: new Date("2026-12-15T05:00:00.000Z"),
        },
      ];
    }
    if (query.startsWith("UPDATE commands SET status = 'delivered'")) {
      return [
        {
          id: cmdId,
          type: "RING",
          payload: {},
          created_at: new Date("2026-12-15T05:05:00.000Z"),
          expires_at: new Date("2026-12-16T05:05:00.000Z"),
        },
      ];
    }
    if (query.startsWith("UPDATE commands SET status =")) {
      return [{ id: cmdId }];
    }
    if (query.includes("FROM geofences")) {
      return [];
    }
    if (query.includes("FROM mobile_sessions")) {
      return [{ id: "m1" }];
    }
    if (query.startsWith("INSERT INTO locations")) {
      return [{ id: 42, client_point_id: "00000000-0000-4000-8000-000000000001" }];
    }
    return [];
  }) as unknown as SqlClient;

  return { sql, queries };
}

describe("cloudflare failover worker", () => {
  it("matches server HMAC device token hashing byte-for-byte", async () => {
    const token = "bc_dev_exampleToken123456";
    const fromWorker = await workerHashDeviceToken(token, TEST_ENV.AUTH_SECRET);
    const fromServer = serverHashDeviceToken(token);
    expect(fromWorker).toBe(fromServer);
  });

  it("streams non-failover POST bodies directly to healthy origin untouched", async () => {
    let forwardedBody = "";
    const worker = createWorker({
      originFetch: async (input) => {
        const req = input instanceof Request ? input : new Request(input);
        forwardedBody = await req.text();
        return new Response(JSON.stringify({ ok: true, data: { photoId: "p1" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    const resp = await worker.fetch(
      new Request("https://beacon.example.com/api/device/photos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataBase64: "abc", width: 100, height: 100 }),
      }),
      TEST_ENV,
    );

    expect(resp.status).toBe(200);
    expect(forwardedBody).toContain('"dataBase64":"abc"');
  });

  it("wraps failover responses in standard ok envelopes matching Android ApiClient", async () => {
    const { sql } = makeFakeSql();
    const worker = createWorker({
      createSql: () => sql,
      originFetch: async () => new Response("tunnel down", { status: 530 }),
    });

    const resp = await worker.fetch(
      new Request("https://beacon.example.com/api/device/locations", {
        method: "POST",
        headers: {
          Authorization: "Bearer bc_dev_test123",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          points: [
            {
              id: "00000000-0000-4000-8000-000000000001",
              recordedAt: new Date(Date.now() - 60_000).toISOString(),
              latitude: 28.6139,
              longitude: 77.209,
              accuracyM: 15,
              batteryLevel: 72,
              isCharging: false,
            },
          ],
          simState: "READY",
          appVersion: "0.2.1",
          androidVersion: "15",
        }),
      }),
      TEST_ENV,
    );

    expect(resp.status).toBe(200);
    expect(resp.headers.get("X-Beacon-Failover")).toBe("neon-edge");
    expect(resp.headers.get("X-Content-Type-Options")).toBe("nosniff");

    const body = (await resp.json()) as { ok: boolean; data: { accepted: number; commands: unknown[]; config: { mobileSessionActive: boolean } } };
    expect(body.ok).toBe(true);
    expect(body.data.accepted).toBe(1);
    expect(body.data.commands).toHaveLength(1);
    expect(body.data.config.mobileSessionActive).toBe(true);
  });

  it("never claims pending commands during POST /api/device/commands/ack", async () => {
    const { sql, queries } = makeFakeSql();
    const worker = createWorker({
      createSql: () => sql,
      originFetch: async () => {
        throw new Error("connect ECONNREFUSED");
      },
    });

    const resp = await worker.fetch(
      new Request("https://beacon.example.com/api/device/commands/ack", {
        method: "POST",
        headers: {
          Authorization: "Bearer bc_dev_test123",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          commandId: "00000000-0000-4000-8000-000000000099",
          status: "completed",
          result: { message: "Done" },
        }),
      }),
      TEST_ENV,
    );

    expect(resp.status).toBe(200);
    const body = (await resp.json()) as { ok: boolean; data: { acknowledged: boolean } };
    expect(body.ok).toBe(true);
    expect(body.data.acknowledged).toBe(true);
    expect(
      queries.some((q) => q.includes("SET status = 'delivered'")),
    ).toBe(false);
  });

  it("handles JSON null body, wrong methods, and SQL outages with error envelopes", async () => {
    const { sql, queries } = makeFakeSql();
    const worker = createWorker({
      createSql: () => sql,
      originFetch: async () => new Response("bad gateway", { status: 502 }),
    });

    const badMethod = await worker.fetch(
      new Request("https://beacon.example.com/api/device/locations", {
        method: "GET",
        headers: { Authorization: "Bearer bc_dev_test123" },
      }),
      TEST_ENV,
    );
    expect(badMethod.status).toBe(405);
    expect(badMethod.headers.get("Allow")).toBe("POST");
    expect(queries).toHaveLength(0);

    const nullBody = await worker.fetch(
      new Request("https://beacon.example.com/api/device/heartbeat", {
        method: "POST",
        headers: {
          Authorization: "Bearer bc_dev_test123",
          "Content-Type": "application/json",
        },
        body: "null",
      }),
      TEST_ENV,
    );
    expect(nullBody.status).toBe(422);
    const errJson = (await nullBody.json()) as { ok: boolean; error: { code: string } };
    expect(errJson.ok).toBe(false);
    expect(errJson.error.code).toBe("validation_error");

    const { sql: failingSql } = makeFakeSql({ fail: true });
    const failingWorker = createWorker({
      createSql: () => failingSql,
      originFetch: async () => new Response("down", { status: 503 }),
    });
    const dbDown = await failingWorker.fetch(
      new Request("https://beacon.example.com/api/device/commands", {
        method: "GET",
        headers: { Authorization: "Bearer bc_dev_test123" },
      }),
      TEST_ENV,
    );
    expect(dbDown.status).toBe(503);
    const dbDownBody = (await dbDown.json()) as { ok: boolean; error: { code: string } };
    expect(dbDownBody.ok).toBe(false);
    expect(dbDownBody.error.code).toBe("service_unavailable");
  });

  it("matches server geofence rules during edge failover", () => {
    const t0 = Date.parse("2026-12-15T06:00:00.000Z");
    const step1 = evaluateWorkerGeofence(
      { inside: true, pendingInside: null, pendingSinceMs: null, lastFixAtMs: t0 - 60_000 },
      { distanceM: 600, accuracyM: 25, recordedAtMs: t0, radiusM: 250 },
    );
    expect(step1.transition).toBeNull();
    expect(step1.reason).toBe("pending");

    const step2 = evaluateWorkerGeofence(step1.state, {
      distanceM: 600,
      accuracyM: 25,
      recordedAtMs: t0 + 25_000,
      radiusM: 250,
    });
    expect(step2.transition).toBe("exit");
    expect(step2.reason).toBe("confirmed");
  });

  it("persists self-reported cadence inside devices.config during edge failover", async () => {
    const capturedValues: unknown[] = [];
    const baseSql = makeFakeSql().sql;
    const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = strings.join(" ").replace(/\s+/g, " ").trim();
      if (query.startsWith("UPDATE devices SET last_seen_at")) {
        capturedValues.push(values);
      }
      return baseSql(strings, ...(values as []));
    }) as unknown as SqlClient;

    const worker = createWorker({
      createSql: () => sql,
      originFetch: async () => new Response("down", { status: 530 }),
    });

    const resp = await worker.fetch(
      new Request("https://beacon.example.com/api/device/heartbeat", {
        method: "POST",
        headers: {
          Authorization: "Bearer bc_dev_test123",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          batteryLevel: 90,
          cadence: {
            effectiveIntervalMinutes: 60,
            cadenceMode: "automatic",
            insideGeofence: true,
            insideGeofenceName: "Home",
            motionState: "stationary",
          },
        }),
      }),
      TEST_ENV,
    );

    expect(resp.status).toBe(200);
    const jsonArg = capturedValues
      .flat()
      .find((item) => typeof item === "string" && item.includes("effectiveIntervalMinutes"));
    expect(jsonArg).toBeDefined();
    expect(String(jsonArg)).toContain('"offlineAlertMinutes":45');
    expect(String(jsonArg)).toContain('"effectiveIntervalMinutes":60');
    expect(String(jsonArg)).toContain('"insideGeofenceName":"Home"');
  });

  it("matches server adaptive and fixed offline alert thresholds", () => {
    for (const cfg of [
      { offlineAlertMinutes: 45, effectiveIntervalMinutes: 60 },
      { offlineAlertMinutes: 45, effectiveIntervalMinutes: 5 },
      { offlineAlertMinutes: 45, effectiveIntervalMinutes: 120 },
      { offlineAlertMinutes: 30, offlineAlertMode: "fixed" as const, effectiveIntervalMinutes: 60 },
    ]) {
      expect(effectiveWorkerOfflineMinutes(cfg)).toBe(
        resolvePresenceWindows(cfg).effectiveOfflineAlertMinutes,
      );
    }
    expect(
      effectiveWorkerOfflineMinutes({ offlineAlertMinutes: 45, effectiveIntervalMinutes: 60 }),
    ).toBe(135);
  });
});
