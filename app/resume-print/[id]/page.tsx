import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireOnboardedUser } from "@/lib/auth";
import { dateRange } from "@/lib/materials/experience";
import { blocking, parseGrounding } from "@/lib/materials/grounding";
import { getResume, listEntries } from "@/lib/materials/queries";
import { parseResumeContent, resolveEntries } from "@/lib/materials/resume";
import { PrintButton } from "./print-button";

export const metadata: Metadata = { title: "Résumé preview" };

const SECTION: Record<string, string> = { role: "Experience", project: "Projects", education: "Education", certification: "Certifications", award: "Awards", other: "Other" };

// A plain page for the browser's "Save as PDF". It renders only what the
// résumé selected: titles and dates live from the library, highlights as
// quoted. Outside the app shell, so nothing but the résumé prints.
async function Preview({ params }: PageProps<"/resume-print/[id]">) {
  const { id } = await params;
  const { supabase, user, profile } = await requireOnboardedUser();
  const [resume, entries] = await Promise.all([getResume(supabase, user.id, id), listEntries(supabase, user.id)]);
  if (!resume) notFound();
  const content = parseResumeContent(resume.content);
  const items = resolveEntries(content, entries);
  const issues = blocking(parseGrounding(resume.grounding));
  const sections: { kind: string; items: typeof items }[] = [];
  for (const it of items) {
    const last = sections.at(-1);
    if (last && last.kind === it.entry.kind) last.items.push(it);
    else sections.push({ kind: it.entry.kind, items: [it] });
  }
  const contact = [profile.location, profile.linkedin_url, profile.github_url, profile.portfolio_url].filter(Boolean);

  return (
    <div className="mx-auto max-w-[52rem] px-8 py-10 print:max-w-none print:p-0">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-card px-4 py-3 text-sm print:hidden">
        <span>
          {resume.status === "approved" ? "Approved." : "Draft — not approved yet."}
          {issues.length > 0 && <span className="text-destructive"> The last check found {issues.length} thing{issues.length === 1 ? "" : "s"} to fix.</span>}
        </span>
        <span className="flex gap-2">
          <Link href={`/resumes/${resume.id}`} className="inline-flex h-8 items-center rounded-md px-3 text-muted-foreground hover:bg-muted">
            Back to editing
          </Link>
          <PrintButton />
        </span>
      </div>

      <article className="font-sans text-[10.5pt] leading-snug text-black">
        <header className="mb-4 border-b border-black/20 pb-3">
          <h1 className="font-heading text-[22pt] leading-tight">{profile.full_name || "Your name"}</h1>
          {content.headline && <p className="text-[11.5pt]">{content.headline}</p>}
          {contact.length > 0 && <p className="mt-1 text-[9.5pt] text-black/70">{contact.join(" · ")}</p>}
        </header>
        {content.summary && <p className="mb-4">{content.summary}</p>}
        {sections.map((s, i) => (
          <section key={i} className="mb-4 break-inside-avoid-page">
            <h2 className="mb-2 border-b border-black/15 pb-0.5 text-[10pt] font-semibold tracking-wide uppercase">{SECTION[s.kind] ?? "Other"}</h2>
            <div className="space-y-3">
              {s.items.map(({ entry, highlights }) => (
                <div key={entry.id} className="break-inside-avoid">
                  <div className="flex flex-wrap justify-between gap-x-4">
                    <p>
                      <span className="font-semibold">{entry.title}</span>
                      {entry.organization && <span>, {entry.organization}</span>}
                    </p>
                    <p className="text-black/70">{[dateRange(entry), entry.location].filter(Boolean).join(" · ")}</p>
                  </div>
                  {entry.summary && <p className="mt-0.5">{entry.summary}</p>}
                  {highlights.length > 0 && (
                    <ul className="mt-1 list-disc space-y-0.5 pl-5">
                      {highlights.map((h, j) => (
                        <li key={j}>{h}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </section>
        ))}
        {content.technologies.length > 0 && (
          <section className="break-inside-avoid">
            <h2 className="mb-2 border-b border-black/15 pb-0.5 text-[10pt] font-semibold tracking-wide uppercase">Technologies</h2>
            <p>{content.technologies.join(", ")}</p>
          </section>
        )}
      </article>
    </div>
  );
}

export default function ResumePrintPage(props: PageProps<"/resume-print/[id]">) {
  return (
    <main className="min-h-dvh bg-white">
      <style>{"@page { margin: 14mm 16mm; } @media print { body { background: white; } }"}</style>
      <Suspense fallback={<p className="p-10 text-sm text-muted-foreground">Loading…</p>}>
        <Preview {...props} />
      </Suspense>
    </main>
  );
}
