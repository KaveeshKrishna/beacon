"use client";

import { ArrowRight, KeyRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense } from "react";

import { DemoBadge } from "@/components/demo/DemoNotice";
import { LoginForm } from "@/components/auth/login-form";
import { Button, buttonClasses } from "@/components/ui/button";
import { DEMO_CREDENTIALS } from "@/lib/demo/fixtures";
import { getDemoState, notifyState } from "@/lib/demo/state";

export default function LoginPage() {
  const router = useRouter();

  function enterDemo() {
    const state = getDemoState();
    state.authenticated = true;
    state.mfaPending = false;
    notifyState();
    router.replace("/app");
  }

  return (
    <div className="space-y-6">
      <div className="rounded-[12px] border border-accent/35 bg-accent/5 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <DemoBadge />
          <span className="mono text-[10px] uppercase tracking-[0.08em] text-faint">
            No real account required
          </span>
        </div>
        <p className="mt-2 text-[12px] leading-5 text-muted">
          Any email and password sign you in locally. Use password{" "}
          <code className="rounded bg-surface px-1 py-0.5 text-[11px] text-ink">
            mfa
          </code>{" "}
          to preview the second-factor challenge, or jump straight into the live
          console.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            icon={<ArrowRight className="size-3.5" />}
            onClick={enterDemo}
            size="sm"
          >
            Enter demo console
          </Button>
          <span className="inline-flex items-center gap-1.5 rounded-[8px] border border-line bg-surface px-2.5 py-1 text-[11px] text-muted">
            <KeyRound className="size-3 text-faint" />
            {DEMO_CREDENTIALS.email}
          </span>
        </div>
      </div>

      <Suspense fallback={<div className="h-80" />}>
        <LoginForm allowSignups privateMode={false} />
      </Suspense>

      <div className="border-t border-line pt-4 text-center">
        <Link
          className={buttonClasses({ variant: "ghost", size: "sm" })}
          href="/"
        >
          Back to landing page
        </Link>
      </div>
    </div>
  );
}
