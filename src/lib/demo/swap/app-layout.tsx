"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { AppShell } from "@/components/app/app-shell";
import { toDeviceSummary } from "@/lib/demo/selectors";
import { getDemoState, subscribeDemoState } from "@/lib/demo/state";

export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [, setTick] = useState(0);

  useEffect(() => {
    return subscribeDemoState(() => setTick((t) => t + 1));
  }, []);

  const state = getDemoState();

  useEffect(() => {
    if (!state.authenticated) {
      router.replace("/login");
    }
  }, [state.authenticated, router]);

  if (!state.authenticated) {
    return null;
  }

  const summaries = state.devices.map(toDeviceSummary);

  return (
    <AppShell
      devices={summaries.map((device) => ({
        id: device.id,
        name: device.name,
        presence: device.presence,
        status: device.status,
      }))}
      user={{ name: state.user.name, email: state.user.email }}
    >
      {children}
    </AppShell>
  );
}
