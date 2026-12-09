import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { getProfile, requireUser } from "@/lib/auth";
import { DEFAULT_PROFILE_STACK } from "@/lib/matching/dictionary";
import { loadStack } from "@/lib/profile";
import { OnboardingSteps } from "./onboarding-steps";

export const metadata: Metadata = { title: "Set up" };

async function Onboarding() {
  const { supabase, user } = await requireUser();
  const profile = await getProfile(user.id);
  if (!profile) throw new Error("Your profile row is missing. Sign out and back in; if it persists, check the on_auth_user_created trigger.");
  if (profile.onboarded_at) redirect("/");

  const saved = await loadStack(supabase, user.id);
  const stack = saved.length
    ? saved
    : Object.entries(DEFAULT_PROFILE_STACK).map(([slug, category]) => ({ slug, category }));
  return <OnboardingSteps profile={profile} stack={stack} />;
}

export default function OnboardingPage() {
  return (
    <main className="mx-auto max-w-5xl px-5 py-12 lg:px-10 lg:py-16">
      <p className="mb-10 font-heading text-xl">JobFlow</p>
      <Suspense
        fallback={
          <div className="space-y-4" role="status" aria-label="Loading">
            <Skeleton className="h-8 w-72" />
            <Skeleton className="h-80 w-full" />
          </div>
        }
      >
        <Onboarding />
      </Suspense>
    </main>
  );
}
