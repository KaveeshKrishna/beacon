/**
 * Pure geofence state evaluation.
 *
 * The phone and the server use the same rules so the cached fence state on the
 * device cannot disagree with the state that produces alerts. Keeping this
 * module free of database and framework imports makes every rule unit-testable.
 *
 * A phone sitting indoors can receive noisy Wi-Fi or cell-tower fixes that jump
 * hundreds of metres with optimistic reported accuracy. To eliminate false
 * enter/exit alerts while still noticing real departures quickly:
 *
 * 1. reject fixes too inaccurate for the fence radius,
 * 2. apply a 95%-confidence hysteresis margin around the boundary,
 * 3. require two consecutive consistent readings separated by at least
 *    GEOFENCE_CONFIRM_GAP_MS (no single-fix deep bypass), and
 * 4. expire stale pending candidates after GEOFENCE_PENDING_TTL_MS.
 */

export const GEOFENCE_CONFIRM_READINGS = 2;
export const GEOFENCE_CONFIRM_GAP_MS = 20_000;
export const GEOFENCE_PENDING_TTL_MS = 150 * 60_000;

/** Accuracy worse than this cannot move a fence of the given radius. */
export function accuracyLimitM(radiusM: number): number {
  return Math.max(40, Math.min(350, Math.max(1, radiusM) * 0.45));
}

/**
 * The deadband around the radius. Android's reported accuracy is ~68% (1-sigma),
 * so scaling by 1.15 keeps routine indoor drift inside the deadband while
 * capping at 35% of the radius so small fences remain usable.
 */
export function hysteresisMarginM(radiusM: number, accuracyM: number): number {
  const radius = Math.max(1, radiusM);
  const accuracy = Number.isFinite(accuracyM) && accuracyM > 0 ? accuracyM : 2_000;
  return Math.min(Math.max(accuracy * 1.15, 30), radius * 0.35);
}

export type GeofenceStateSnapshot = {
  inside: boolean | null;
  pendingInside: boolean | null;
  pendingSince: Date | null;
  lastFixAt: Date | null;
};

export type GeofenceObservation = {
  distanceM: number;
  accuracyM: number;
  recordedAt: Date;
  radiusM: number;
};

export type GeofenceTransition = "enter" | "exit" | null;

export type GeofenceDecisionReason =
  | "stale"
  | "inaccurate"
  | "deadband"
  | "baseline"
  | "stable"
  | "pending"
  | "confirmed";

export type GeofenceDecision = {
  state: GeofenceStateSnapshot;
  transition: GeofenceTransition;
  reason: GeofenceDecisionReason;
};

function unchanged(
  state: GeofenceStateSnapshot,
  reason: GeofenceDecisionReason,
): GeofenceDecision {
  return { state, transition: null, reason };
}

/**
 * Evaluates one fix against one fence.
 *
 * `lastFixAt` is a monotonic watermark. A point that is not newer than the
 * watermark is ignored, which makes retried batches idempotent and stops a
 * late-arriving offline point from reversing newer state. The watermark still
 * advances for inaccurate fixes so an older queued point cannot be accepted
 * afterwards.
 */
export function evaluateGeofenceState(
  current: GeofenceStateSnapshot,
  observation: GeofenceObservation,
): GeofenceDecision {
  const recordedAt = observation.recordedAt;
  if (!(recordedAt instanceof Date) || !Number.isFinite(recordedAt.getTime())) {
    return unchanged(current, "stale");
  }

  if (current.lastFixAt && recordedAt.getTime() <= current.lastFixAt.getTime()) {
    return unchanged(current, "stale");
  }

  const withWatermark: GeofenceStateSnapshot = {
    ...current,
    lastFixAt: recordedAt,
  };

  const radiusM = Math.max(1, observation.radiusM);
  const accuracyM =
    Number.isFinite(observation.accuracyM) && observation.accuracyM > 0
      ? observation.accuracyM
      : 2_000;

  if (accuracyM > accuracyLimitM(radiusM)) {
    // The fix cannot be trusted to identify the side of this fence. Keep the
    // confirmed and pending state, but remember the watermark.
    return unchanged(withWatermark, "inaccurate");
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
    // Ambiguous edge reading. Keep the confirmed state and drop a half-
    // confirmed candidate rather than letting it age into an alert.
    return {
      state: { ...withWatermark, pendingInside: null, pendingSince: null },
      transition: null,
      reason: "deadband",
    };
  }

  if (current.inside === null || current.lastFixAt === null) {
    // First observation for a new fence, or the first observation after this
    // rule set was deployed. Establish the baseline without an alert so an
    // upgrade cannot itself look like a crossing.
    return {
      state: {
        inside: candidate,
        pendingInside: null,
        pendingSince: null,
        lastFixAt: recordedAt,
      },
      transition: null,
      reason: "baseline",
    };
  }

  if (candidate === current.inside) {
    return {
      state: { ...withWatermark, pendingInside: null, pendingSince: null },
      transition: null,
      reason: "stable",
    };
  }

  if (current.pendingInside === candidate && current.pendingSince) {
    const elapsedMs = recordedAt.getTime() - current.pendingSince.getTime();
    if (elapsedMs >= GEOFENCE_CONFIRM_GAP_MS && elapsedMs <= GEOFENCE_PENDING_TTL_MS) {
      // Two consistent readings separated by at least the confirmation gap
      // confirm the crossing without allowing single-fix glitches or rapid
      // dual-provider bursts to misfire.
      return {
        state: {
          inside: candidate,
          pendingInside: null,
          pendingSince: null,
          lastFixAt: recordedAt,
        },
        transition: candidate ? "enter" : "exit",
        reason: "confirmed",
      };
    }

    if (elapsedMs < GEOFENCE_CONFIRM_GAP_MS) {
      // Preserve pendingSince so a genuine verification fix after the gap
      // still confirms on schedule.
      return {
        state: {
          ...withWatermark,
          pendingInside: candidate,
          pendingSince: current.pendingSince,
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
      pendingSince: recordedAt,
    },
    transition: null,
    reason: "pending",
  };
}
