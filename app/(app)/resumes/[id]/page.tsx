import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft, Printer } from "lucide-react";
import { ApprovalBadge } from "@/components/materials/grounding-report";
import { ResumeEditor, type EditorEntry } from "@/components/materials/resume-editor";
import { DeleteResume, ResumeFile } from "@/components/materials/resume-file";
import { PageBody } from "@/components/page";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOnboardedUser } from "@/lib/auth";
import { absoluteDate } from "@/lib/format";
import { firstOf } from "@/lib/jobs/queries";
import { techLabel } from "@/lib/matching/dictionary";
import { dateRange, EXPERIENCE_KIND_LABELS, type ExperienceKind } from "@/lib/materials/experience";
import { entryText, parseGrounding, technologiesOf } from "@/lib/materials/grounding";
import { applicationContext, getResume, listEntries } from "@/lib/materials/queries";
import { parseResumeContent, resumeOrder } from "@/lib/materials/resume";

export const metadata: Metadata = { title: "Résumé" };

async function ResumeDetail({ params, searchParams }: PageProps<"/resumes/[id]">) {
  const [{ id }] = await Promise.all([params, searchParams]);
  const { supabase, user, profile } = await requireOnboardedUser();
  const [resume, entries] = await Promise.all([getResume(supabase, user.id, id), listEntries(supabase, user.id)]);
  if (!resume) notFound();

  const content = parseResumeContent(resume.content);
  const app = firstOf(resume.application);
  const job = firstOf(app?.job ?? null);
  const base = firstOf(resume.base);
  const ctx = resume.application_id ? await applicationContext(supabase, user.id, resume.application_id) : null;
  const have = technologiesOf(entries.map(entryText).join("\n"), entries.flatMap((e) => e.technologies));
  const gaps = (ctx?.job.technologies ?? []).filter((s) => !have.has(s)).map((s) => techLabel(s));

  // Display order: the résumé's entries in its order, then the rest of the library.
  const byId = new Map(entries.map((e) => [e.id, e]));
  const inResume = content.entries.filter((s) => byId.has(s.entryId));
  const rest = resumeOrder(entries.filter((e) => !content.entries.some((s) => s.entryId === e.id)));
  const editorEntries: EditorEntry[] = [
    ...inResume.map((s) => {
      const e = byId.get(s.entryId)!;
      return {
        id: e.id,
        title: e.title,
        meta: [e.organization, dateRange(e)].filter(Boolean).join(" · "),
        kindLabel: EXPERIENCE_KIND_LABELS[e.kind as ExperienceKind] ?? e.kind,
        highlights: [...s.highlights.map((h) => ({ text: h, inLibrary: e.highlights.includes(h) })), ...e.highlights.filter((h) => !s.highlights.includes(h)).map((h) => ({ text: h, inLibrary: true }))],
      };
    }),
    ...rest.map((e) => ({
      id: e.id,
      title: e.title,
      meta: [e.organization, dateRange(e)].filter(Boolean).join(" · "),
      kindLabel: EXPERIENCE_KIND_LABELS[e.kind as ExperienceKind] ?? e.kind,
      highlights: e.highlights.map((h) => ({ text: h, inLibrary: true })),
    })),
  ];
  const missing = content.entries.length - inResume.length;

  return (
    <>
      <header className="border-b border-border px-5 pt-8 pb-6 lg:px-10 lg:pt-10">
        <Link href="/resumes" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Résumés
        </Link>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <ApprovalBadge status={resume.status} />
              <span className="text-sm text-muted-foreground">{resume.kind === "tailored" ? "Tailored" : "Base résumé"}</span>
            </div>
            <h1 className="text-3xl leading-tight sm:text-4xl">{resume.name}</h1>
            {resume.kind === "tailored" && (
              <p className="text-sm text-muted-foreground">
                {app && job ? (
                  <>
                    For{" "}
                    <Link href={`/applications/${app.id}`} className="text-foreground underline-offset-2 hover:underline">
                      {job.title} at {job.company_name}
                    </Link>
                  </>
                ) : (
                  "Its application was deleted"
                )}
                {base && (
                  <>
                    {" "}
                    · from{" "}
                    <Link href={`/resumes/${base.id}`} className="underline-offset-2 hover:underline">
                      {base.name}
                    </Link>
                  </>
                )}
              </p>
            )}
            {resume.approved_at && <p className="text-xs text-muted-foreground">Approved {absoluteDate(resume.approved_at, profile.timezone)}</p>}
          </div>
          <Link href={`/resume-print/${resume.id}`} target="_blank" className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-sm hover:bg-muted">
            <Printer className="size-4" /> Preview and print
          </Link>
        </div>
      </header>
      <PageBody className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          {missing > 0 && (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
              {missing === 1 ? "An entry" : `${missing} entries`} this résumé used {missing === 1 ? "was" : "were"} deleted from your library. Save to drop {missing === 1 ? "it" : "them"}.
            </p>
          )}
          {gaps.length > 0 && (
            <p role="note" className="rounded-md border border-amber-ink/30 bg-amber-wash/60 px-3 py-2 text-sm text-amber-ink">
              This job also asks for {gaps.join(", ")}. Your library doesn&rsquo;t mention {gaps.length === 1 ? "it" : "them"}, so the résumé can&rsquo;t either. If you have that experience, add it under Experience first.
            </p>
          )}
          <ResumeEditor
            key={resume.updated_at}
            resumeId={resume.id}
            status={resume.status}
            entries={editorEntries}
            grounding={parseGrounding(resume.grounding)}
            values={{
              name: resume.name,
              headline: content.headline ?? "",
              summary: content.summary ?? "",
              technologies: content.technologies.join(", "),
              selected: inResume.map((s) => s.entryId),
              chosen: Object.fromEntries(inResume.map((s) => [s.entryId, s.highlights])),
            }}
          />
        </div>
        <aside className="space-y-10 text-sm">
          <section aria-labelledby="pdf" className="space-y-3">
            <h2 id="pdf" className="text-lg">
              PDF
            </h2>
            <ResumeFile resumeId={resume.id} file={resume.file_path && resume.file_name && resume.file_size ? { name: resume.file_name, size: resume.file_size } : null} />
          </section>
          <DeleteResume resumeId={resume.id} name={resume.name} />
        </aside>
      </PageBody>
    </>
  );
}

export default function ResumePage(props: PageProps<"/resumes/[id]">) {
  return (
    <Suspense
      fallback={
        <div className="space-y-4 px-5 py-10 lg:px-10" role="status" aria-label="Loading">
          <Skeleton className="h-9 w-2/3" />
          <Skeleton className="mt-10 h-40 w-full max-w-3xl" />
        </div>
      }
    >
      <ResumeDetail {...props} />
    </Suspense>
  );
}
