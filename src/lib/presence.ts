export type OfflineAlertMode = "adaptive" | "fixed";
export type CadenceMode = "automatic" | "fixed" | "lost";
export type MotionState = "moving" | "stationary" | "unknown";

export type DeviceConfig = {
  offlineAlertMinutes: number;
  offlineAlertMode?: OfflineAlertMode;
  effectiveIntervalMinutes?: number | null;
  cadenceMode?: CadenceMode | null;
  insideGeofence?: boolean | null;
  insideGeofenceName?: string | null;
  motionState?: MotionState | null;
  cadenceReportedAt?: string | null;
};

export type CadenceInput = {
  effectiveIntervalMinutes?: number | null;
  cadenceMode?: CadenceMode | null;
  insideGeofence?: boolean | null;
  insideGeofenceName?: string | null;
  motionState?: MotionState | null;
};

export type PresenceWindows = {
  configuredAlertMinutes: number;
  offlineAlertMode: OfflineAlertMode;
  expectedIntervalMinutes: number | null;
  onlineWindowMinutes: number;
  offlineWindowMinutes: number;
  effectiveOfflineAlertMinutes: number;
  cadenceMode: CadenceMode | null;
  insideGeofence: boolean | null;
  insideGeofenceName: string | null;
  motionState: MotionState | null;
};

const MIN_ALERT_MINUTES = 10;
const MAX_ALERT_MINUTES = 10_080;
const DEFAULT_ALERT_MINUTES = 45;
const DEFAULT_ONLINE_MINUTES = 12;
const DEFAULT_OFFLINE_MINUTES = 24 * 60;

/**
 * Computes presence and offline-alert deadlines from the device's configured
 * baseline and its latest self-reported check-in cadence.
 *
 * Inside a 60-minute home geofence, a phone reporting via WorkManager (with up
 * to 15 min flex plus Android Doze delays) stays "online" for 103 minutes and
 * avoids false "went quiet" emails until 135 minutes of silence
 * (`expected * 2 + 15`), while leaving the fence snaps thresholds back to
 * match tighter outside intervals (e.g. 5 minutes -> configured threshold).
 */
export function resolvePresenceWindows(
  config: Partial<DeviceConfig> | null | undefined,
): PresenceWindows {
  const rawConfigured =
    typeof config?.offlineAlertMinutes === "number" &&
    Number.isFinite(config.offlineAlertMinutes)
      ? Math.round(config.offlineAlertMinutes)
      : DEFAULT_ALERT_MINUTES;
  const configuredAlertMinutes = Math.min(
    MAX_ALERT_MINUTES,
    Math.max(MIN_ALERT_MINUTES, rawConfigured),
  );
  const offlineAlertMode: OfflineAlertMode =
    config?.offlineAlertMode === "fixed" ? "fixed" : "adaptive";

  const rawInterval = config?.effectiveIntervalMinutes;
  const expectedIntervalMinutes =
    typeof rawInterval === "number" &&
    Number.isFinite(rawInterval) &&
    rawInterval >= 1 &&
    rawInterval <= 1440
      ? Math.round(rawInterval)
      : null;

  if (expectedIntervalMinutes === null) {
    return {
      configuredAlertMinutes,
      offlineAlertMode,
      expectedIntervalMinutes: null,
      onlineWindowMinutes: DEFAULT_ONLINE_MINUTES,
      offlineWindowMinutes: DEFAULT_OFFLINE_MINUTES,
      effectiveOfflineAlertMinutes: configuredAlertMinutes,
      cadenceMode: config?.cadenceMode ?? null,
      insideGeofence:
        typeof config?.insideGeofence === "boolean" ? config.insideGeofence : null,
      insideGeofenceName: config?.insideGeofenceName ?? null,
      motionState: config?.motionState ?? null,
    };
  }

  const onlineWindowMinutes = Math.max(
    DEFAULT_ONLINE_MINUTES,
    Math.round(expectedIntervalMinutes * 1.65) + 4,
  );
  const offlineWindowMinutes = Math.max(
    DEFAULT_OFFLINE_MINUTES,
    expectedIntervalMinutes * 6,
  );
  const adaptiveAlertMinutes = Math.min(
    MAX_ALERT_MINUTES,
    Math.max(
      configuredAlertMinutes,
      expectedIntervalMinutes * 2 + 15,
    ),
  );

  return {
    configuredAlertMinutes,
    offlineAlertMode,
    expectedIntervalMinutes,
    onlineWindowMinutes,
    offlineWindowMinutes,
    effectiveOfflineAlertMinutes:
      offlineAlertMode === "fixed"
        ? configuredAlertMinutes
        : adaptiveAlertMinutes,
    cadenceMode: config?.cadenceMode ?? null,
    insideGeofence:
      typeof config?.insideGeofence === "boolean" ? config.insideGeofence : null,
    insideGeofenceName: config?.insideGeofenceName ?? null,
    motionState: config?.motionState ?? null,
  };
}

