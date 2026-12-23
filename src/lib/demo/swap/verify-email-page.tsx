"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { VerifyEmailClient } from "@/components/auth/verify-email-client";

function VerifyInner() {
  const params = useSearchParams();
  return <VerifyEmailClient token={params.get("token") ?? "demo-token"} />;
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="h-80" />}>
      <VerifyInner />
    </Suspense>
  );
}
