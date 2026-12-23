"use client";

import { useEffect, useState } from "react";

import { DataPrivacyPanel } from "@/components/app/settings/data-privacy-panel";
import { getDemoState } from "@/lib/demo/state";

export default function DataSettingsPage() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <div className="h-72 animate-pulse rounded-[12px] bg-surface" />;
  }

  const { user } = getDemoState();

  return (
    <DataPrivacyPanel
      auditRetentionDays={365}
      email={user.email}
      locationRetentionDays={90}
      sessionTtlDays={14}
    />
  );
}
