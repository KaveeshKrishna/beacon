import { Suspense } from "react";

import DeviceDetailClient from "./DeviceDetailClient";

/**
 * Prerender all three seeded demo device IDs plus a wildcard placeholder `_`
 * (matching Caddy's rewrite rule) so both direct hits and newly simulated
 * paired devices resolve cleanly in Next.js static export mode.
 */
export function generateStaticParams() {
  return [
    { id: "11111111-1111-4111-8111-111111111101" },
    { id: "11111111-1111-4111-8111-111111111102" },
    { id: "11111111-1111-4111-8111-111111111103" },
    { id: "_" },
  ];
}

export default function DevicePage() {
  return (
    <Suspense
      fallback={<div className="h-[520px] animate-pulse rounded-[12px] bg-surface" />}
    >
      <DeviceDetailClient />
    </Suspense>
  );
}
