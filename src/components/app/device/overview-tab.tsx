"use client";

import {
  BatteryCharging,
  BellRing,
  Camera,
  Crosshair,
  LocateFixed,
  Lock,
  MapPin,
  MessageSquare,
  Radio,
  RefreshCw,
  Smartphone,
  TriangleAlert,
  Volume2,
  Wifi,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { DeviceMap } from "@/components/map/device-map";
import { COMMAND_CONFIRMATIONS, type CommandConfirmation } from "@/components/app/device/command-copy";
import { Button, buttonClasses } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/field";
import type { CommandType, LocationRange } from "@/lib/constants";
import { COMMAND_LABELS } from "@/lib/constants";
import { cn } from "@/lib/cn";
import type {
  CommandDto,
  DeviceSummary,
  GeofenceDto,
  LocationDto,
} from "@/lib/data/devices";
import {
  formatAccuracy,
  formatBattery,
  formatCoordinates,
  formatDateTime,
  formatRelative,
  formatSpeed,
  providerLabel,
} from "@/lib/format";

const ranges: { value: LocationRange; label: string }[] = [
  { value: "1h", label: "1 h" },
  { value: "24h", label: "24 h" },
  { value: "7d", label: "7 d" },
  { value: "30d", label: "30 d" },
];

type PendingAction = CommandConfirmation;

export function DeviceOverview({
  summary,
  points,
  geofences,
  range,
  timezone,
  sending,
  latestCommand = null,
  commandBurstActive = false,
  onOpenCommands,
  onRangeChange,
  onSendCommand,
}: {
  summary: DeviceSummary;
  points: LocationDto[];
  geofences: GeofenceDto[];
  range: LocationRange;
  timezone: string;
  sending: CommandType | null;
  latestCommand?: CommandDto | null;
  commandBurstActive?: boolean;
  onOpenCommands?: () => void;
  onRangeChange: (range: LocationRange) => void;
  onSendCommand: (
    type: CommandType,
    extra?: { message?: string; contactNumber?: string },
  ) => Promise<boolean>;
}) {
  const latest = points[points.length - 1] ?? null;
  const [fitToken, setFitToken] = useState(0);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [lostMessage, setLostMessage] = useState("");
  const [lostContact, setLostContact] = useState("");
  const [messageOpen, setMessageOpen] = useState(false);
  const [message, setMessage] = useState("");

  const clampedIndex =
    historyIndex !== null && points.length > 0
      ? Math.min(Math.max(0, historyIndex), points.length - 1)
      : null;
  const inspected =
    clampedIndex !== null ? (points[clampedIndex] ?? latest) : latest;
  const inspectingHistory =
    clampedIndex !== null && clampedIndex < points.length - 1;

  function request(type: CommandType) {
    const action = COMMAND_CONFIRMATIONS[type];
    if (action) setPending(action);
    else void onSendCommand(type);
  }

  async function confirmAction() {
    if (!pending) return;
    const type = pending.type;
    const extra =
      type === "LOST_MODE_ON"
        ? {
            ...(lostMessage.trim() ? { message: lostMessage.trim() } : {}),
            ...(lostContact.trim()
              ? { contactNumber: lostContact.trim() }
              : {}),
          }
        : undefined;
    const ok = await onSendCommand(type, extra);
    if (ok) {
      setPending(null);
      if (type === "LOST_MODE_ON") {
        setLostMessage("");
        setLostContact("");
      }
    }
  }

  async function sendMessage() {
    const trimmed = message.trim();
    if (!trimmed) return;
    const ok = await onSendCommand("MESSAGE", { message: trimmed });
    if (ok) {
      setMessageOpen(false);
      setMessage("");
    }
  }

  const batteryTone =
    summary.batteryLevel === null
      ? "neutral"
      : summary.batteryLevel <= 20
        ? "danger"
        : summary.batteryLevel <= 40
          ? "warning"
          : "positive";

  return (
    <div className="space-y-4">
      {summary.status === "lost" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/25 bg-danger/[0.06] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="status-dot text-danger" />
            <div>
              <p className="text-[12.5px] font-semibold">Lost mode is active</p>
              <p className="mt-0.5 text-[11px] text-muted">
                Since {formatDateTime(summary.lostModeAt, timezone)}. Tracking
                cadence and battery use are elevated.
              </p>
            </div>
          </div>
          <Button
            loading={sending === "LOST_MODE_OFF"}
            onClick={() => request("LOST_MODE_OFF")}
            size="sm"
            variant="secondary"
          >
            Exit lost mode
          </Button>
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(310px,1fr)]">
        <div className="space-y-4">
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "status-dot",
                    summary.presence === "online"
                      ? "text-positive"
                      : summary.presence === "stale"
                        ? "text-warning"
                        : "text-danger",
                  )}
                />
                <p className="mono text-[10px] uppercase tracking-[0.1em] text-muted">
                  {summary.presence === "online"
                    ? "Live"
                    : summary.presence === "stale"
                      ? "Stale signal"
                      : "Offline"}
                </p>
                <span className="mono text-[9.5px] text-faint">
                  {points.length} fix{points.length === 1 ? "" : "es"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex rounded-[7px] border border-line bg-surface-2 p-0.5">
                  {ranges.map((item) => (
                    <button
                      className={cn(
                        "rounded-[5px] px-2 py-1 text-[10.5px] font-medium transition-colors",
                        range === item.value
                          ? "bg-surface text-ink shadow-sm"
                          : "text-muted hover:text-ink",
                      )}
                      key={item.value}
                      onClick={() => {
                        setHistoryIndex(null);
                        onRangeChange(item.value);
                      }}
                      type="button"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <button
                  aria-label="Recentre map"
                  className="inline-flex size-7 items-center justify-center rounded-[6px] border border-line bg-surface text-muted transition-colors hover:bg-surface-2 hover:text-ink"
                  onClick={() => setFitToken((value) => value + 1)}
                  type="button"
                >
                  <LocateFixed className="size-3.5" />
                </button>
              </div>
            </div>

            <div className="h-[360px] sm:h-[430px] xl:h-[480px]">
              <DeviceMap
                emptyLabel="No fixes in this range. Widen the range or send Locate now."
                fences={geofences.map((fence) => ({
                  id: fence.id,
                  name: fence.name,
                  centerLat: fence.centerLat,
                  centerLon: fence.centerLon,
                  radiusM: fence.radiusM,
                }))}
                fitToken={fitToken}
                rangeKey={range}
                focus={
                  latest
                    ? { latitude: latest.latitude, longitude: latest.longitude }
                    : null
                }
                points={points.map((point) => ({
                  latitude: point.latitude,
                  longitude: point.longitude,
                  accuracyM: point.accuracyM,
                  recordedAt: point.recordedAt,
                  batteryLevel: point.batteryLevel,
                }))}
                selectedPoint={
                  inspectingHistory && inspected
                    ? {
                        latitude: inspected.latitude,
                        longitude: inspected.longitude,
                        accuracyM: inspected.accuracyM,
                        recordedAt: inspected.recordedAt,
                        batteryLevel: inspected.batteryLevel,
                      }
                    : null
                }
              />
            </div>

            {points.length > 1 ? (
              <div className="flex flex-wrap items-center gap-3 border-t border-line bg-surface-2/40 px-4 py-2.5">
                <label
                  className="mono shrink-0 text-[9.5px] uppercase tracking-[0.1em] text-muted"
                  htmlFor="trail-timeline-range"
                >
                  Trail scrub
                </label>
                <input
                  aria-valuetext={
                    inspected
                      ? `${formatDateTime(inspected.recordedAt, timezone)} (${(clampedIndex ?? points.length - 1) + 1} of ${points.length})`
                      : undefined
                  }
                  className="beacon-range min-w-[140px] flex-1"
                  id="trail-timeline-range"
                  max={points.length - 1}
                  min={0}
                  onChange={(event) => setHistoryIndex(Number(event.target.value))}
                  step={1}
                  type="range"
                  value={clampedIndex ?? points.length - 1}
                />
                <span className="mono text-[10px] text-muted">
                  {(clampedIndex ?? points.length - 1) + 1}/{points.length}
                </span>
                {inspectingHistory ? (
                  <button
                    className="mono rounded-[6px] border border-line bg-surface px-2 py-1 text-[10px] font-medium text-accent transition-colors hover:bg-surface-2"
                    onClick={() => setHistoryIndex(null)}
                    type="button"
                  >
                    Live
                  </button>
                ) : null}
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-5">
              <MapStat
                label={inspectingHistory ? "Selected fix" : "Last fix"}
                value={inspected ? formatRelative(inspected.recordedAt) : "None"}
              />
              <MapStat
                label="Accuracy"
                value={inspected ? formatAccuracy(inspected.accuracyM) : "—"}
              />
              <MapStat
                label="Speed"
                value={inspected ? formatSpeed(inspected.speedMps) : "—"}
              />
              <MapStat
                label="Source"
                value={inspected ? providerLabel(inspected.provider) : "—"}
              />
              <MapStat
                label="Recorded"
                value={inspected ? formatDateTime(inspected.recordedAt, timezone) : "—"}
                wide
              />
            </div>
          </section>

          {inspected ? (
            <section className="card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <span className="flex size-7 items-center justify-center rounded-md border border-line bg-surface-2">
                  <MapPin className="size-3.5 text-muted" />
                </span>
                <div>
                  <p className="mono text-[11px] text-ink">
                    {formatCoordinates(inspected.latitude, inspected.longitude, 6)}
                  </p>
                  <p className="mt-0.5 text-[10px] text-faint">
                    {inspected.isMocked
                      ? "Flagged as a mocked location"
                      : inspectingHistory
                        ? `Historical fix · ${formatBattery(inspected.batteryLevel)} battery`
                        : `Received ${formatRelative(inspected.receivedAt)}`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <CopyButton
                  label="Copy coordinates"
                  value={`${inspected.latitude}, ${inspected.longitude}`}
                />
                <a
                  className={buttonClasses({ variant: "secondary", size: "sm" })}
                  href={`https://www.google.com/maps?q=${inspected.latitude},${inspected.longitude}`}
                  rel="noreferrer"
                  target="_blank"
                >
                  Directions
                </a>
              </div>
            </section>
          ) : null}
        </div>

        <div className="space-y-4">
          <section className="card">
            <div className="border-b border-line px-4 py-3">
              <h2 className="text-[12.5px] font-semibold">Telemetry</h2>
            </div>
            <div className="divide-y divide-line">
              <div className="px-4 py-3.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[11px] text-muted">
                    <BatteryCharging className="size-3.5" />
                    Battery
                  </span>
                  <span className="mono text-[11.5px]">
                    {formatBattery(summary.batteryLevel)}
                    {summary.isCharging ? " · charging" : ""}
                  </span>
                </div>
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-surface-3">
                  <div
                    className={cn(
                      "h-full rounded-full",
                      batteryTone === "danger"
                        ? "bg-danger"
                        : batteryTone === "warning"
                          ? "bg-warning"
                          : "bg-positive",
                    )}
                    style={{ width: `${Math.max(2, summary.batteryLevel ?? 0)}%` }}
                  />
                </div>
              </div>
              <TelemetryRow
                icon={Wifi}
                label="Network"
                value={summary.networkType ?? "Not reported"}
              />
              <TelemetryRow
                icon={Radio}
                label="SIM state"
                value={summary.simState ?? "Not reported"}
              />
              <TelemetryRow
                icon={RefreshCw}
                label="Last check-in"
                value={formatRelative(summary.lastSeenAt)}
              />
              <TelemetryRow
                icon={Crosshair}
                label="Tracking profile"
                value={
                  summary.trackingProfile === "high"
                    ? "High frequency"
                    : summary.trackingProfile === "low"
                      ? "Low power"
                      : "Balanced"
                }
              />
              <TelemetryRow
                icon={Smartphone}
                label="Check-in cadence"
                value={
                  summary.expectedIntervalMinutes
                    ? `Every ${summary.expectedIntervalMinutes} min${
                        summary.insideGeofence && summary.insideGeofenceName
                          ? ` · Inside ${summary.insideGeofenceName}`
                          : summary.insideGeofence === false
                            ? summary.motionState === "stationary"
                              ? " · Stationary"
                              : summary.motionState === "moving"
                                ? " · Moving"
                                : " · Outside fences"
                            : ""
                      }`
                    : "Not reported yet"
                }
              />
              <TelemetryRow
                icon={BellRing}
                label="Push wakeups"
                value={summary.pushEnabled ? "FCM active" : "Polling fallback"}
              />
              <TelemetryRow
                icon={RefreshCw}
                label="Offline alert"
                value={`${summary.effectiveOfflineAlertMinutes} min${
                  summary.offlineAlertMode === "fixed"
                    ? " (fixed)"
                    : summary.effectiveOfflineAlertMinutes > summary.offlineAlertMinutes
                      ? " (adaptive)"
                      : ""
                }`}
              />
              <TelemetryRow
                icon={Smartphone}
                label="Paired"
                value={formatDateTime(summary.pairedAt, timezone)}
              />
            </div>
            {latest?.isMocked ? (
              <div className="flex items-start gap-2 border-t border-line bg-warning/[0.06] px-4 py-3">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
                <p className="text-[10.5px] leading-4 text-warning">
                  The latest fix is marked as mocked by Android. Treat it as
                  unreliable.
                </p>
              </div>
            ) : null}
          </section>

          <section className="card">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="text-[12.5px] font-semibold">Remote actions</h2>
              <span className="mono text-[9.5px] text-faint">
                {commandBurstActive
                  ? "waiting…"
                  : latestCommand
                    ? latestCommand.status
                    : summary.pushEnabled
                      ? "fcm ready"
                      : "polling"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 p-3">
              <ActionButton
                hint="Fresh GPS fix"
                icon={Crosshair}
                label="Locate now"
                loading={sending === "LOCATE_NOW"}
                onClick={() => void onSendCommand("LOCATE_NOW")}
              />
              <ActionButton
                hint="Full-volume ring"
                icon={Volume2}
                label="Sound alarm"
                loading={sending === "RING"}
                onClick={() => request("RING")}
              />
              <ActionButton
                hint="Screen lock"
                icon={Lock}
                label="Lock device"
                loading={sending === "LOCK_DEVICE"}
                onClick={() => request("LOCK_DEVICE")}
              />
              <ActionButton
                hint="Foreground camera"
                icon={Camera}
                label="Request photo"
                loading={sending === "CAPTURE_PHOTO"}
                onClick={() => request("CAPTURE_PHOTO")}
              />
              <ActionButton
                hint="Alert banner"
                icon={MessageSquare}
                label="Show message"
                loading={sending === "MESSAGE"}
                onClick={() => setMessageOpen(true)}
              />
              <ActionButton
                hint="Status & queue (no GPS)"
                icon={RefreshCw}
                label="Sync now"
                loading={sending === "SYNC_NOW"}
                onClick={() => void onSendCommand("SYNC_NOW")}
              />
            </div>
            <div className="border-t border-line px-4 py-3">
              {summary.status === "lost" ? (
                <Button
                  className="w-full"
                  loading={sending === "LOST_MODE_OFF"}
                  onClick={() => request("LOST_MODE_OFF")}
                  size="sm"
                  variant="secondary"
                >
                  Exit lost mode
                </Button>
              ) : (
                <Button
                  className="w-full"
                  loading={sending === "LOST_MODE_ON"}
                  onClick={() => request("LOST_MODE_ON")}
                  size="sm"
                  variant="soft"
                >
                  <BellRing className="size-3.5" />
                  Enable lost mode
                </Button>
              )}
            </div>
          </section>

          {latestCommand ? (
            <section className="card px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-ink">
                  {COMMAND_LABELS[latestCommand.type as CommandType] ?? latestCommand.type}
                </p>
                <span
                  className={cn(
                    "mono text-[9.5px] uppercase tracking-[0.08em]",
                    latestCommand.status === "completed"
                      ? "text-positive"
                      : latestCommand.status === "failed" ||
                          latestCommand.status === "unsupported"
                        ? "text-danger"
                        : "text-warning",
                  )}
                >
                  {latestCommand.status} ·{" "}
                  {formatRelative(
                    latestCommand.completedAt ??
                      latestCommand.deliveredAt ??
                      latestCommand.createdAt,
                  )}
                </span>
              </div>
              {latestCommand.result &&
              typeof latestCommand.result.message === "string" ? (
                <p className="mt-1 text-[10.5px] leading-4 text-muted">
                  {latestCommand.result.message}
                </p>
              ) : null}
            </section>
          ) : null}

          <section className="card px-4 py-3.5">
            <div className="flex items-start gap-2">
              <Radio className="mt-0.5 size-3.5 shrink-0 text-faint" />
              <p className="text-[10.5px] leading-[1.6] text-faint">
                {summary.pushEnabled
                  ? "Firebase push wakes this phone immediately for commands. Locate now wakes GPS for a fresh fix (updating Last fix); Sync now flushes queued fixes, refreshes telemetry (Last check-in, battery, network), and pulls config without using GPS."
                  : "Commands wait until the app next checks in (FCM push is not registered on this device). Locate now wakes GPS for a fresh fix (updating Last fix); Sync now flushes queued fixes, refreshes telemetry (Last check-in, battery, network), and pulls config without using GPS."}
              </p>
            </div>
            <Link
              className="mt-2.5 inline-block text-[11px] font-medium text-muted underline decoration-line-strong underline-offset-2 hover:text-ink"
              href="#commands"
              onClick={(event) => {
                event.preventDefault();
                if (onOpenCommands) {
                  onOpenCommands();
                } else {
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }
              }}
            >
              View full command log
            </Link>
          </section>
        </div>
      </div>

      <Dialog
        description={pending?.description}
        footer={
          <>
            <Button
              onClick={() => {
                setPending(null);
                setLostMessage("");
                setLostContact("");
              }}
              variant="ghost"
            >
              Cancel
            </Button>
            <Button
              loading={pending ? sending === pending.type : false}
              onClick={() => void confirmAction()}
            >
              {pending?.confirmLabel ?? "Confirm"}
            </Button>
          </>
        }
        onOpenChange={(open) => {
          if (!open) {
            setPending(null);
            setLostMessage("");
            setLostContact("");
          }
        }}
        open={pending !== null}
        title={pending?.title ?? ""}
      >
        {pending?.type === "LOST_MODE_ON" ? (
          <div className="space-y-3 pt-1">
            <Field
              hint="Shown on the phone's Lost Mode screen and notification."
              htmlFor="lost-mode-message"
              label="Recovery message (optional)"
            >
              <Textarea
                id="lost-mode-message"
                maxLength={200}
                onChange={(event) => setLostMessage(event.target.value)}
                placeholder="This phone is lost. Please call the number below."
                value={lostMessage}
              />
            </Field>
            <Field
              hint="Adds a one-tap Call Owner button on the phone's Lost Mode screen."
              htmlFor="lost-mode-contact"
              label="Callback phone number (optional)"
            >
              <Input
                autoComplete="tel"
                id="lost-mode-contact"
                inputMode="tel"
                maxLength={24}
                onChange={(event) => setLostContact(event.target.value)}
                placeholder="+1 555 010 1234"
                type="tel"
                value={lostContact}
              />
            </Field>
          </div>
        ) : null}
      </Dialog>

      <Dialog
        description="The message appears as a notification on the device. Keep it short and actionable."
        footer={
          <>
            <Button onClick={() => setMessageOpen(false)} variant="ghost">
              Cancel
            </Button>
            <Button disabled={!message.trim()} onClick={() => void sendMessage()}>
              Queue message
            </Button>
          </>
        }
        onOpenChange={setMessageOpen}
        open={messageOpen}
        title="Show a message"
      >
        <Field htmlFor="device-message" label="Message">
          <Textarea
            id="device-message"
            maxLength={200}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Call this number when you find this phone."
            value={message}
          />
        </Field>
        <p className="mt-1.5 text-right text-[10px] text-faint">
          {message.length}/200
        </p>
      </Dialog>
    </div>
  );
}

function TelemetryRow({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Wifi;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5">
      <span className="flex items-center gap-1.5 text-[11px] text-muted">
        <Icon className="size-3.5" />
        {label}
      </span>
      <span className="max-w-[55%] truncate text-right text-[11px] text-ink">
        {value}
      </span>
    </div>
  );
}

function MapStat({
  label,
  value,
  wide = false,
}: {
  label: string;
  value: string;
  wide?: boolean;
}) {
  return (
    <div className={cn("bg-surface px-3 py-2.5", wide ? "col-span-2 sm:col-span-1" : "")}>
      <p className="mono text-[8.5px] uppercase tracking-[0.1em] text-faint">
        {label}
      </p>
      <p className="mono mt-1 truncate text-[10.5px] text-ink">{value}</p>
    </div>
  );
}

function ActionButton({
  icon: Icon,
  label,
  hint,
  onClick,
  loading,
}: {
  icon: typeof Crosshair;
  label: string;
  hint?: string;
  onClick: () => void;
  loading: boolean;
}) {
  return (
    <button
      className="flex flex-col items-start gap-1 rounded-[8px] border border-line bg-surface px-2.5 py-2.5 text-left transition-colors hover:border-line-strong hover:bg-surface-2 disabled:cursor-wait disabled:opacity-50"
      disabled={loading}
      onClick={onClick}
      type="button"
    >
      <Icon className="size-3.5 text-muted" />
      <span className="mt-0.5 text-[10.5px] font-medium leading-4">{label}</span>
      {hint ? (
        <span className="text-[9.5px] leading-3 text-faint">{hint}</span>
      ) : null}
    </button>
  );
}
