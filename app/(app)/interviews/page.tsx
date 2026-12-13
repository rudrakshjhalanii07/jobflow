import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/loading";
import { EmptyState, PageBody, PageHeader, SectionTitle } from "@/components/page";
import { requireOnboardedUser } from "@/lib/auth";
import { requestTime } from "@/lib/clock";
import { absoluteDate, relativeDate } from "@/lib/format";
import { listInterviews } from "@/lib/interviews/queries";
import { firstOf } from "@/lib/jobs/queries";

export const metadata: Metadata = { title: "Interviews" };

async function Interviews() {
  const { supabase, user, profile } = await requireOnboardedUser();
  const now = await requestTime();
  const { rows, prepped } = await listInterviews(supabase, user.id);
  const tz = profile.timezone;
  const ahead = rows.filter((r) => Date.parse(r.due_at) > now && r.status !== "dismissed");
  const past = rows.filter((r) => !ahead.includes(r)).reverse();

  if (rows.length === 0) {
    return (
      <EmptyState title="No interviews yet">
        Add an interview date on an application (Interviews and follow-ups). Each one gets a prep sheet and a place for notes on how it went.
      </EmptyState>
    );
  }

  const item = (r: (typeof rows)[number], upcoming: boolean) => {
    const app = firstOf(r.application);
    const job = firstOf(app?.job);
    return (
      <li key={r.id} className="grid gap-1 py-4 sm:grid-cols-[1fr_auto] sm:gap-6">
        <div className="min-w-0">
          <p>
            <span className="font-medium">{r.title}</span>
            {job && (
              <span className="text-muted-foreground">
                {" "}
                · {job.title} at {job.company_name}
              </span>
            )}
          </p>
          <p className="text-sm text-muted-foreground">
            {absoluteDate(r.due_at, tz)} · {relativeDate(r.due_at, now)}
            {firstOf(app?.status)?.label && ` · ${firstOf(app?.status)?.label}`}
          </p>
          {r.note && <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm">{r.note}</p>}
        </div>
        {app && (
          <div className="flex items-start gap-4 text-sm">
            {upcoming && (
              <span className={prepped.has(app.id) ? "text-brand-ink" : "text-muted-foreground"}>{prepped.has(app.id) ? "Prep started" : "No prep yet"}</span>
            )}
            <Link href={`/applications/${app.id}#prep`} className="underline underline-offset-4">
              {upcoming ? "Prep" : r.note ? "Notes" : "Add notes"}
            </Link>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-12">
      <section aria-labelledby="ahead">
        <SectionTitle aside={<span className="tabular">{ahead.length}</span>}>
          <span id="ahead">Coming up</span>
        </SectionTitle>
        {ahead.length ? <ul className="divide-y divide-border border-y border-border">{ahead.map((r) => item(r, true))}</ul> : <p className="text-sm text-muted-foreground">Nothing scheduled.</p>}
      </section>
      {past.length > 0 && (
        <section aria-labelledby="past">
          <SectionTitle aside={<span className="tabular">{past.length}</span>}>
            <span id="past">Past</span>
          </SectionTitle>
          <ul className="divide-y divide-border border-y border-border">{past.map((r) => item(r, false))}</ul>
        </section>
      )}
    </div>
  );
}

export default function InterviewsPage() {
  return (
    <>
      <PageHeader title="Interviews" description="Every interview date across your applications, with its prep sheet and your notes on how each round went." />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <Interviews />
        </Suspense>
      </PageBody>
    </>
  );
}
