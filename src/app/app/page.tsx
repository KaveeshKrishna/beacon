import { LiveOverview } from "@/components/app/live-overview";
import { requireVerifiedUser } from "@/lib/auth/guards";
import { getOverviewPayload } from "@/lib/data/overview";

export default async function OverviewPage() {
  const session = await requireVerifiedUser();
  const initial = await getOverviewPayload(session.user.id);

  return <LiveOverview initial={initial} timezone={session.user.timezone} />;
}
