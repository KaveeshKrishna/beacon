"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { MfaForm } from "@/components/auth/mfa-form";
import { safeNextPath } from "@/lib/safe-path";

function MfaInner() {
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  return <MfaForm next={next ?? undefined} />;
}

export default function MfaPage() {
  return (
    <Suspense fallback={<div className="h-80" />}>
      <MfaInner />
    </Suspense>
  );
}
