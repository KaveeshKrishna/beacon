import type { NextConfig } from "next";

const securityHeaders = [
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value:
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
  { key: "X-DNS-Prefetch-Control", value: "off" },
];

const isDemoBuild = process.env.NEXT_PUBLIC_DEMO_MODE === "1";

const nextConfig: NextConfig = {
  output: isDemoBuild ? "export" : "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  ...(isDemoBuild ? { images: { unoptimized: true } } : {}),
  serverExternalPackages: [
    "hash-wasm",
    "@neondatabase/serverless",
    "postgres",
  ],
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  ...(isDemoBuild
    ? {}
    : {
        async headers() {
          return [
            {
              source: "/(.*)",
              headers: securityHeaders,
            },
            {
              source: "/downloads/:path*",
              headers: [
                { key: "Content-Disposition", value: "attachment" },
                { key: "X-Content-Type-Options", value: "nosniff" },
              ],
            },
          ];
        },
      }),
};

export default nextConfig;
