import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Paperclip } from "lucide-react";
import { ListSkeleton } from "@/components/loading";
import { ApprovalBadge } from "@/components/materials/grounding-report";
import { NewResumeForm } from "@/components/materials/resume-file";
import { EmptyState, PageBody, PageHeader } from "@/components/page";
import { requireOnboardedUser } from "@/lib/auth";
import { requestTime } from "@/lib/clock";
import { relativeDate } from "@/lib/format";
import { firstOf } from "@/lib/jobs/queries";
import { blocking, parseGrounding } from "@/lib/materials/grounding";
import { listEntries, listResumes, type ResumeListItem } from "@/lib/materials/queries";

export const metadata: Metadata = { title: "Résumés" };

function Row({ r, now }: { r: ResumeListItem; now: number }) {
  const job = firstOf(firstOf(r.application)?.job ?? null);
  const issues = blocking(parseGrounding(r.grounding)).length;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 last:border-b-0">
      <div className="min-w-0">
        <Link href={`/resumes/${r.id}`} className="font-medium hover:underline">
          {r.name}
        </Link>
        <p className="text-xs text-muted-foreground">
          {r.kind === "tailored" ? (job ? `For ${job.title} at ${job.company_name}` : "Tailored (application deleted)") : "Base"} · edited {relativeDate(r.updated_at, now)}
        </p>
      </div>
      <div className="flex items-center gap-2 text-xs">
        {r.file_name && (
          <span className="inline-flex items-center gap-1 text-muted-foreground" title={r.file_name}>
            <Paperclip className="size-3.5" aria-hidden /> PDF
          </span>
        )}
        {issues > 0 && r.status !== "approved" && <span className="text-destructive">{issues} to check</span>}
        <ApprovalBadge status={r.status} />
      </div>
    </li>
  );
}

async function Resumes() {
  const { supabase, user } = await requireOnboardedUser();
  const [resumes, entries] = await Promise.all([listResumes(supabase, user.id), listEntries(supabase, user.id)]);
  const now = await requestTime();
  const bases = resumes.filter((r) => r.kind === "base");
  const tailored = resumes.filter((r) => r.kind === "tailored");

  return (
    <div className="space-y-12">
      {entries.length === 0 ? (
        <EmptyState
          title="Add your experience first"
          action={
            <Link href="/experience" className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm text-primary-foreground">
              Open Experience
            </Link>
          }
        >
          A résumé here is a selection from your experience library, so it starts there.
        </EmptyState>
      ) : (
        <NewResumeForm />
      )}
      <section aria-labelledby="base" className="space-y-2">
        <h2 id="base" className="text-xl">
          Base résumés
        </h2>
        {bases.length ? (
          <ul>
            {bases.map((r) => (
              <Row key={r.id} r={r} now={now} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">None yet. A base résumé takes every entry and highlight; untick what doesn&rsquo;t belong.</p>
        )}
      </section>
      <section aria-labelledby="tailored" className="space-y-2">
        <h2 id="tailored" className="text-xl">
          Tailored for applications
        </h2>
        {tailored.length ? (
          <ul>
            {tailored.map((r) => (
              <Row key={r.id} r={r} now={now} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Tailor a base résumé from an application&rsquo;s Materials section.</p>
        )}
      </section>
    </div>
  );
}

export default function ResumesPage() {
  return (
    <>
      <PageHeader title="Résumés" description="Selections from your experience library, with the PDF you send. Nothing is reworded: highlights are quoted from the library." />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <Resumes />
        </Suspense>
      </PageBody>
    </>
  );
}
