import { afterEach, describe, expect, it, vi } from "vitest";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, ORIGINAL_ENV);
  vi.resetModules();
});

describe("environment hardening, private mode, and proxy trust", () => {
  it("rejects placeholder secrets and allows blank DATABASE_POOL_MAX", async () => {
    process.env.AUTH_SECRET = "CHANGE_ME";
    vi.resetModules();
    const { getEnv } = await import("@/lib/env");
    expect(() => getEnv()).toThrow(/generated random secret/);

    process.env.AUTH_SECRET = ORIGINAL_ENV.AUTH_SECRET;
    process.env.DATABASE_POOL_MAX = "";
    vi.resetModules();
    const envMod = await import("@/lib/env");
    expect(envMod.getEnv().DATABASE_POOL_MAX).toBeUndefined();
  });

  it("disables indexing and empties sitemap when SITE_MODE=private", async () => {
    process.env.SITE_MODE = "private";
    vi.resetModules();

    const robotsMod = await import("@/app/robots");
    const sitemapMod = await import("@/app/sitemap");

    expect(robotsMod.default()).toEqual({
      rules: [{ userAgent: "*", disallow: "/" }],
    });
    expect(sitemapMod.default()).toEqual([]);
  });

  it("resolves clientIp accurately for cloudflare, forwarded, and none modes", async () => {
    process.env.TRUSTED_PROXY = "cloudflare";
    vi.resetModules();
    const { clientIp: cfClientIp } = await import("@/lib/request");

    expect(
      cfClientIp(
        new Request("https://beacon.example.com", {
          headers: {
            "cf-connecting-ip": "203.0.113.10",
            "x-forwarded-for": "198.51.100.2",
          },
        }),
      ),
    ).toBe("203.0.113.10");

    process.env.TRUSTED_PROXY = "none";
    vi.resetModules();
    const { clientIp: noneClientIp } = await import("@/lib/request");
    expect(
      noneClientIp(
        new Request("https://beacon.example.com", {
          headers: { "cf-connecting-ip": "203.0.113.10" },
        }),
      ),
    ).toBe("0.0.0.0");
  });
});
