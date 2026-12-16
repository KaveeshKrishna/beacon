import { describe, expect, it } from "vitest";

import { publishUserEvent, subscribeUserEvents } from "@/lib/live-events";
import {
  deviceStatus,
  mergeDeviceCadence,
  resolvePresenceWindows,
} from "@/lib/presence";

describe("cadence-aware presence and offline alert rules", () => {
  it("keeps 60-minute inside-geofence devices online instead of falsely stale/offline", () => {
    const config = mergeDeviceCadence(
      { offlineAlertMinutes: 45 },
      {
        effectiveIntervalMinutes: 60,
        cadenceMode: "automatic",
        insideGeofence: true,
        insideGeofenceName: "Home",
        motionState: "stationary",
      },
      "2026-12-15T12:00:00.000Z",
    );

    const windows = resolvePresenceWindows(config);
    expect(windows.expectedIntervalMinutes).toBe(60);
    expect(windows.onlineWindowMinutes).toBe(103);
    expect(windows.effectiveOfflineAlertMinutes).toBe(135);

    const now = Date.parse("2026-12-15T13:35:00.000Z"); // 95 min after check-in (flex + Doze)
    const lastSeenAt = new Date("2026-12-15T12:00:00.000Z");
    expect(deviceStatus(lastSeenAt, config, now)).toBe("online");

    const quietNow = Date.parse("2026-12-15T14:20:00.000Z"); // 140 min silent
    expect(deviceStatus(lastSeenAt, config, quietNow)).toBe("stale");
  });

  it("scales adaptive threshold cleanly for 20-minute stationary and 120-minute inside cadences", () => {
    const stationaryOutside = resolvePresenceWindows({
      offlineAlertMinutes: 45,
      effectiveIntervalMinutes: 20,
      cadenceMode: "automatic",
      insideGeofence: false,
      motionState: "stationary",
    });
    expect(stationaryOutside.onlineWindowMinutes).toBe(37);
    expect(stationaryOutside.effectiveOfflineAlertMinutes).toBe(55);

    const longInside = resolvePresenceWindows({
      offlineAlertMinutes: 45,
      effectiveIntervalMinutes: 120,
      cadenceMode: "automatic",
      insideGeofence: true,
      insideGeofenceName: "Home",
    });
    expect(longInside.onlineWindowMinutes).toBe(202);
    expect(longInside.effectiveOfflineAlertMinutes).toBe(255);
  });

  it("snaps thresholds back tightly when device leaves geofence to a 5-minute interval", () => {
    const inside = mergeDeviceCadence(
      { offlineAlertMinutes: 45 },
      {
        effectiveIntervalMinutes: 60,
        cadenceMode: "automatic",
        insideGeofence: true,
        insideGeofenceName: "Home",
      },
      "2026-12-15T12:00:00.000Z",
    );

    const outside = mergeDeviceCadence(
      inside,
      {
        effectiveIntervalMinutes: 5,
        cadenceMode: "automatic",
        insideGeofence: false,
        motionState: "moving",
      },
      "2026-12-15T12:15:00.000Z",
    );

    const windows = resolvePresenceWindows(outside);
    expect(outside.insideGeofenceName).toBeNull();
    expect(windows.expectedIntervalMinutes).toBe(5);
    expect(windows.onlineWindowMinutes).toBe(12);
    expect(windows.effectiveOfflineAlertMinutes).toBe(45);

    const lastSeen = new Date("2026-12-15T12:15:00.000Z");
    expect(deviceStatus(lastSeen, outside, lastSeen.getTime() + 10 * 60_000)).toBe(
      "online",
    );
    expect(deviceStatus(lastSeen, outside, lastSeen.getTime() + 14 * 60_000)).toBe(
      "stale",
    );
  });

  it("respects explicit fixed offlineAlertMode override", () => {
    const config = mergeDeviceCadence(
      { offlineAlertMinutes: 30, offlineAlertMode: "fixed" },
      {
        effectiveIntervalMinutes: 60,
        cadenceMode: "automatic",
        insideGeofence: true,
        insideGeofenceName: "Home",
      },
      "2026-12-15T12:00:00.000Z",
    );

    const windows = resolvePresenceWindows(config);
    expect(windows.offlineAlertMode).toBe("fixed");
    expect(windows.effectiveOfflineAlertMinutes).toBe(30);
  });
});

describe("in-memory live event bus", () => {
  it("delivers user-scoped invalidation events and cleanly unsubscribes", () => {
    const received: Array<{ kind: string; deviceId?: string }> = [];
    const unsubscribe = subscribeUserEvents("user-a", (event) => {
      received.push({ kind: event.kind, deviceId: event.deviceId });
    });

    publishUserEvent("user-b", { kind: "device", deviceId: "d0" });
    publishUserEvent("user-a", { kind: "command", deviceId: "d1" });
    unsubscribe();
    publishUserEvent("user-a", { kind: "device", deviceId: "d1" });

    expect(received).toEqual([{ kind: "command", deviceId: "d1" }]);
  });
});
