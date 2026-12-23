import { createInitialDemoState } from "./fixtures";
import type { DemoActivityEntry, DemoEvent, DemoState } from "./types";

type EventListener = (event: DemoEvent) => void;

let currentState: DemoState | null = null;
const eventListeners = new Set<EventListener>();
const stateListeners = new Set<() => void>();

/**
 * Pure in-memory store. Intentionally avoids localStorage, sessionStorage,
 * and cookies so every change lives strictly in the current browser tab
 * and reverts cleanly back to the fabricated baseline on page refresh.
 */
export function getDemoState(): DemoState {
  if (!currentState) {
    currentState = createInitialDemoState();
  }
  return currentState;
}

export function resetDemoState(): DemoState {
  currentState = createInitialDemoState();
  notifyState();
  emitDemoEvent({ kind: "device" });
  emitDemoEvent({ kind: "activity" });
  return currentState;
}

export function emitDemoEvent(event: Omit<DemoEvent, "at">): void {
  const payload: DemoEvent = { ...event, at: Date.now() };
  for (const listener of [...eventListeners]) {
    try {
      listener(payload);
    } catch {
      eventListeners.delete(listener);
    }
  }
}

export function subscribeDemoEvents(listener: EventListener): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

export function notifyState(): void {
  for (const listener of [...stateListeners]) {
    try {
      listener();
    } catch {
      stateListeners.delete(listener);
    }
  }
}

export function subscribeDemoState(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export function pushDemoActivity(
  entry: Omit<DemoActivityEntry, "key" | "occurredAt">,
): void {
  const state = getDemoState();
  const id = state.nextActivityId++;
  state.activity.unshift({
    ...entry,
    key: `demo-act-${id}`,
    occurredAt: new Date().toISOString(),
  });
  if (state.activity.length > 160) {
    state.activity.length = 160;
  }
  emitDemoEvent({ kind: "activity", deviceId: entry.targetId ?? undefined });
}
