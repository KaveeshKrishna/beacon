"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { ActivityList } from "@/components/app/activity-list";
import { useSubscribeLiveEvents } from "@/components/app/live-app-provider";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/cn";
import type { ActivityEntry } from "@/lib/data/activity";

const filters = [
  { value: "all", label: "Everything" },
  { value: "security", label: "Security" },
  { value: "devices", label: "Devices" },
  { value: "geofences", label: "Geofences" },
  { value: "commands", label: "Commands" },
] as const;

export type ActivityFilter = (typeof filters)[number]["value"];

export function LiveActivity({
  initialEntries,
  initialFilter,
  timezone,
}: {
  initialEntries: ActivityEntry[];
  initialFilter: ActivityFilter;
  timezone: string;
}) {
  const [entries, setEntries] = useState<ActivityEntry[]>(initialEntries);
  const inFlightRef = useRef(false);
  const debounceRef = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    if (inFlightRef.current || document.visibilityState === "hidden") return;
    inFlightRef.current = true;
    try {
      const data = await apiFetch<{ entries: ActivityEntry[] }>("/api/activity");
      setEntries(data.entries);
    } catch {
      // Retry on next event or tick.
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useSubscribeLiveEvents(() => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
    }
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      void refresh();
    }, 300);
  });

  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === "visible") void refresh();
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 30_000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
      }
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refresh]);

  const filtered = entries.filter((entry) => {
    if (initialFilter === "all") return true;
    if (initialFilter === "security")
      return entry.category === "security" || entry.category === "account";
    if (initialFilter === "devices") return entry.category === "device";
    if (initialFilter === "geofences") return entry.category === "geofence";
    if (initialFilter === "commands") return entry.category === "command";
    return true;
  });

  return (
    <>
      <div className="flex flex-wrap items-center gap-1 border-b border-line pb-2">
        {filters.map((item) => (
          <Link
            className={cn(
              "rounded-[6px] px-2.5 py-1.5 text-[11.5px] font-medium transition-colors",
              initialFilter === item.value
                ? "bg-surface-2 text-ink"
                : "text-muted hover:bg-surface-2/60 hover:text-ink",
            )}
            href={
              item.value === "all"
                ? "/app/activity"
                : `/app/activity?filter=${item.value}`
            }
            key={item.value}
          >
            {item.label}
          </Link>
        ))}
        <span className="mono ml-auto text-[10px] text-faint">
          {filtered.length} event{filtered.length === 1 ? "" : "s"}
        </span>
      </div>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div>
            <h2 className="text-[12.5px] font-semibold">Recorded events</h2>
            <p className="mt-0.5 text-[10.5px] text-faint">
              Newest first. IP addresses are stored only as keyed hashes.
            </p>
          </div>
          <span className="mono text-[9.5px] uppercase tracking-[0.1em] text-faint">
            Retained 365 days
          </span>
        </div>
        <ActivityList entries={filtered} showDate timezone={timezone} />
      </section>
    </>
  );
}
