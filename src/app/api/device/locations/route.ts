import { after } from "next/server";
import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { devices, locations, users } from "@/db/schema";
import {
  assertContentType,
  assertMethod,
  errorResponse,
  ok,
  parseJson,
} from "@/lib/api";
import { authenticateDevice } from "@/lib/auth/device";
import { RATE_LIMITS } from "@/lib/constants";
import { encryptSecret, stripControlCharacters } from "@/lib/crypto";
import {
  claimPendingCommands,
  deviceRuntimeConfig,
} from "@/lib/device/payload";
import {
  evaluateGeofenceBatch,
  markDeviceAlertResolved,
  maybeSendLowBatteryAlert,
  maybeSendSimChangeAlert,
} from "@/lib/notifications";
import { enforceRateLimit } from "@/lib/rate-limit";
import { publishUserEvent } from "@/lib/live-events";
import { mergeDeviceCadence, resolvePresenceWindows } from "@/lib/presence";
import { requestContext } from "@/lib/request";
import { locationBatchSchema } from "@/lib/validation";

export const runtime = "nodejs";

const MAX_FUTURE_SKEW_MS = 10 * 60_000;
const MAX_AGE_MS = 30 * 86_400_000;

export async function POST(request: NextRequest) {
  try {
    assertMethod(request, ["POST"]);
    assertContentType(request);
    const device = await authenticateDevice(request);
    const ctx = requestContext(request);

    await enforceRateLimit({
      bucket: "device-ingest",
      identifier: `${device.id}:${ctx.ip}`,
      ...RATE_LIMITS.deviceIngest,
    });

    const input = await parseJson(request, locationBatchSchema, {
      maxBytes: 256 * 1024,
    });
    const now = Date.now();

    const valid = input.points.filter((point) => {
      const recorded = new Date(point.recordedAt).getTime();
      if (!Number.isFinite(recorded)) return false;
      if (recorded > now + MAX_FUTURE_SKEW_MS) return false;
      if (recorded < now - MAX_AGE_MS) return false;
      return true;
    });

    if (valid.length === 0) {
      return ok({
        accepted: 0,
        duplicates: 0,
        skipped: input.points.length,
        commands: [],
        config: await deviceRuntimeConfig(device),
      });
    }

    const dedupedById = new Map<string, (typeof valid)[number]>();
    for (const point of valid) {
      if (!dedupedById.has(point.id)) {
        dedupedById.set(point.id, point);
      }
    }

    const sorted = [...dedupedById.values()].sort(
      (a, b) =>
        new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime(),
    );
    const latest = sorted[sorted.length - 1];

    const inserted = await db()
      .insert(locations)
      .values(
        sorted.map((point) => ({
          deviceId: device.id,
          clientPointId: point.id,
          recordedAt: new Date(point.recordedAt),
          latitude: point.latitude,
          longitude: point.longitude,
          accuracyM: point.accuracyM,
          altitudeM: point.altitudeM ?? null,
          speedMps: point.speedMps ?? null,
          headingDeg: point.headingDeg ?? null,
          batteryLevel: point.batteryLevel ?? null,
          isCharging: point.isCharging ?? null,
          provider: stripControlCharacters(point.provider ?? "unknown", 32) || "unknown",
          networkType: point.networkType
            ? stripControlCharacters(point.networkType, 32) || null
            : null,
          isMocked: point.isMocked ?? false,
          sequence: point.sequence ?? 0,
        })),
      )
      .onConflictDoNothing({
        target: [locations.deviceId, locations.clientPointId],
      })
      .returning({ id: locations.id, clientPointId: locations.clientPointId });

    const duplicates = sorted.length - inserted.length;
    const insertedIdByClientId = new Map(
      inserted.map((row) => [row.clientPointId, row.id]),
    );
    const newlyInsertedFixes = sorted
      .filter((point) => insertedIdByClientId.has(point.id))
      .map((point) => ({
        latitude: point.latitude,
        longitude: point.longitude,
        accuracyM: point.accuracyM,
        recordedAt: new Date(point.recordedAt),
        locationId: insertedIdByClientId.get(point.id) ?? null,
      }));

    const previousSimState = device.simState;
    const cleanedSim = input.simState
      ? stripControlCharacters(input.simState, 32).toUpperCase()
      : "";
    const nextSimState = cleanedSim || null;
    const simChanged = Boolean(nextSimState && nextSimState !== previousSimState);
    const nextAppVersion = input.appVersion
      ? stripControlCharacters(input.appVersion, 40)
      : "";
    const nextAndroidVersion = input.androidVersion
      ? stripControlCharacters(input.androidVersion, 40)
      : "";

    // A late or retried batch may be older than the last accepted fix. Contact
    // time always advances, but location-derived telemetry must not move
    // backwards or an old point would overwrite the current one on the map.
    const latestRecordedAt = new Date(latest.recordedAt);
    const newerThanLastFix =
      !device.lastLocationAt ||
      latestRecordedAt.getTime() > device.lastLocationAt.getTime();

    const nextUpdatedAt = new Date();
    const cleanedFenceName =
      input.cadence?.insideGeofenceName === undefined ||
      input.cadence?.insideGeofenceName === null
        ? input.cadence?.insideGeofenceName
        : stripControlCharacters(input.cadence.insideGeofenceName, 60) || null;
    const nextConfig = input.cadence
      ? mergeDeviceCadence(
          device.config,
          { ...input.cadence, insideGeofenceName: cleanedFenceName },
          nextUpdatedAt,
        )
      : device.config;

    const devicePatch = {
      lastSeenAt: nextUpdatedAt,
      ...(input.cadence ? { config: nextConfig } : {}),
      ...(newerThanLastFix
        ? {
            lastLocationAt: latestRecordedAt,
            batteryLevel: latest.batteryLevel ?? device.batteryLevel,
            isCharging: latest.isCharging ?? device.isCharging,
            networkType:
              (latest.networkType
                ? stripControlCharacters(latest.networkType, 32) || null
                : null) ?? device.networkType,
          }
        : {}),
      ...(nextSimState ? { simState: nextSimState } : {}),
      ...(nextAppVersion ? { appVersion: nextAppVersion } : {}),
      ...(nextAndroidVersion ? { androidVersion: nextAndroidVersion } : {}),
      ...(input.fcmToken
        ? { fcmTokenEnc: encryptSecret(input.fcmToken, `fcm:${device.id}`) }
        : {}),
      updatedAt: nextUpdatedAt,
    };

    const [, pending, config] = await Promise.all([
      db().update(devices).set(devicePatch).where(eq(devices.id, device.id)),
      claimPendingCommands(device.id),
      deviceRuntimeConfig({
        ...device,
        config: nextConfig,
        simState: nextSimState ?? device.simState,
        batteryLevel: newerThanLastFix
          ? (latest.batteryLevel ?? device.batteryLevel)
          : device.batteryLevel,
        isCharging: newerThanLastFix
          ? (latest.isCharging ?? device.isCharging)
          : device.isCharging,
      }),
    ]);

    const offlineMinutes =
      resolvePresenceWindows(nextConfig).effectiveOfflineAlertMinutes;
    const mightHaveOfflineAlert =
      !device.lastSeenAt ||
      now - device.lastSeenAt.getTime() >= Math.max(5, offlineMinutes - 5) * 60_000;

    publishUserEvent(device.userId, { kind: "device", deviceId: device.id });

    if (newlyInsertedFixes.length > 0 || simChanged || mightHaveOfflineAlert) {
      after(async () => {
        try {
          if (mightHaveOfflineAlert) {
            await markDeviceAlertResolved(device.id);
          }

          if (newlyInsertedFixes.length > 0 || simChanged) {
            const userRows = await db()
              .select()
              .from(users)
              .where(eq(users.id, device.userId))
              .limit(1);
            const user = userRows[0];
            if (!user) return;

            if (newlyInsertedFixes.length > 0) {
              await evaluateGeofenceBatch({
                deviceId: device.id,
                deviceName: device.name,
                fixes: newlyInsertedFixes,
              });
              if (insertedIdByClientId.has(latest.id)) {
                await maybeSendLowBatteryAlert({
                  user,
                  deviceId: device.id,
                  deviceName: device.name,
                  batteryLevel: latest.batteryLevel,
                  isCharging: latest.isCharging,
                  recordedAt: latestRecordedAt,
                });
              }
            }

            if (simChanged && nextSimState) {
              await maybeSendSimChangeAlert({
                user,
                deviceId: device.id,
                deviceName: device.name,
                previousSimState,
                nextSimState,
              });
            }
          }
        } catch {
          // Notifications are best-effort and must never fail an ingest.
        }
      });
    }

    return ok({
      accepted: inserted.length,
      duplicates,
      skipped: input.points.length - valid.length,
      commands: pending,
      config,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
