"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { LiveActivity, type ActivityFilter } from "@/components/app/live-activity";
import { PageHeader } from "@/components/app/page-header";
import { buttonClasses } from "@/components/ui/button";
import { getDemoState } from "@/lib/demo/state";

const validFilters: ReadonlySet<string> = new Set([
  "all",
  "security",
  "devices",
  "geofences",
  "commands",
]);

function ActivityInner() {
  const searchParams = useSearchParams();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <div className="h-80 animate-pulse rounded-[12px] bg-surface" />;
  }

  const state = getDemoState();
  const rawFilter = searchParams.get("filter");
  const filter: ActivityFilter =
    rawFilter && validFilters.has(rawFilter)
      ? (rawFilter as ActivityFilter)
      : "all";

  return (
    <LiveActivity
      initialEntries={state.activity.slice(0, 140)}
      initialFilter={filter}
      timezone={state.user.timezone}
    />
  );
}

export default function ActivityPage() {
  return (
    <div className="space-y-5">
      <PageHeader
        actions={
          <Link
            className={buttonClasses({ variant: "secondary", size: "md" })}
            href="/app/settings/data"
          >
            Export data
          </Link>
        }
        description="Sign-ins, security changes, pairing, geofence transitions and remote commands. Times are shown in your account timezone."
        eyebrow="Audit trail"
        title="Activity"
      />

      <Suspense
        fallback={<div className="h-80 animate-pulse rounded-[12px] bg-surface" />}
      >
        <ActivityInner />
      </Suspense>

      <p className="max-w-[72ch] text-[10.5px] leading-4 text-faint">
        Geo-fence events are recorded when a fix crosses a boundary, even if the
        corresponding email was suppressed by your notification settings. Command
        entries show the server-side queue state; execution results appear when
        the device acknowledges them.
      </p>
    </div>
  );
}
