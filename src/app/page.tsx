import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";
import { LandingPage } from "@/components/marketing/landing-page";
import { getOptionalUser } from "@/lib/auth/guards";
import { isFullyAuthenticated } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const env = getEnv();
  if (env.SITE_MODE === "private") {
    return {
      title: "Sign in",
      robots: { index: false, follow: false },
    };
  }
  return {};
}

export default async function HomePage() {
  const env = getEnv();

  if (env.SITE_MODE === "private") {
    const session = await getOptionalUser();
    if (session && isFullyAuthenticated(session)) redirect("/app");
    if (session?.user.mfaEnrollmentRequired) redirect("/mfa/setup");

    return (
      <AuthShell privateMode>
        <Suspense fallback={<div className="h-80" />}>
          <LoginForm allowSignups={env.ALLOW_SIGNUPS} privateMode />
        </Suspense>
      </AuthShell>
    );
  }

  return <LandingPage allowSignups={env.ALLOW_SIGNUPS} />;
}
