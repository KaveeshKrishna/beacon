"use client";

import { Info, RotateCcw, TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { getDemoState, resetDemoState } from "@/lib/demo/state";

export function DemoModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        aria-modal="true"
        className="w-full max-w-md overflow-hidden rounded-[14px] border border-line bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="alertdialog"
      >
        <div className="flex items-center justify-between border-b border-line bg-surface-2 px-5 py-3">
          <div className="flex items-center gap-2 text-ink">
            <TriangleAlert className="size-4 text-accent" />
            <h2 className="text-[13px] font-semibold">Interactive Demo Notice</h2>
          </div>
          <button
            aria-label="Close demo notice"
            className="rounded-md p-1 text-muted transition-colors hover:bg-surface hover:text-ink"
            onClick={onClose}
            type="button"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="space-y-3 p-5">
          <p className="text-[13.5px] font-semibold text-ink">
            You&apos;re exploring the live Beacon web console demo
          </p>
          <p className="text-[12.5px] leading-5 text-muted">
            <strong className="text-ink">
              Every account, device, coordinate, geofence, photo, command, and
              log entry here is 100% fabricated.
            </strong>{" "}
            This static build has <strong className="text-ink">no backend</strong>{" "}
            and sends zero data to any server.
          </p>
          <p className="text-[12.5px] leading-5 text-muted">
            Try anything—create geofences, queue commands, toggle Lost Mode,
            simulate pairing, inspect photos, or adjust security settings. All
            changes stay strictly in this browser tab and{" "}
            <strong className="text-ink">revert back on refresh</strong>.
          </p>
          <p className="rounded-[8px] border border-line bg-surface-2 px-3 py-2 text-[11px] leading-4 text-faint">
            Note: Map tiles are fetched directly from OpenFreeMap by your
            browser. The coordinates shown are public landmarks in Portland, OR.
          </p>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              icon={<RotateCcw className="size-3.5" />}
              onClick={() => {
                resetDemoState();
                onClose();
                window.location.reload();
              }}
              size="sm"
              variant="secondary"
            >
              Reset demo
            </Button>
            <Button onClick={onClose} size="sm">
              I understand
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DemoBadge({ autoOpen = false }: { autoOpen?: boolean }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!autoOpen) return;
    const state = getDemoState();
    if (!state.demoModalDismissed) {
      setOpen(true);
    }
  }, [autoOpen]);

  function handleClose() {
    getDemoState().demoModalDismissed = true;
    setOpen(false);
  }

  return (
    <>
      <button
        className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-accent transition-colors hover:bg-accent/25"
        onClick={() => setOpen(true)}
        title="About this fabricated interactive demo"
        type="button"
      >
        <Info className="size-3" />
        Demo
      </button>
      <DemoModal onClose={handleClose} open={open} />
    </>
  );
}
