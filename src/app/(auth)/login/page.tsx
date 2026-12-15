import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { LoginForm } from "@/components/auth/login-form";
import { getOptionalUser } from "@/lib/auth/guards";
import { isFullyAuthenticated } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { safeNextPath } from "@/lib/safe-path";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const env = getEnv();
  return {
    title: "Sign in",
    ...(env.SITE_MODE === "private"
      ? { robots: { index: false, follow: false } }
      : {}),
  };
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : null);
  const session = await getOptionalUser();
  if (session && isFullyAuthenticated(session)) redirect(next ?? "/app");
  if (session?.user.mfaEnrollmentRequired) redirect("/mfa/setup");

  const env = getEnv();

  return (
    <Suspense fallback={<div className="h-80" />}>
      <LoginForm
        allowSignups={env.ALLOW_SIGNUPS}
        privateMode={env.SITE_MODE === "private"}
      />
    </Suspense>
  );
}
