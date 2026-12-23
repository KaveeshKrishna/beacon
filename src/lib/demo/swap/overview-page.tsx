"use client";

import { useEffect, useState } from "react";

import { LiveOverview } from "@/components/app/live-overview";
import { getOverviewPayload } from "@/lib/demo/selectors";
import { getDemoState } from "@/lib/demo/state";

export default function OverviewPage() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <div className="space-y-4">
        <div className="h-20 animate-pulse rounded-[12px] bg-surface" />
        <div className="h-[440px] animate-pulse rounded-[12px] bg-surface" />
      </div>
    );
  }

  const state = getDemoState();
  const initial = getOverviewPayload();

  return <LiveOverview initial={initial} timezone={state.user.timezone} />;
}
