import { describe, expect, it } from "vitest";

import { commandSchema, locationBatchSchema } from "@/lib/validation";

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
      appVersion: "0.2.0",
      androidVersion: "15",
      fcmToken: "dE_9Ab:APA91bExample_Token-1234",
    });

    expect(parsed.simState).toBe("READY");
    expect(parsed.appVersion).toBe("0.2.0");
    expect(parsed.fcmToken).toBe("dE_9Ab:APA91bExample_Token-1234");
  });

  it("supports optional lost mode message and callback number", () => {
    const parsed = commandSchema.parse({
      type: "LOST_MODE_ON",
      message: "Lost near Central Station",
      contactNumber: "+91 98765 43210",
    });
    expect(parsed.type).toBe("LOST_MODE_ON");
    expect(parsed.message).toBe("Lost near Central Station");
    expect(parsed.contactNumber).toBe("+91 98765 43210");
  });
});
