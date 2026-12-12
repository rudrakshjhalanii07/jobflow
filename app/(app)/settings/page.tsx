import type { Metadata } from "next";
import { Suspense } from "react";
import { PageBody, PageHeader } from "@/components/page";
import { EligibilityForm } from "@/components/settings/eligibility-form";
import { MatchSettingsForm } from "@/components/settings/match-settings-form";
import { FollowUpForm } from "@/components/settings/follow-up-form";
import { PipelineEditor } from "@/components/settings/pipeline-editor";
import { ProfileForm } from "@/components/settings/profile-form";
import { TechStackEditor } from "@/components/settings/tech-stack-editor";
import { Skeleton } from "@/components/ui/skeleton";
import { listStatuses, statusUsage } from "@/lib/applications/queries";
import { requireOnboardedUser } from "@/lib/auth";
import { parseMatchSettings } from "@/lib/matching/classify";
import { parseFollowUpSettings } from "@/lib/applications/schema";
import { outreachFollowUpDays } from "@/lib/outreach/schema";
import { ELIGIBILITY_RULE_VERSION } from "@/lib/eligibility/classify";
import { RULE_VERSION } from "@/lib/matching/dictionary";
import { loadStack } from "@/lib/profile";

export const metadata: Metadata = { title: "Settings" };

const SECTIONS = [
  ["profile", "Profile"],
  ["eligibility", "Where you can work"],
  ["stack", "Tech stack"],
  ["matching", "Matching"],
  ["pipeline", "Pipeline"],
  ["integrations", "Integrations"],
] as const;

async function SettingsContent() {
  const { supabase, user, profile } = await requireOnboardedUser();
  const [stack, statuses, usage] = await Promise.all([loadStack(supabase, user.id), listStatuses(supabase, user.id), statusUsage(supabase, user.id)]);

  return (
    <div className="space-y-16">
      <section id="profile" className="scroll-mt-20 space-y-6">
        <h2 className="text-2xl">Profile</h2>
        <ProfileForm profile={profile} />
      </section>

      <section id="eligibility" className="scroll-mt-20 space-y-3">
        <h2 className="text-2xl">Where you can work</h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Every job is checked against this, and Discover hides the ones you couldn&rsquo;t take. Jobs you add yourself are always shown.
          Rule-based, rules version {ELIGIBILITY_RULE_VERSION}. Saving re-checks every job you have.
        </p>
        <EligibilityForm profile={profile} />
      </section>

      <section id="stack" className="scroll-mt-20 space-y-3">
        <h2 className="text-2xl">Tech stack</h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Jobs are sorted by how their descriptions overlap with this. Saving re-matches every job you have.
        </p>
        <TechStackEditor initial={stack} />
      </section>

      <section id="matching" className="scroll-mt-20 space-y-3">
        <h2 className="text-2xl">Matching thresholds</h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Rule-based and deterministic: no AI service is involved. Rules version {RULE_VERSION}.
        </p>
        <MatchSettingsForm settings={parseMatchSettings(profile.match_settings)} />
      </section>

      <section id="pipeline" className="scroll-mt-20 space-y-3">
        <h2 className="text-2xl">Application pipeline</h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          The stages on your Applications board. Rename or reorder any of them, add your own, and mark which ones count as closed. Changes save as you make them.
        </p>
        <PipelineEditor statuses={statuses.map((s) => ({ ...s, inUse: usage[s.id] ?? 0 }))} />
        <div className="pt-4">
          <FollowUpForm afterApplyDays={parseFollowUpSettings(profile.follow_up_settings).afterApplyDays} afterOutreachDays={outreachFollowUpDays(profile.follow_up_settings)} />
        </div>
      </section>

      <section id="integrations" className="scroll-mt-20 space-y-3">
        <h2 className="text-2xl">Integrations</h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Job sources are found automatically and listed on the Sources page. Gmail (LinkedIn alerts) and n8n come later.
        </p>
      </section>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="Your profile, where you can work, your stack and how jobs are sorted." />
      <nav aria-label="Settings sections" className="sticky top-14 z-20 flex gap-1 overflow-x-auto border-b border-border bg-background/95 px-5 py-2 backdrop-blur lg:top-0 lg:px-10">
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="rounded-md px-3 py-1.5 text-sm whitespace-nowrap text-muted-foreground hover:bg-muted hover:text-foreground">
            {label}
          </a>
        ))}
      </nav>
      <PageBody>
        <Suspense
          fallback={
            <div className="max-w-3xl space-y-4" role="status" aria-label="Loading">
              <Skeleton className="h-7 w-40" />
              <Skeleton className="h-64 w-full" />
            </div>
          }
        >
          <SettingsContent />
        </Suspense>
      </PageBody>
    </>
  );
}
