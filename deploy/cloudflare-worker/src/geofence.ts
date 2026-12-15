/**
 * Pure geofence evaluation mirrored from `src/lib/geo.ts` and
 * `src/lib/geofence-state.ts` so failover edge writes evaluate fences identically
 * to the main server and Android client.
 */

export const EARTH_RADIUS_M = 6_371_008.8;
export const GEOFENCE_CONFIRM_GAP_MS = 20_000;
export const GEOFENCE_PENDING_TTL_MS = 150 * 60_000;

export function toEpochMs(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function haversineMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const toRadians = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRadians(b.latitude - a.latitude);
  const dLon = toRadians(b.longitude - a.longitude);
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function accuracyLimitM(radiusM: number): number {
  return Math.max(40, Math.min(350, Math.max(1, radiusM) * 0.45));
}

export function hysteresisMarginM(radiusM: number, accuracyM: number): number {
  const radius = Math.max(1, radiusM);
  const accuracy = Number.isFinite(accuracyM) && accuracyM > 0 ? accuracyM : 2_000;
  return Math.min(Math.max(accuracy * 1.15, 30), radius * 0.35);
}

export type WorkerGeofenceState = {
  inside: boolean | null;
  pendingInside: boolean | null;
  pendingSinceMs: number | null;
  lastFixAtMs: number | null;
};

export type WorkerGeofenceDecision = {
  state: WorkerGeofenceState;
  transition: "enter" | "exit" | null;
  reason:
    | "stale"
    | "inaccurate"
    | "deadband"
    | "baseline"
    | "stable"
    | "pending"
    | "confirmed";
};

export function evaluateWorkerGeofence(
  current: WorkerGeofenceState,
  observation: {
    distanceM: number;
    accuracyM: number;
    recordedAtMs: number;
    radiusM: number;
  },
): WorkerGeofenceDecision {
  const { recordedAtMs } = observation;
  if (!Number.isFinite(recordedAtMs)) {
    return { state: current, transition: null, reason: "stale" };
  }
  if (current.lastFixAtMs !== null && recordedAtMs <= current.lastFixAtMs) {
    return { state: current, transition: null, reason: "stale" };
  }

  const withWatermark: WorkerGeofenceState = {
    ...current,
    lastFixAtMs: recordedAtMs,
  };

  const radiusM = Math.max(1, observation.radiusM);
  const accuracyM =
    Number.isFinite(observation.accuracyM) && observation.accuracyM > 0
      ? observation.accuracyM
      : 2_000;

  if (accuracyM > accuracyLimitM(radiusM)) {
    return { state: withWatermark, transition: null, reason: "inaccurate" };
  }

  const distanceM = Number.isFinite(observation.distanceM)
    ? Math.max(0, observation.distanceM)
    : Number.POSITIVE_INFINITY;
  const marginM = hysteresisMarginM(radiusM, accuracyM);

  const candidate: boolean | null =
    distanceM <= radiusM - marginM
      ? true
      : distanceM >= radiusM + marginM
        ? false
        : null;

  if (candidate === null) {
    return {
      state: { ...withWatermark, pendingInside: null, pendingSinceMs: null },
      transition: null,
      reason: "deadband",
    };
  }

  if (current.inside === null || current.lastFixAtMs === null) {
    return {
      state: {
        inside: candidate,
        pendingInside: null,
        pendingSinceMs: null,
        lastFixAtMs: recordedAtMs,
      },
      transition: null,
      reason: "baseline",
    };
  }

  if (candidate === current.inside) {
    return {
      state: { ...withWatermark, pendingInside: null, pendingSinceMs: null },
      transition: null,
      reason: "stable",
    };
  }

  if (current.pendingInside === candidate && current.pendingSinceMs !== null) {
    const elapsedMs = recordedAtMs - current.pendingSinceMs;
    if (
      elapsedMs >= GEOFENCE_CONFIRM_GAP_MS &&
      elapsedMs <= GEOFENCE_PENDING_TTL_MS
    ) {
      return {
        state: {
          inside: candidate,
          pendingInside: null,
          pendingSinceMs: null,
          lastFixAtMs: recordedAtMs,
        },
        transition: candidate ? "enter" : "exit",
        reason: "confirmed",
      };
    }

    if (elapsedMs < GEOFENCE_CONFIRM_GAP_MS) {
      return {
        state: {
          ...withWatermark,
          pendingInside: candidate,
          pendingSinceMs: current.pendingSinceMs,
        },
        transition: null,
        reason: "pending",
      };
    }
  }

  return {
    state: {
      ...withWatermark,
      pendingInside: candidate,
      pendingSinceMs: recordedAtMs,
    },
    transition: null,
    reason: "pending",
  };
}
