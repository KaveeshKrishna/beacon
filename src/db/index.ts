import "server-only";

import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { getEnv, type Env } from "@/lib/env";
import { getRuntimeProfile } from "@/lib/runtime-profile";
import * as schema from "@/db/schema";

/**
 * Both drivers expose the same query-builder surface used by the app. The base
 * `PgDatabase` type keeps callers independent of which transport is active.
 */
export type Db = PgDatabase<never, typeof schema>;

let instance: Db | null = null;

function resolveDriver(env: Env): "neon" | "postgres" {
  if (env.DATABASE_DRIVER) return env.DATABASE_DRIVER;
  // Neon's serverless HTTP driver is the lowest-latency option on Vercel.
  // Everything else (a local PostgreSQL, a managed Postgres, PgBouncer) uses
  // the standard wire protocol. Neon also accepts that protocol, so an
  // explicit DATABASE_DRIVER always wins.
  try {
    return new URL(env.DATABASE_URL).hostname.endsWith(".neon.tech")
      ? "neon"
      : "postgres";
  } catch {
    return "postgres";
  }
}

function createDb(): Db {
  const env = getEnv();

  if (resolveDriver(env) === "neon") {
    const sql = neon(env.DATABASE_URL);
    return drizzleNeon(sql, { schema }) as unknown as Db;
  }

  const profile = getRuntimeProfile();
  const poolMax = env.DATABASE_POOL_MAX ?? profile.recommendedPoolMax;

  const sql = postgres(env.DATABASE_URL, {
    max: poolMax,
    idle_timeout: 20,
    connect_timeout: 15,
    // Works behind PgBouncer in transaction mode as well as against a direct
    // PostgreSQL connection. Beacon does not use prepared statements across
    // requests, so the small performance cost is irrelevant here.
    prepare: false,
  });
  return drizzlePostgres(sql, { schema }) as unknown as Db;
}

/**
 * Lazily constructs the database client so that `next build` can run without
 * a live database connection. Queries still fail loudly if the URL is wrong.
 */
export function db(): Db {
  if (!instance) instance = createDb();
  return instance;
}

export { schema };
