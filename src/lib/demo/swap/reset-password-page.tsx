"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { ResetPasswordForm } from "@/components/auth/reset-password-form";

function ResetInner() {
  const params = useSearchParams();
  return <ResetPasswordForm token={params.get("token") ?? "demo-token"} />;
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="h-80" />}>
      <ResetInner />
    </Suspense>
  );
}
