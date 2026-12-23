"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { LinkDevicePanel } from "@/components/app/link-device-panel";
import { PageHeader } from "@/components/app/page-header";
import { getDemoState } from "@/lib/demo/state";

const SAMPLE_DEVICE = "11111111-1111-4111-8111-111111111101";
const SAMPLE_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const SAMPLE_STATE = "demo_link_state_0123456789abcdef";

function LinkDeviceInner() {
  const params = useSearchParams();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <div className="h-64 animate-pulse rounded-[12px] bg-surface" />;
  }

  const deviceId = params.get("device") ?? SAMPLE_DEVICE;
  const challenge = params.get("challenge") ?? SAMPLE_CHALLENGE;
  const stateParam = params.get("state") ?? SAMPLE_STATE;
  const demoState = getDemoState();
  const device = demoState.devices.find((d) => d.id === deviceId) ?? demoState.devices[0];

  if (!device) {
    return (
      <section className="card p-6 sm:p-8">
        <h2 className="text-[15px] font-semibold">No devices available</h2>
        <Link
          className="mt-4 inline-flex text-[12px] font-medium text-accent hover:underline"
          href="/app/pair"
        >
          Pair a simulated device
        </Link>
      </section>
    );
  }

  return (
    <LinkDevicePanel
      challenge={challenge}
      deviceId={device.id}
      deviceName={device.name}
      state={stateParam}
    />
  );
}

export default function LinkDevicePage() {
  return (
    <div className="space-y-5">
      <PageHeader
        description="A phone is asking to join this account. Approving lets it see where your devices are and, after seven days, reset a lost authenticator."
        eyebrow="Security"
        title="Link a phone"
      />
      <Suspense fallback={<div className="h-64 animate-pulse rounded-[12px] bg-surface" />}>
        <LinkDeviceInner />
      </Suspense>
    </div>
  );
}
