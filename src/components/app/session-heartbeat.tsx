"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import { ApiClientError, apiFetch } from "@/lib/client-api";

const HEARTBEAT_MS = 45_000;
const MIN_CHECK_GAP_MS = 10_000;

/**
 * Detects a browser session that was revoked from another tab or a different
 * device. Pauses background ticks while the tab is hidden so idle browser tabs
 * do not consume server or database resources.
 */
export function SessionHeartbeat() {
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    let stopped = false;
    let inFlight = false;
    let lastCheckedAt = 0;

    async function check(force = false) {
      if (stopped || inFlight) return;
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (!force && now - lastCheckedAt < MIN_CHECK_GAP_MS) return;

      inFlight = true;
      lastCheckedAt = now;
      try {
        await apiFetch<{ sessionId: string; expiresAt: string }>(
          "/api/auth/session",
        );
      } catch (error) {
        if (stopped) return;
        if (error instanceof ApiClientError && error.status === 401) {
          const currentPath = pathnameRef.current;
          const next = currentPath
            ? `?next=${encodeURIComponent(currentPath)}`
            : "";
          const separator = next ? "&" : "?";
          router.replace(`/login${next}${separator}reason=session-ended`);
          router.refresh();
        }
      } finally {
        inFlight = false;
      }
    }

    function onVisible() {
      if (document.visibilityState === "visible") void check(false);
    }

    void check(true);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void check(false);
    }, HEARTBEAT_MS);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router]);

  return null;
}
