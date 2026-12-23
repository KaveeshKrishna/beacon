"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import {
  DeviceDetail,
  type DeviceTab,
} from "@/components/app/device/device-detail";
import { buttonClasses } from "@/components/ui/button";
import { LOCATION_RANGE_HOURS, type LocationRange } from "@/lib/constants";
import { getDeviceSnapshot } from "@/lib/demo/selectors";
import { getDemoState } from "@/lib/demo/state";

const tabValues: DeviceTab[] = [
  "overview",
  "photos",
  "geofences",
  "commands",
  "settings",
];

function extractDeviceId(pathname: string): string | null {
  const match = pathname.match(/^\/app\/devices\/([^/]+)/);
  if (!match) return null;
  const raw = decodeURIComponent(match[1]);
  if (!raw || raw === "_") return null;
  return raw;
}

export default function DeviceDetailClient() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <div className="space-y-4">
        <div className="h-16 animate-pulse rounded-[12px] bg-surface" />
        <div className="h-[460px] animate-pulse rounded-[12px] bg-surface" />
      </div>
    );
  }

  const deviceId = extractDeviceId(pathname);
  const rawRange = searchParams.get("range");
  const range: LocationRange =
    rawRange && rawRange in LOCATION_RANGE_HOURS
      ? (rawRange as LocationRange)
      : "24h";
  const rawTab = searchParams.get("tab");
  const initialTab: DeviceTab = tabValues.includes(rawTab as DeviceTab)
    ? (rawTab as DeviceTab)
    : "overview";

  const state = getDemoState();
  const snapshot = deviceId ? getDeviceSnapshot(deviceId, range) : null;

  if (!snapshot) {
    return (
      <section className="card p-6 sm:p-8">
        <h2 className="text-[15px] font-semibold">Device not found in demo session</h2>
        <p className="mt-2 max-w-[60ch] text-[12.5px] leading-5 text-muted">
          This demo device may have been unpaired or only existed before you
          refreshed the page. Choose one of the active simulated devices below.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link className={buttonClasses({ size: "sm" })} href="/app">
            Back to overview
          </Link>
        </div>
      </section>
    );
  }

  return (
    <DeviceDetail
      initial={snapshot}
      initialTab={initialTab}
      key={snapshot.summary.id}
      timezone={state.user.timezone}
    />
  );
}
