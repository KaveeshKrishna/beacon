"use client";

import { MfaSetupForm } from "@/components/auth/mfa-setup-form";
import { DEMO_CREDENTIALS } from "@/lib/demo/fixtures";

export default function MfaSetupPage() {
  return <MfaSetupForm email={DEMO_CREDENTIALS.email} />;
}
