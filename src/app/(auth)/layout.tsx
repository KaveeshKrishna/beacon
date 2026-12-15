import { AuthShell } from "@/components/auth/auth-shell";
import { getEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  const privateMode = getEnv().SITE_MODE === "private";
  return <AuthShell privateMode={privateMode}>{children}</AuthShell>;
}
