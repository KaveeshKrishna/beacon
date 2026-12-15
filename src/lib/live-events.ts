import "server-only";

export type LiveEventKind =
  | "device"
  | "command"
  | "geofence"
  | "photo"
  | "activity";

export type LiveEvent = {
  kind: LiveEventKind;
  deviceId?: string;
  at: number;
};

type Listener = (event: LiveEvent) => void;

const MAX_LISTENERS_PER_USER = 20;

const globalBus = globalThis as typeof globalThis & {
  __beaconLiveListeners?: Map<string, Set<Listener>>;
};

function listenersMap(): Map<string, Set<Listener>> {
  if (!globalBus.__beaconLiveListeners) {
    globalBus.__beaconLiveListeners = new Map();
  }
  return globalBus.__beaconLiveListeners;
}

export function publishUserEvent(
  userId: string,
  event: Omit<LiveEvent, "at">,
): void {
  const bucket = listenersMap().get(userId);
  if (!bucket || bucket.size === 0) return;

  const payload: LiveEvent = { ...event, at: Date.now() };
  for (const listener of [...bucket]) {
    try {
      listener(payload);
    } catch {
      bucket.delete(listener);
    }
  }
}

export function subscribeUserEvents(
  userId: string,
  listener: Listener,
): () => void {
  const map = listenersMap();
  let bucket = map.get(userId);
  if (!bucket) {
    bucket = new Set();
    map.set(userId, bucket);
  }

  // Evict oldest listener if a single user leaves excessive tabs open.
  if (bucket.size >= MAX_LISTENERS_PER_USER) {
    const oldest = bucket.values().next().value;
    if (oldest) bucket.delete(oldest);
  }
  bucket.add(listener);

  return () => {
    const current = map.get(userId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      map.delete(userId);
    }
  };
}
