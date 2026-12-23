/**
 * Demo-only stand-in for `src/lib/env.ts` copied during `beacon-demo/build.sh`.
 * Supplies safe static defaults and matching type exports so the scratch
 * `next build` (`output: "export"`) type-checks cleanly with zero real env
 * variables or secrets.
 */
export type Env = {
  NODE_ENV: "development" | "test" | "production";
  APP_URL: string;
  DATABASE_URL: string;
  DATABASE_DRIVER?: "neon" | "postgres";
  DATABASE_POOL_MAX?: number;
  AUTH_SECRET: string;
  TRUSTED_PROXY: "vercel" | "forwarded" | "cloudflare" | "none";
  SITE_MODE: "public" | "private";
  ENCRYPTION_KEY: string;
  CRON_SECRET?: string;
  SESSION_TTL_DAYS: number;
  LOCATION_RETENTION_DAYS: number;
  AUDIT_RETENTION_DAYS: number;
  MAX_DEVICES_PER_USER: number;
  ALLOW_SIGNUPS: boolean;
  ENABLE_HIBP: boolean;
  EMAIL_PROVIDER_PRIORITY:
    | "relay_first"
    | "resend_first"
    | "relay_only"
    | "resend_only";
  EMAIL_FROM: string;
  EMAIL_REPLY_TO?: string;
  EMAIL_DEV_LOG: boolean;
  EMAIL_TIMEOUT_MS: number;
  RELAY_API_BASE_URL?: string;
  RELAY_API_KEY?: string;
  RELAY_FROM?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  FCM_PROJECT_ID?: string;
  FCM_CLIENT_EMAIL?: string;
  FCM_PRIVATE_KEY?: string;
  NEXT_PUBLIC_MAP_STYLE_LIGHT: string;
  NEXT_PUBLIC_MAP_STYLE_DARK: string;
  NEXT_PUBLIC_APK_URL?: string;
  NEXT_PUBLIC_GITHUB_URL?: string;
  BEACON_ANDROID_UPDATE_MANIFEST_URL?: string;
  BEACON_ANDROID_VERSION?: string;
  BEACON_ANDROID_APK_URL?: string;
  BEACON_ANDROID_APK_SHA256?: string;
  NEXT_PUBLIC_OPERATOR_NAME: string;
  NEXT_PUBLIC_CONTACT_EMAIL: string;
};

const DEMO_ORIGIN =
  process.env.NEXT_PUBLIC_DEMO_URL || "https://demo.beacon.example.com";

export function getEnv(): Env {
  return {
    NODE_ENV: "production",
    APP_URL: DEMO_ORIGIN,
    DATABASE_URL: "",
    AUTH_SECRET: "",
    ENCRYPTION_KEY: "",
    SITE_MODE: "public",
    ALLOW_SIGNUPS: true,
    ENABLE_HIBP: false,
    TRUSTED_PROXY: "none",
    DATABASE_DRIVER: "postgres",
    SESSION_TTL_DAYS: 14,
    LOCATION_RETENTION_DAYS: 90,
    AUDIT_RETENTION_DAYS: 365,
    MAX_DEVICES_PER_USER: 10,
    EMAIL_FROM: "Beacon Demo <alerts@beacon.invalid>",
    EMAIL_PROVIDER_PRIORITY: "relay_first",
    EMAIL_DEV_LOG: false,
    EMAIL_TIMEOUT_MS: 8000,
    NEXT_PUBLIC_MAP_STYLE_LIGHT: "https://tiles.openfreemap.org/styles/positron",
    NEXT_PUBLIC_MAP_STYLE_DARK: "https://tiles.openfreemap.org/styles/dark",
    NEXT_PUBLIC_APK_URL: process.env.NEXT_PUBLIC_APK_URL ?? "",
    NEXT_PUBLIC_GITHUB_URL: process.env.NEXT_PUBLIC_GITHUB_URL ?? "",
    NEXT_PUBLIC_OPERATOR_NAME:
      process.env.NEXT_PUBLIC_OPERATOR_NAME || "Beacon Interactive Demo",
    NEXT_PUBLIC_CONTACT_EMAIL:
      process.env.NEXT_PUBLIC_CONTACT_EMAIL || "security@beacon.invalid",
  };
}

export function isProduction(): boolean {
  return true;
}

export function secureCookies(): boolean {
  return true;
}

export function allowedOrigins(): string[] {
  return [DEMO_ORIGIN];
}

export function isSecureOrigin(): boolean {
  return true;
}

export function isDevEmailLogging(): boolean {
  return false;
}
