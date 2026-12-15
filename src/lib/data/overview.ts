import "server-only";

import { getAccountStats, listActivity, type ActivityEntry } from "@/lib/data/activity";
import {
  getDeviceSnapshot,
  listDeviceSummaries,
  type DeviceSummary,
  type GeofenceDto,
  type LocationDto,
} from "@/lib/data/devices";

export type OverviewPayload = {
  devices: DeviceSummary[];
  stats: {
    locations24h: number;
    geofenceCount: number;
    pendingCommands: number;
  };
  activity: ActivityEntry[];
  selectedId: string | null;
  points: LocationDto[];
  geofences: GeofenceDto[];
};

export async function getOverviewPayload(userId: string): Promise<OverviewPayload> {
  const [devices, stats, activity] = await Promise.all([
    listDeviceSummaries(userId),
    getAccountStats(userId),
    listActivity(userId, 6),
  ]);

  const selected =
    devices.find((device) => device.status === "lost") ??
    devices.find((device) => device.presence === "online") ??
    devices[0] ??
    null;

  const snapshot = selected
    ? await getDeviceSnapshot(userId, selected.id, "24h")
    : null;

  return {
    devices,
    stats,
    activity,
    selectedId: selected?.id ?? null,
    points: snapshot?.points ?? [],
    geofences: snapshot?.geofences ?? [],
  };
}
