"use client";

import { useEffect, useState } from "react";

import { NotificationSettingsForm } from "@/components/app/settings/notification-settings-form";
import { getDemoState } from "@/lib/demo/state";

export default function NotificationSettingsPage() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <div className="h-64 animate-pulse rounded-[12px] bg-surface" />;
  }

  const { user } = getDemoState();

  return (
    <div className="space-y-4">
      <NotificationSettingsForm
        initial={{
          notifyGeofence: user.notifyGeofence,
          notifyOffline: user.notifyOffline,
          notifyLowBattery: user.notifyLowBattery,
          notifySecurity: user.notifySecurity,
        }}
      />
      <section className="card px-4 py-3.5">
        <p className="text-[10.5px] leading-[1.7] text-muted">
          Beacon sends alerts by email because it works when the app is closed
          and does not depend on Google Play services. Push notifications are
          used only to wake the Android app for commands when FCM is configured.
          In this demo, preferences update strictly in memory and no real emails
          are sent.
        </p>
      </section>
    </div>
  );
}
