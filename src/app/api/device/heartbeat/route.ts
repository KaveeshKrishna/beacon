import { after } from "next/server";
import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { devices, users } from "@/db/schema";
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
  markDeviceAlertResolved,
  maybeSendSimChangeAlert,
} from "@/lib/notifications";
import { enforceRateLimit } from "@/lib/rate-limit";
import { publishUserEvent } from "@/lib/live-events";
import { mergeDeviceCadence, resolvePresenceWindows } from "@/lib/presence";
import { requestContext } from "@/lib/request";
import { heartbeatSchema } from "@/lib/validation";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    assertMethod(request, ["POST"]);
    assertContentType(request);
    const device = await authenticateDevice(request);
    const ctx = requestContext(request);

    await enforceRateLimit({
      bucket: "device-heartbeat",
      identifier: `${device.id}:${ctx.ip}`,
      ...RATE_LIMITS.deviceHeartbeat,
    });

    const input = await parseJson(request, heartbeatSchema);
    const previousSimState = device.simState;
    const cleanedSim = input.simState
      ? stripControlCharacters(input.simState, 32).toUpperCase()
      : "";
    const nextSimState = cleanedSim || null;
    const simChanged = Boolean(nextSimState && nextSimState !== previousSimState);
    const nextNetworkType = input.networkType
      ? stripControlCharacters(input.networkType, 32)
      : "";
    const nextAppVersion = input.appVersion
      ? stripControlCharacters(input.appVersion, 40)
      : "";
    const nextAndroidVersion = input.androidVersion
      ? stripControlCharacters(input.androidVersion, 40)
      : "";
    const now = Date.now();
    const cleanedFenceName =
      input.cadence?.insideGeofenceName === undefined ||
      input.cadence?.insideGeofenceName === null
        ? input.cadence?.insideGeofenceName
        : stripControlCharacters(input.cadence.insideGeofenceName, 60) || null;
    const nextConfig = input.cadence
      ? mergeDeviceCadence(
          device.config,
          { ...input.cadence, insideGeofenceName: cleanedFenceName },
          new Date(now),
        )
      : device.config;

    const [, pending, config] = await Promise.all([
      db()
        .update(devices)
        .set({
          lastSeenAt: new Date(now),
          ...(input.cadence ? { config: nextConfig } : {}),
          batteryLevel: input.batteryLevel ?? device.batteryLevel,
          isCharging: input.isCharging ?? device.isCharging,
          networkType: nextNetworkType || device.networkType,
          simState: nextSimState ?? device.simState,
          appVersion: nextAppVersion || device.appVersion,
          androidVersion: nextAndroidVersion || device.androidVersion,
          ...(input.fcmToken
            ? {
                fcmTokenEnc: encryptSecret(
                  input.fcmToken,
                  `fcm:${device.id}`,
                ),
              }
            : {}),
          updatedAt: new Date(now),
        })
        .where(eq(devices.id, device.id)),
      claimPendingCommands(device.id),
      deviceRuntimeConfig({
        ...device,
        config: nextConfig,
        simState: nextSimState ?? device.simState,
        batteryLevel: input.batteryLevel ?? device.batteryLevel,
        isCharging: input.isCharging ?? device.isCharging,
      }),
    ]);

    const offlineMinutes =
      resolvePresenceWindows(nextConfig).effectiveOfflineAlertMinutes;
    const mightHaveOfflineAlert =
      !device.lastSeenAt ||
      now - device.lastSeenAt.getTime() >= Math.max(5, offlineMinutes - 5) * 60_000;

    publishUserEvent(device.userId, { kind: "device", deviceId: device.id });

    if (mightHaveOfflineAlert || simChanged) {
      after(async () => {
        try {
          if (mightHaveOfflineAlert) {
            await markDeviceAlertResolved(device.id);
          }
          if (simChanged && nextSimState) {
            const userRows = await db()
              .select()
              .from(users)
              .where(eq(users.id, device.userId))
              .limit(1);
            const user = userRows[0];
            if (user) {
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
          // Best-effort.
        }
      });
    }

    return ok({
      commands: pending,
      config,
      serverTime: new Date().toISOString(),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
