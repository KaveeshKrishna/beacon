import { after } from "next/server";
import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { devices } from "@/db/schema";
import { assertMethod, errorResponse, ok } from "@/lib/api";
import { authenticateDevice } from "@/lib/auth/device";
import { RATE_LIMITS } from "@/lib/constants";
import {
  claimPendingCommands,
  deviceRuntimeConfig,
} from "@/lib/device/payload";
import { markDeviceAlertResolved } from "@/lib/notifications";
import { resolvePresenceWindows } from "@/lib/presence";
import { enforceRateLimit } from "@/lib/rate-limit";
import { requestContext } from "@/lib/request";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    assertMethod(request, ["GET"]);
    const device = await authenticateDevice(request);
    const ctx = requestContext(request);

    await enforceRateLimit({
      bucket: "device-commands",
      identifier: `${device.id}:${ctx.ip}`,
      ...RATE_LIMITS.deviceHeartbeat,
    });

    const now = Date.now();
    const [, pending, config] = await Promise.all([
      db()
        .update(devices)
        .set({ lastSeenAt: new Date(now), updatedAt: new Date(now) })
        .where(eq(devices.id, device.id)),
      claimPendingCommands(device.id),
      deviceRuntimeConfig(device),
    ]);

    const offlineMinutes =
      resolvePresenceWindows(device.config).effectiveOfflineAlertMinutes;
    const mightHaveOfflineAlert =
      !device.lastSeenAt ||
      now - device.lastSeenAt.getTime() >= Math.max(5, offlineMinutes - 5) * 60_000;

    if (mightHaveOfflineAlert) {
      after(async () => {
        try {
          await markDeviceAlertResolved(device.id);
        } catch {
          // Best-effort.
        }
      });
    }

    return ok({
      commands: pending,
      config,
      serverTime: new Date(now).toISOString(),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
