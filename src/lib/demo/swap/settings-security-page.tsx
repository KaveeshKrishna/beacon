"use client";

import { useEffect, useState } from "react";

import { SecuritySettings } from "@/components/app/settings/security-settings";
import { getDemoState, subscribeDemoState } from "@/lib/demo/state";

export default function SecuritySettingsPage() {
  const [mounted, setMounted] = useState(false);
  const [, setTick] = useState(0);

  useEffect(() => {
    setMounted(true);
    return subscribeDemoState(() => setTick((t) => t + 1));
  }, []);

  if (!mounted) {
    return <div className="h-96 animate-pulse rounded-[12px] bg-surface" />;
  }

  const { user } = getDemoState();

  return (
    <SecuritySettings
      email={user.email}
      emailMfaEnabled={user.emailMfaEnabled}
      recoveryCodesGeneratedAt={user.recoveryCodesGeneratedAt}
      timezone={user.timezone}
      totpEnabled={Boolean(user.totpEnabledAt)}
    />
  );
}
