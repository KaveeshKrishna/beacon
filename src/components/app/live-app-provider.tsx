"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import type { SidebarDevice } from "@/components/app/sidebar-nav";
import { apiFetch } from "@/lib/client-api";

export type LiveEvent = {
  kind: "device" | "command" | "geofence" | "photo" | "activity";
  deviceId?: string;
  at: number;
};

type LiveListener = (event: LiveEvent) => void;

type LiveAppContextValue = {
  devices: SidebarDevice[];
  sseConnected: boolean;
  refreshDevices: () => Promise<void>;
  subscribe: (listener: LiveListener) => () => void;
};

const LiveAppContext = createContext<LiveAppContextValue | null>(null);

export function LiveAppProvider({
  initialDevices,
  children,
}: {
  initialDevices: SidebarDevice[];
  children: React.ReactNode;
}) {
  const [devices, setDevices] = useState<SidebarDevice[]>(initialDevices);
  const [sseConnected, setSseConnected] = useState(false);
  const listenersRef = useRef<Set<LiveListener>>(new Set());
  const inFlightRef = useRef(false);

  useEffect(() => {
    setDevices(initialDevices);
  }, [initialDevices]);

  const refreshDevices = useCallback(async () => {
    if (inFlightRef.current || document.visibilityState === "hidden") return;
    inFlightRef.current = true;
    try {
      const data = await apiFetch<{
        devices: Array<{
          id: string;
          name: string;
          presence: "online" | "stale" | "offline";
          status: "active" | "lost";
        }>;
      }>("/api/devices");
      setDevices(
        data.devices.map((device) => ({
          id: device.id,
          name: device.name,
          presence: device.presence,
          status: device.status,
        })),
      );
    } catch {
      // Transient network errors retry on the next tick or event.
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  const subscribe = useCallback((listener: LiveListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    let source: EventSource | null = null;
    let hiddenSince: number | null = null;

    function dispatch(event: LiveEvent) {
      if (event.kind === "device" || event.kind === "command") {
        void refreshDevices();
      }
      for (const listener of [...listenersRef.current]) {
        try {
          listener(event);
        } catch {
          // Ignore individual listener errors.
        }
      }
    }

    function closeStream() {
      if (source) {
        source.close();
        source = null;
      }
      setSseConnected(false);
    }

    function openStream() {
      if (document.visibilityState === "hidden" || source) return;
      if (typeof EventSource === "undefined") return;

      const next = new EventSource("/api/events");
      source = next;

      next.addEventListener("ready", () => {
        setSseConnected(true);
      });

      next.addEventListener("update", (raw) => {
        try {
          const parsed = JSON.parse(raw.data) as LiveEvent;
          dispatch(parsed);
        } catch {
          // Ignore malformed SSE frames.
        }
      });

      next.onerror = () => {
        setSseConnected(false);
      };
    }

    function onVisibilityChange() {
      if (document.visibilityState === "hidden") {
        hiddenSince = Date.now();
        closeStream();
      } else {
        openStream();
        if (hiddenSince !== null && Date.now() - hiddenSince > 5_000) {
          void refreshDevices();
        }
        hiddenSince = null;
      }
    }

    function onFocus() {
      if (document.visibilityState === "visible") {
        void refreshDevices();
      }
    }

    openStream();
    const fallbackTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshDevices();
      }
    }, 30_000);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onFocus);

    return () => {
      window.clearInterval(fallbackTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onFocus);
      closeStream();
    };
  }, [refreshDevices]);

  return (
    <LiveAppContext.Provider
      value={{ devices, sseConnected, refreshDevices, subscribe }}
    >
      {children}
    </LiveAppContext.Provider>
  );
}

export function useLiveDevices(fallback?: SidebarDevice[]): SidebarDevice[] {
  const ctx = useContext(LiveAppContext);
  return ctx?.devices ?? fallback ?? [];
}

export function useRefreshLiveDevices(): () => Promise<void> {
  const ctx = useContext(LiveAppContext);
  return useCallback(async () => {
    await ctx?.refreshDevices();
  }, [ctx]);
}

export function useSubscribeLiveEvents(listener: LiveListener): void {
  const ctx = useContext(LiveAppContext);
  const listenerRef = useRef(listener);

  useEffect(() => {
    listenerRef.current = listener;
  }, [listener]);

  useEffect(() => {
    if (!ctx) return;
    return ctx.subscribe((event) => {
      listenerRef.current(event);
    });
  }, [ctx]);
}