export function deviceStatus(
  lastSeenAt: Date | string | null | undefined,
  configOrNow?: Partial<DeviceConfig> | number | null,
  maybeNow?: number,
): "online" | "stale" | "offline" {
  const hasConfig =
    configOrNow !== null && typeof configOrNow === "object";
  const config = hasConfig ? configOrNow : undefined;
  const now =
    typeof configOrNow === "number"
      ? configOrNow
      : (maybeNow ?? Date.now());

  if (!lastSeenAt) return "offline";
  const ageMinutes = (now - new Date(lastSeenAt).getTime()) / 60_000;
  const { onlineWindowMinutes, offlineWindowMinutes } =
    resolvePresenceWindows(config);
  if (ageMinutes <= onlineWindowMinutes) return "online";
  if (ageMinutes <= offlineWindowMinutes) return "stale";
  return "offline";
}

export function mergeDeviceCadence(
  existing: Partial<DeviceConfig> | null | undefined,
  cadence: CadenceInput | null | undefined,
  reportedAt: Date | string,
): DeviceConfig {
  const base: DeviceConfig = {
    offlineAlertMinutes:
      typeof existing?.offlineAlertMinutes === "number" &&
      Number.isFinite(existing.offlineAlertMinutes)
        ? existing.offlineAlertMinutes
        : DEFAULT_ALERT_MINUTES,
    ...(existing?.offlineAlertMode
      ? { offlineAlertMode: existing.offlineAlertMode }
      : {}),
    ...(existing?.effectiveIntervalMinutes !== undefined
      ? { effectiveIntervalMinutes: existing.effectiveIntervalMinutes }
      : {}),
    ...(existing?.cadenceMode !== undefined
      ? { cadenceMode: existing.cadenceMode }
      : {}),
    ...(existing?.insideGeofence !== undefined
      ? { insideGeofence: existing.insideGeofence }
      : {}),
    ...(existing?.insideGeofenceName !== undefined
      ? { insideGeofenceName: existing.insideGeofenceName }
      : {}),
    ...(existing?.motionState !== undefined
      ? { motionState: existing.motionState }
      : {}),
    ...(existing?.cadenceReportedAt !== undefined
      ? { cadenceReportedAt: existing.cadenceReportedAt }
      : {}),
  };

  if (!cadence) return base;

  const iso =
    reportedAt instanceof Date ? reportedAt.toISOString() : reportedAt;
  const inside =
    cadence.insideGeofence !== undefined
      ? cadence.insideGeofence
      : base.insideGeofence ?? null;

  return {
    ...base,
    effectiveIntervalMinutes:
      cadence.effectiveIntervalMinutes !== undefined
        ? cadence.effectiveIntervalMinutes
        : base.effectiveIntervalMinutes ?? null,
    cadenceMode:
      cadence.cadenceMode !== undefined
        ? cadence.cadenceMode
        : base.cadenceMode ?? null,
    insideGeofence: inside,
    insideGeofenceName:
      inside === false
        ? null
        : cadence.insideGeofenceName !== undefined
          ? cadence.insideGeofenceName
          : base.insideGeofenceName ?? null,
    motionState:
      cadence.motionState !== undefined
        ? cadence.motionState
        : base.motionState ?? null,
    cadenceReportedAt: iso,
  };
}
