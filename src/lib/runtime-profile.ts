import "server-only";

import { readFileSync } from "node:fs";
import os from "node:os";

export type RuntimeTier = "constrained" | "compact" | "standard" | "performance";

export type RuntimeProfile = {
  tier: RuntimeTier;
  cpuCount: number;
  hostMemoryMb: number;
  effectiveMemoryMb: number;
  recommendedPoolMax: number;
  recommendedNodeHeapMb: number;
};

/**
 * Pure sizing logic so host/cgroup specs map deterministically to pool and
 * memory budgets. Can be unit-tested without reading host cgroup files.
 */
export function computeRuntimeProfile(input: {
  hostMemoryBytes: number;
  cgroupMemoryBytes?: number | null;
  cpuCount: number;
}): RuntimeProfile {
  const cpus = Math.max(1, Math.floor(input.cpuCount || 1));
  const hostMb = Math.max(256, Math.round(input.hostMemoryBytes / (1024 * 1024)));
  const cgroupMb =
    input.cgroupMemoryBytes &&
    Number.isFinite(input.cgroupMemoryBytes) &&
    input.cgroupMemoryBytes > 0 &&
    input.cgroupMemoryBytes < input.hostMemoryBytes
      ? Math.max(128, Math.round(input.cgroupMemoryBytes / (1024 * 1024)))
      : hostMb;
  const effectiveMemoryMb = Math.min(hostMb, cgroupMb);

  if (effectiveMemoryMb <= 768 || cpus <= 1) {
    return {
      tier: "constrained",
      cpuCount: cpus,
      hostMemoryMb: hostMb,
      effectiveMemoryMb,
      recommendedPoolMax: 3,
      recommendedNodeHeapMb: 192,
    };
  }

  if (effectiveMemoryMb <= 3_800 || cpus <= 4) {
    return {
      tier: "compact",
      cpuCount: cpus,
      hostMemoryMb: hostMb,
      effectiveMemoryMb,
      recommendedPoolMax: 5,
      recommendedNodeHeapMb: 256,
    };
  }

  if (effectiveMemoryMb <= 8_192) {
    return {
      tier: "standard",
      cpuCount: cpus,
      hostMemoryMb: hostMb,
      effectiveMemoryMb,
      recommendedPoolMax: 8,
      recommendedNodeHeapMb: 512,
    };
  }

  return {
    tier: "performance",
    cpuCount: cpus,
    hostMemoryMb: hostMb,
    effectiveMemoryMb,
    recommendedPoolMax: 10,
    recommendedNodeHeapMb: 1024,
  };
}

function readCgroupMemoryLimitBytes(): number | null {
  for (const path of [
    "/sys/fs/cgroup/memory.max",
    "/sys/fs/cgroup/memory/memory.limit_in_bytes",
  ]) {
    try {
      const raw = readFileSync(path, "utf8").trim();
      if (!raw || raw === "max") continue;
      const parsed = Number(raw);
      // cgroup v1 uses a huge sentinel (~9e18) when unlimited.
      if (Number.isFinite(parsed) && parsed > 0 && parsed < 1e15) {
        return parsed;
      }
    } catch {
      // File absent outside Linux or cgroup-restricted containers.
    }
  }
  return null;
}

let cachedProfile: RuntimeProfile | null = null;

export function getRuntimeProfile(): RuntimeProfile {
  if (cachedProfile) return cachedProfile;
  cachedProfile = computeRuntimeProfile({
    hostMemoryBytes: os.totalmem(),
    cgroupMemoryBytes: readCgroupMemoryLimitBytes(),
    cpuCount: os.cpus().length,
  });
  return cachedProfile;
}
