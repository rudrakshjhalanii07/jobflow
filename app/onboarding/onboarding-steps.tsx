"use client";

import { useState } from "react";
import type { StackEntry } from "@/app/(app)/settings/actions";
import { ProfileForm } from "@/components/settings/profile-form";
import { TechStackEditor } from "@/components/settings/tech-stack-editor";
import type { Tables } from "@/lib/supabase/database.types";
import { cn } from "@/lib/utils";

export function OnboardingSteps({ profile, stack }: { profile: Tables<"profiles">; stack: StackEntry[] }) {
  const [step, setStep] = useState<1 | 2>(1);
  return (
    <div className="space-y-10">
      <ol className="flex gap-6 text-sm">
        {["Your profile", "Your stack"].map((label, i) => (
          <li key={label}>
            <button
              type="button"
              onClick={() => i === 0 && setStep(1)}
              disabled={i === 1}
              aria-current={step === i + 1 ? "step" : undefined}
              className={cn(
                "flex items-center gap-2",
                step === i + 1 ? "text-foreground" : "text-muted-foreground",
              )}
            >
              <span
                className={cn(
                  "grid size-6 place-items-center rounded-full border text-xs tabular",
                  step === i + 1 ? "border-foreground bg-foreground text-background" : "border-border",
                )}
              >
                {i + 1}
              </span>
              {label}
            </button>
          </li>
        ))}
      </ol>

      {step === 1 ? (
        <section className="space-y-2">
          <h2 className="text-2xl">Tell JobFlow what you&rsquo;re after</h2>
          <p className="max-w-2xl pb-4 text-sm text-muted-foreground">
            All of this can be changed later in Settings. Nothing leaves your database.
          </p>
          <ProfileForm profile={profile} submitLabel="Continue" onSaved={() => setStep(2)} />
        </section>
      ) : (
        <section className="space-y-2">
          <h2 className="text-2xl">Set your stack</h2>
          <p className="max-w-2xl pb-4 text-sm text-muted-foreground">
            Pre-filled with a typical full-stack profile. Move technologies between categories, add what&rsquo;s
            missing, then finish.
          </p>
          <TechStackEditor initial={stack} completeOnboarding />
        </section>
      )}
    </div>
  );
}
