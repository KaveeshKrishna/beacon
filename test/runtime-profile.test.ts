import { describe, expect, it } from "vitest";

import { getEnv } from "@/lib/env";
import { computeRuntimeProfile } from "@/lib/runtime-profile";

describe("runtime profile auto-tuning", () => {
  it("selects constrained settings on 512 MiB or single-core nodes", () => {
    const profile = computeRuntimeProfile({
      hostMemoryBytes: 512 * 1024 * 1024,
      cpuCount: 1,
    });
    expect(profile.tier).toBe("constrained");
    expect(profile.recommendedPoolMax).toBe(3);
    expect(profile.recommendedNodeHeapMb).toBe(192);
  });

  it("selects compact settings for a 3.2 GiB low-power VPS", () => {
    const profile = computeRuntimeProfile({
      hostMemoryBytes: 3_300 * 1024 * 1024,
      cpuCount: 4,
    });
    expect(profile.tier).toBe("compact");
    expect(profile.recommendedPoolMax).toBe(5);
    expect(profile.recommendedNodeHeapMb).toBe(256);
  });

  it("respects container cgroup memory limits tighter than host RAM", () => {
    const profile = computeRuntimeProfile({
      hostMemoryBytes: 16 * 1024 * 1024 * 1024,
      cgroupMemoryBytes: 384 * 1024 * 1024,
      cpuCount: 8,
    });
    expect(profile.effectiveMemoryMb).toBe(384);
    expect(profile.tier).toBe("constrained");
    expect(profile.recommendedPoolMax).toBe(3);
  });

  it("scales pool and heap for larger self-hosted nodes", () => {
    const standard = computeRuntimeProfile({
      hostMemoryBytes: 8 * 1024 * 1024 * 1024,
      cpuCount: 6,
    });
    expect(standard.tier).toBe("standard");
    expect(standard.recommendedPoolMax).toBe(8);

    const performance = computeRuntimeProfile({
      hostMemoryBytes: 16 * 1024 * 1024 * 1024,
      cpuCount: 8,
    });
    expect(performance.tier).toBe("performance");
    expect(performance.recommendedPoolMax).toBe(10);
  });

  it("defaults SITE_MODE to public when omitted", () => {
    expect(getEnv().SITE_MODE).toBe("public");
  });
});
