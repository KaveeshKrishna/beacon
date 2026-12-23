import type {
  CadenceMode,
  MotionState,
  OfflineAlertMode,
} from "@/lib/presence";
import type { EmailProviderPriority } from "@/lib/constants";

export type DemoLocation = {
  id: number;
  recordedAt: string;
  receivedAt: string;
  latitude: number;
  longitude: number;
  accuracyM: number;
  altitudeM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  batteryLevel: number | null;
  isCharging: boolean | null;
  provider: string;
  networkType: string | null;
  isMocked: boolean;
  sequence: number;
};

export type DemoGeofence = {
  id: string;
  deviceId: string;
  name: string;
  centerLat: number;
  centerLon: number;
  radiusM: number;
  notifyOnEnter: boolean;
  notifyOnExit: boolean;
  lastInside: boolean | null;
  pendingInside: boolean | null;
  pendingSince: string | null;
  lastFixAt: string | null;
  createdAt: string;
};

export type DemoCommand = {
  id: string;
  deviceId: string;
  type: string;
  status: "pending" | "delivered" | "completed" | "failed" | "expired";
  message: string | null;
  contactNumber: string | null;
  createdAt: string;
  deliveredAt: string | null;
  completedAt: string | null;
  result: Record<string, unknown> | null;
};

export type DemoPhoto = {
  id: string;
  deviceId: string;
  capturedAt: string;
  width: number;
  height: number;
  byteSize: number;
  url: string;
};

export type DemoDevice = {
  id: string;
  name: string;
  manufacturer: string;
  model: string;
  androidVersion: string;
  appVersion: string;
  status: "active" | "lost";
  trackingProfile: "low" | "balanced" | "high";
  batteryLevel: number | null;
  isCharging: boolean | null;
  networkType: string | null;
  simState: string | null;
  fallbackSmsNumber: string | null;
  pushEnabled: boolean;
  lostModeAt: string | null;
  pairedAt: string;
  lastSeenAt: string | null;
  lastLocationAt: string | null;
  offlineAlertMinutes: number;
  offlineAlertMode: OfflineAlertMode;
  effectiveIntervalMinutes: number | null;
  cadenceMode: CadenceMode | null;
  insideGeofence: boolean | null;
  insideGeofenceName: string | null;
  motionState: MotionState | null;
  simLoopPhase: number;
  locations: DemoLocation[];
  geofences: DemoGeofence[];
  commands: DemoCommand[];
  photos: DemoPhoto[];
};

export type DemoActivityEntry = {
  key: string;
  category: "security" | "account" | "device" | "geofence" | "command";
  action: string;
  occurredAt: string;
  targetType: string | null;
  targetId: string | null;
  deviceName?: string;
  geofenceName?: string;
  detail?: string;
};

export type DemoSessionRow = {
  id: string;
  current: boolean;
  device: string;
  userAgent: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  mfaVerified: boolean;
};

export type DemoMobileSessionRow = {
  id: string;
  deviceId: string;
  deviceName: string;
  device: string;
  userAgent: string;
  createdAt: string;
  lastUsedAt: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
  recoveryEligible: boolean;
};

export type DemoEmailLog = {
  id: number;
  template: string;
  provider: "relay" | "resend";
  status: "sent" | "failed";
  latencyMs: number | null;
  createdAt: string;
};

export type DemoUser = {
  id: string;
  name: string;
  email: string;
  emailVerifiedAt: string;
  timezone: string;
  createdAt: string;
  totpEnabledAt: string | null;
  emailMfaEnabled: boolean;
  recoveryCodesGeneratedAt: string | null;
  emailProviderPriority: EmailProviderPriority;
  notifyGeofence: boolean;
  notifyOffline: boolean;
  notifyLowBattery: boolean;
  notifySecurity: boolean;
};

export type DemoEvent = {
  kind: "device" | "command" | "geofence" | "photo" | "activity";
  deviceId?: string;
  at: number;
};

export type DemoState = {
  authenticated: boolean;
  mfaPending: boolean;
  pendingMfaEmail: string | null;
  user: DemoUser;
  devices: DemoDevice[];
  activity: DemoActivityEntry[];
  sessions: DemoSessionRow[];
  mobileSessions: DemoMobileSessionRow[];
  emailLogs: DemoEmailLog[];
  recoveryCodes: string[];
  pendingTotpSecret: string | null;
  nextLocationId: number;
  nextEmailLogId: number;
  nextActivityId: number;
  pairCounter: number;
  photoCounter: number;
  demoModalDismissed: boolean;
};
