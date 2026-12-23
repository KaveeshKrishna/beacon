"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { PageHeader } from "@/components/app/page-header";
import { ReconnectPanel } from "@/components/app/reconnect-panel";
import { getReconnectCandidates } from "@/lib/demo/selectors";

const SAMPLE_STATE = "demo_reconnect_state_0123456789abcdef";
const SAMPLE_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const SAMPLE_INSTALL = "a".repeat(64);

function ReconnectInner() {
  const params = useSearchParams();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <div className="h-64 animate-pulse rounded-[12px] bg-surface" />;
  }

  const installHash = (params.get("install") ?? SAMPLE_INSTALL).toLowerCase();
  const candidates = getReconnectCandidates(installHash);

  return (
    <ReconnectPanel
      candidates={candidates}
      challenge={params.get("challenge") ?? SAMPLE_CHALLENGE}
      claimedManufacturer={params.get("manufacturer") ?? "Google"}
      claimedModel={params.get("model") ?? "Pixel 9 Pro"}
      claimedName={params.get("name") ?? "Pixel 9 Pro"}
      installHash={installHash}
      state={params.get("state") ?? SAMPLE_STATE}
    />
  );
}

export default function ReconnectPage() {
  return (
    <div className="space-y-5">
      <PageHeader
        description="A phone that was previously paired is asking to reconnect. Confirm which linked device it is so its history and geofences are kept."
        eyebrow="Security"
        title="Reconnect this phone"
      />
      <Suspense fallback={<div className="h-64 animate-pulse rounded-[12px] bg-surface" />}>
        <ReconnectInner />
      </Suspense>
    </div>
  );
}
