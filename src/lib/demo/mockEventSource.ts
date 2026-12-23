import { subscribeDemoEvents } from "./state";
import type { DemoEvent } from "./types";

let installed = false;

/**
 * Lightweight EventSource replacement for `/api/events`. Prevents any SSE
 * request from leaving the browser while preserving real-time updates across
 * Beacon's Overview, Sidebar, Device Detail, Activity, and Pairing views.
 */
class DemoEventSource {
  readonly url: string;
  readonly readyState = 1;
  onopen: ((ev: Event) => unknown) | null = null;
  onmessage: ((ev: MessageEvent) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;

  private listeners = new Map<string, Set<(ev: Event) => void>>();
  private unsubscribe: (() => void) | null = null;
  private readyTimer: number | null = null;

  constructor(url: string | URL) {
    this.url = String(url);
    this.readyTimer = window.setTimeout(() => {
      this.dispatch("ready", new MessageEvent("ready", { data: "{}" }));
      if (typeof this.onopen === "function") {
        this.onopen(new Event("open"));
      }
    }, 60);

    this.unsubscribe = subscribeDemoEvents((event: DemoEvent) => {
      this.dispatch(
        "update",
        new MessageEvent("update", { data: JSON.stringify(event) }),
      );
    });
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    const fn =
      typeof listener === "function"
        ? listener
        : (ev: Event) => listener.handleEvent(ev);
    let bucket = this.listeners.get(type);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(type, bucket);
    }
    bucket.add(fn);
  }

  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
  ): void {
    const bucket = this.listeners.get(type);
    if (!bucket || typeof listener !== "function") return;
    bucket.delete(listener);
  }

  close(): void {
    if (this.readyTimer !== null) {
      window.clearTimeout(this.readyTimer);
      this.readyTimer = null;
    }
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this.listeners.clear();
  }

  private dispatch(type: string, ev: Event): void {
    const bucket = this.listeners.get(type);
    if (!bucket) return;
    for (const fn of [...bucket]) {
      try {
        fn(ev);
      } catch {
        bucket.delete(fn);
      }
    }
  }
}

export function installDemoEventSource(): void {
  if (typeof window === "undefined" || installed) return;
  installed = true;
  const NativeEventSource = window.EventSource;

  const Patched = function (
    url: string | URL,
    eventSourceInitDict?: EventSourceInit,
  ) {
    const parsed = new URL(String(url), window.location.origin);
    if (
      parsed.origin === window.location.origin &&
      parsed.pathname === "/api/events"
    ) {
      return new DemoEventSource(url) as unknown as EventSource;
    }
    return new NativeEventSource(url, eventSourceInitDict);
  } as unknown as typeof EventSource;

  Object.defineProperty(Patched, "CONNECTING", { value: 0 });
  Object.defineProperty(Patched, "OPEN", { value: 1 });
  Object.defineProperty(Patched, "CLOSED", { value: 2 });

  window.EventSource = Patched;
}
