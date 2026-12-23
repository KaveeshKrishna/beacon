"use client";

import { useEffect, useState } from "react";

import { ProfileForm } from "@/components/app/settings/profile-form";
import { Badge } from "@/components/ui/badge";
import { getDemoState, subscribeDemoState } from "@/lib/demo/state";
import { formatDate } from "@/lib/format";

const fallbackZones = [
  "UTC",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function timezoneOptions(current: string): string[] {
  let zones = fallbackZones;
  try {
    const supported = (
      Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
    ).supportedValuesOf?.("timeZone");
    if (supported && supported.length > 0) zones = supported;
  } catch {
    // Use fallback list.
  }
  return Array.from(new Set(["UTC", current, ...zones])).sort();
}

export default function ProfileSettingsPage() {
  const [mounted, setMounted] = useState(false);
  const [, setTick] = useState(0);

  useEffect(() => {
    setMounted(true);
    return subscribeDemoState(() => setTick((t) => t + 1));
  }, []);

  if (!mounted) {
    return <div className="h-80 animate-pulse rounded-[12px] bg-surface" />;
  }

  const { user } = getDemoState();

  return (
    <div className="space-y-4">
      <ProfileForm
        email={user.email}
        emailVerified={Boolean(user.emailVerifiedAt)}
        name={user.name}
        timezone={user.timezone}
        timezones={timezoneOptions(user.timezone)}
      />

      <section className="card">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-[12.5px] font-semibold">Account record</h2>
        </div>
        <div className="divide-y divide-line">
          <div className="flex items-center justify-between gap-3 px-4 py-2.5">
            <span className="text-[10.5px] text-muted">Account ID</span>
            <span className="mono max-w-[64%] break-all text-right text-[10px] text-ink">
              {user.id}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-2.5">
            <span className="text-[10.5px] text-muted">Created</span>
            <span className="text-[11px] text-ink">
              {formatDate(user.createdAt, user.timezone)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-2.5">
            <span className="text-[10.5px] text-muted">Second factor</span>
            <span className="flex gap-1.5">
              <Badge tone={user.totpEnabledAt ? "positive" : "neutral"}>
                Authenticator {user.totpEnabledAt ? "on" : "off"}
              </Badge>
              <Badge tone={user.emailMfaEnabled ? "positive" : "neutral"}>
                Email {user.emailMfaEnabled ? "on" : "off"}
              </Badge>
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-2.5">
            <span className="text-[10.5px] text-muted">Email provider policy</span>
            <span className="mono text-[10px] text-ink">
              {user.emailProviderPriority}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
