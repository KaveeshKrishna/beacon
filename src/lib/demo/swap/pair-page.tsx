"use client";

import { Smartphone } from "lucide-react";

import { PageHeader } from "@/components/app/page-header";
import { PairingPanel } from "@/components/app/pairing-panel";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { simulatePairDevice } from "@/lib/demo/mockServer";

export default function PairPage() {
  const { push } = useToast();

  function handleSimulate() {
    const device = simulatePairDevice();
    push({
      title: `Simulated pairing: ${device.name}`,
      description:
        "Added in memory for this browser session. Refresh to reset.",
      tone: "success",
    });
  }

  return (
    <div className="space-y-5">
      <PageHeader
        description="Pairing codes are single-use, expire after ten minutes, and never expose your account password to the device."
        eyebrow="Devices"
        title="Pair an Android device"
      />
      <PairingPanel />

      <section className="card flex flex-wrap items-center justify-between gap-3 border-accent/30 bg-accent/5 px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <p className="text-[12.5px] font-semibold text-ink">
            Try it in the demo
          </p>
          <p className="mt-0.5 text-[11px] leading-5 text-muted">
            Generate a code above, then simulate an Android device scanning it
            to watch the live SSE redirect add a fabricated handset in memory.
          </p>
        </div>
        <Button
          icon={<Smartphone className="size-3.5" />}
          onClick={handleSimulate}
          size="sm"
          variant="secondary"
        >
          Simulate phone pairing
        </Button>
      </section>
    </div>
  );
}
