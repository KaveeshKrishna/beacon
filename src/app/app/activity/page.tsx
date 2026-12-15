import type { Metadata } from "next";
import Link from "next/link";

import { LiveActivity, type ActivityFilter } from "@/components/app/live-activity";
import { PageHeader } from "@/components/app/page-header";
import { buttonClasses } from "@/components/ui/button";
import { requireVerifiedUser } from "@/lib/auth/guards";
import { listActivity } from "@/lib/data/activity";

export const metadata: Metadata = {
  title: "Activity",
  robots: { index: false, follow: false },
};

const validFilters: ReadonlySet<string> = new Set([
  "all",
  "security",
  "devices",
  "geofences",
  "commands",
]);

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
}) {
  const session = await requireVerifiedUser();
  const { filter: rawFilter } = await searchParams;
  const filter: ActivityFilter =
    rawFilter && validFilters.has(rawFilter)
      ? (rawFilter as ActivityFilter)
      : "all";

  const entries = await listActivity(session.user.id, 140);

  return (
    <div className="space-y-5">
      <PageHeader
        actions={
          <Link
            className={buttonClasses({ variant: "secondary", size: "md" })}
            href="/app/settings/data"
          >
            Export data
          </Link>
        }
        description="Sign-ins, security changes, pairing, geofence transitions and remote commands. Times are shown in your account timezone."
        eyebrow="Audit trail"
        title="Activity"
      />

      <LiveActivity
        initialEntries={entries}
        initialFilter={filter}
        timezone={session.user.timezone}
      />

      <p className="max-w-[72ch] text-[10.5px] leading-4 text-faint">
        Geo-fence events are recorded when a fix crosses a boundary, even if the
        corresponding email was suppressed by your notification settings. Command
        entries show the server-side queue state; execution results appear when
        the device acknowledges them.
      </p>
    </div>
  );
}
