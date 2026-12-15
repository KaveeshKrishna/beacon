import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { SignupForm } from "@/components/auth/signup-form";
import { buttonClasses } from "@/components/ui/button";
import { getOptionalUser } from "@/lib/auth/guards";
import { isFullyAuthenticated } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Create account" };

export default async function SignupPage() {
  const user = await getOptionalUser();
  if (user && isFullyAuthenticated(user)) redirect("/app");
  if (user?.user.mfaEnrollmentRequired) redirect("/mfa/setup");

  const env = getEnv();
  if (!env.ALLOW_SIGNUPS) {
    return (
      <div>
        <p className="eyebrow">Private instance</p>
        <h1 className="display mt-3 text-[34px]">Registration is closed</h1>
        <p className="mt-3 text-[13.5px] leading-6 text-muted">
          New account signups are disabled on this Beacon deployment. Sign in
          with an existing account instead.
        </p>
        <div className="mt-6">
          <Link className={buttonClasses({ size: "lg", className: "w-full" })} href="/login">
            Return to sign in
          </Link>
        </div>
      </div>
    );
  }

  return <SignupForm />;
}
