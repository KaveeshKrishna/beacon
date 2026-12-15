import { AuthShell } from "@/components/auth/auth-shell";

export const dynamic = "force-dynamic";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  const privateMode = process.env.SITE_MODE === "private";
  return <AuthShell privateMode={privateMode}>{children}</AuthShell>;
}
