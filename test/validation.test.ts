import { describe, expect, it } from "vitest";

import {
  commandAckSchema,
  commandSchema,
  deviceUpdateSchema,
  heartbeatSchema,
  locationBatchSchema,
} from "@/lib/validation";

describe("device and command validation", () => {
  it("accepts coalesced heartbeat telemetry in location batches", () => {
    const parsed = locationBatchSchema.parse({
      points: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          recordedAt: "2026-12-15T06:00:00Z",
          latitude: 28.6139,
          longitude: 77.209,
          accuracyM: 18,
          batteryLevel: 84,
          isCharging: false,
          provider: "gps",
        },
      ],
      simState: "READY",
      appVersion: "0.2.1",
      androidVersion: "15",
      fcmToken: "dE_9Ab:APA91bExample_Token-1234",
      cadence: {
        effectiveIntervalMinutes: 60,
        cadenceMode: "automatic",
        insideGeofence: true,
        insideGeofenceName: "Home",
        motionState: "stationary",
      },
    });

    expect(parsed.simState).toBe("READY");
    expect(parsed.appVersion).toBe("0.2.1");
    expect(parsed.fcmToken).toBe("dE_9Ab:APA91bExample_Token-1234");
    expect(parsed.cadence?.effectiveIntervalMinutes).toBe(60);
    expect(parsed.cadence?.insideGeofenceName).toBe("Home");

    const patch = deviceUpdateSchema.parse({
      offlineAlertMode: "fixed",
      offlineAlertMinutes: 30,
    });
    expect(patch.offlineAlertMode).toBe("fixed");
  });

  it("rejects malformed or oversized fcmToken values", () => {
    expect(() =>
      heartbeatSchema.parse({
        fcmToken: "bad token with spaces <script>",
      }),
    ).toThrow();
    expect(() =>
      heartbeatSchema.parse({
        fcmToken: "a".repeat(4097),
      }),
    ).toThrow();
    expect(() =>
      heartbeatSchema.parse({
        batteryLevel: 50.5,
      }),
    ).toThrow();
  });

  it("supports optional lost mode message and callback number with digit checks", () => {
    const parsed = commandSchema.parse({
      type: "LOST_MODE_ON",
      message: "Lost near Central Station",
      contactNumber: "+91 98765 43210",
    });
    expect(parsed.type).toBe("LOST_MODE_ON");
    expect(parsed.message).toBe("Lost near Central Station");
    expect(parsed.contactNumber).toBe("+91 98765 43210");

    expect(() =>
      commandSchema.parse({
        type: "LOST_MODE_ON",
        contactNumber: "-----",
      }),
    ).toThrow();
    expect(() =>
      commandSchema.parse({
        type: "LOST_MODE_ON",
        contactNumber: "tel:*21#",
      }),
    ).toThrow();
    expect(() =>
      commandSchema.parse({
        type: "MESSAGE",
      }),
    ).toThrow();
  });

  it("enforces commandAckSchema status and plain object result", () => {
    expect(
      commandAckSchema.parse({
        commandId: "00000000-0000-4000-8000-000000000001",
        status: "completed",
        result: { message: "Locked" },
      }).status,
    ).toBe("completed");

    expect(() =>
      commandAckSchema.parse({
        commandId: "00000000-0000-4000-8000-000000000001",
        status: "unknown",
      }),
    ).toThrow();

    expect(() =>
      commandAckSchema.parse({
        commandId: "00000000-0000-4000-8000-000000000001",
        status: "completed",
        result: ["not", "an", "object"],
      }),
    ).toThrow();
  });
});
