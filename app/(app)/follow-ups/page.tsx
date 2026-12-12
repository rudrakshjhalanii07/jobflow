import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BUCKET_LABELS, FollowUpList } from "@/components/applications/follow-up-list";
import { ListSkeleton } from "@/components/loading";
import { EmptyState, PageBody, PageHeader, SectionTitle } from "@/components/page";
import { Button } from "@/components/ui/button";
import { requireOnboardedUser } from "@/lib/auth";
import { requestTime } from "@/lib/clock";
import { listFollowUps } from "@/lib/applications/queries";
import { FOLLOW_UP_HOUR, parseFollowUpSettings, type FollowUpBucket } from "@/lib/applications/schema";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Follow-ups" };

const KINDS = [
  { key: undefined, label: "Everything" },
  { key: "application_follow_up", label: "Follow-ups" },
  { key: "interview", label: "Interviews" },
  { key: "outreach_follow_up", label: "Outreach" },
] as const;

async function FollowUps({ searchParams }: PageProps<"/follow-ups">) {
  const sp = await searchParams;
  const kind = sp.kind === "interview" || sp.kind === "application_follow_up" || sp.kind === "outreach_follow_up" ? sp.kind : undefined;
  const { supabase, user, profile } = await requireOnboardedUser();
  const now = new Date(await requestTime());
  const { items, groups } = await listFollowUps(supabase, user.id, { now, timeZone: profile.timezone, kind });
  const settings = parseFollowUpSettings(profile.follow_up_settings);

  return (
    <div className="space-y-10">
      <nav aria-label="Kinds" className="flex gap-1 border-b border-border">
        {KINDS.map((k) => (
          <Link
            key={k.label}
            href={k.key ? `/follow-ups?kind=${k.key}` : "/follow-ups"}
            aria-current={kind === k.key ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm",
              kind === k.key ? "border-brand font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {k.label}
          </Link>
        ))}
      </nav>

      {items.length === 0 ? (
        <EmptyState
          title="Nothing to chase"
          action={
            <Button variant="outline" render={<Link href="/applications" />}>
              Open applications
            </Button>
          }
        >
          {settings.afterApplyDays > 0
            ? `When you move an application to Applied, a follow-up is added ${settings.afterApplyDays} days later at ${FOLLOW_UP_HOUR}:00. Interviews you add show up here too.`
            : "Automatic follow-ups are off (Settings → Application pipeline). Interviews and follow-ups you add to an application show up here."}
        </EmptyState>
      ) : (
        (["overdue", "today", "upcoming"] as FollowUpBucket[]).map(
          (b) =>
            groups[b].length > 0 && (
              <section key={b} aria-labelledby={`bucket-${b}`}>
                <SectionTitle aside={<span className="text-sm text-muted-foreground tabular">{groups[b].length}</span>}>
                  <span id={`bucket-${b}`}>{BUCKET_LABELS[b]}</span>
                </SectionTitle>
                <FollowUpList items={groups[b]} timeZone={profile.timezone} />
              </section>
            ),
        )
      )}
    </div>
  );
}

export default function FollowUpsPage(props: PageProps<"/follow-ups">) {
  return (
    <>
      <PageHeader title="Follow-ups" description="Interviews and follow-ups across every application, soonest first. Nothing here is ever sent for you." />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <FollowUps {...props} />
        </Suspense>
      </PageBody>
    </>
  );
}
