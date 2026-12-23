"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { FileText, Plus, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { addAnswer, draftCoverLetter } from "@/app/(app)/answers/actions";
import { setApplicationResume, tailorResume } from "@/app/(app)/resumes/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { libraryMatches } from "@/lib/materials/library";
import { ApprovalBadge } from "./grounding-report";
import { MaterialEditor, type MaterialView } from "./material-editor";

export type ResumeOption = { id: string; name: string; kind: string; status: string; forThisApplication: boolean };

const selectClass = "h-9 rounded-md border border-input bg-card px-2 text-sm";

export function ApplicationMaterials({
  applicationId,
  resumeId,
  suggestion,
  resumes,
  coverLetters,
  answers,
  library,
  templates,
  entryCount,
}: {
  applicationId: string;
  resumeId: string | null;
  /** The base résumé that fits this job's title, and why. */
  suggestion: { id: string; name: string; reason: string } | null;
  resumes: ResumeOption[];
  coverLetters: MaterialView[];
  answers: MaterialView[];
  library: { id: string; question: string | null; status: string }[];
  templates: { key: string; question: string }[];
  entryCount: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const bases = resumes.filter((r) => r.kind === "base");
  const usable = resumes.filter((r) => r.kind === "base" || r.forThisApplication);
  const current = resumes.find((r) => r.id === resumeId) ?? null;
  const [baseId, setBaseId] = useState(bases[0]?.id ?? "");
  const [question, setQuestion] = useState("");
  const suggestions = useMemo(() => (question.trim().length >= 4 ? libraryMatches(question, library).slice(0, 3) : []), [question, library]);

  const showNotes = (notes?: string[]) => {
    for (const n of notes ?? []) toast.info(n, { duration: 9000 });
  };
  const add = (input: { question?: string; templateKey?: string; libraryAnswerId?: string }) =>
    start(async () => {
      const r = await addAnswer({ applicationId, ...input });
      if (r.error) toast.error(r.error);
      else {
        setQuestion("");
        toast.success("Answer added");
        showNotes(r.notes);
      }
    });

  return (
    <div className="space-y-10">
      {entryCount === 0 && (
        <p role="note" className="rounded-md border border-amber-ink/30 bg-amber-wash/60 px-3 py-2 text-sm text-amber-ink">
          Your experience library is empty, so drafts will be mostly blanks to fill in.{" "}
          <Link href="/experience" className="font-medium underline underline-offset-2">
            Add your experience
          </Link>{" "}
          first.
        </p>
      )}

      <section aria-labelledby="resume-heading" className="space-y-3">
        <h3 id="resume-heading" className="text-lg">
          Résumé
        </h3>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1 text-xs text-muted-foreground">
            <label htmlFor="application-resume">Résumé for this application</label>
            <select
              id="application-resume"
              className={`${selectClass} min-w-56`}
              value={resumeId ?? ""}
              disabled={pending}
              onChange={(e) =>
                start(async () => {
                  const r = await setApplicationResume({ applicationId, resumeId: e.target.value || null });
                  if (r.error) toast.error(r.error);
                  else toast.success("Résumé saved");
                })
              }
            >
              <option value="">None chosen</option>
              {usable.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                  {r.kind === "tailored" ? " (tailored)" : ""}
                  {r.status === "approved" ? " ✓" : ""}
                </option>
              ))}
            </select>
          </div>
          {current && (
            <Link href={`/resumes/${current.id}`} className="inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">
              <FileText className="size-4" /> Open <ApprovalBadge status={current.status} />
            </Link>
          )}
        </div>
        {suggestion && (
          <p className="text-xs text-muted-foreground">
            {suggestion.id === resumeId ? (
              <>Matched to this role. {suggestion.reason}</>
            ) : (
              <>
                Suggested for this role: <span className="font-medium text-foreground">{suggestion.name}</span>. {suggestion.reason}{" "}
                <button
                  type="button"
                  className="font-medium text-foreground underline underline-offset-2 disabled:opacity-50"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const r = await setApplicationResume({ applicationId, resumeId: suggestion.id });
                      if (r.error) toast.error(r.error);
                      else toast.success("Résumé saved");
                    })
                  }
                >
                  Use it
                </button>
              </>
            )}
          </p>
        )}
        {bases.length > 0 ? (
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1 text-xs text-muted-foreground">
              <label htmlFor="tailor-base">Tailor from</label>
              <select id="tailor-base" className={selectClass} value={baseId} onChange={(e) => setBaseId(e.target.value)} disabled={pending}>
                {bases.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={pending || !baseId}
              onClick={() =>
                start(async () => {
                  const r = await tailorResume({ applicationId, baseResumeId: baseId });
                  if (r.error) toast.error(r.error);
                  else {
                    toast.success("Tailored résumé created");
                    router.push(`/resumes/${r.id}`);
                  }
                })
              }
            >
              <Wand2 className="size-4" /> Tailor for this job
            </Button>
            <p className="w-full text-xs text-muted-foreground">Reorders a copy toward this job&rsquo;s stack. It never adds or rewords anything.</p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No base résumé yet.{" "}
            <Link href="/resumes" className="underline underline-offset-2">
              Create one
            </Link>{" "}
            from your experience library to tailor it here.
          </p>
        )}
      </section>

      <section aria-labelledby="cover-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 id="cover-heading" className="text-lg">
            Cover letter
          </h3>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await draftCoverLetter(applicationId);
                if (r.error) toast.error(r.error);
                else {
                  toast.success("Cover letter drafted");
                  showNotes(r.notes);
                }
              })
            }
          >
            <Wand2 className="size-3.5" /> {coverLetters.length ? "Draft another" : "Draft from your library"}
          </Button>
        </div>
        {coverLetters.length === 0 && <p className="text-sm text-muted-foreground">No cover letter yet. A draft quotes your library and leaves the &ldquo;why&rdquo; to you.</p>}
        {coverLetters.map((m) => (
          <MaterialEditor key={`${m.id}:${m.status}:${m.body.length}`} material={m} label="Cover letter" />
        ))}
      </section>

      <section aria-labelledby="answers-heading" className="space-y-3">
        <h3 id="answers-heading" className="text-lg">
          Application questions
        </h3>
        {answers.map((m) => (
          <MaterialEditor key={`${m.id}:${m.status}:${m.body.length}`} material={m} label="Answer" />
        ))}
        <div className="space-y-3 rounded-lg border border-dashed border-border p-4">
          <div className="space-y-1.5">
            <Label htmlFor="new-question">Add a question from the application form</Label>
            <div className="flex flex-wrap gap-2">
              <Input id="new-question" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={1000} placeholder="e.g. What is your notice period?" className="min-w-64 flex-1 bg-card" />
              <Button type="button" disabled={pending || !question.trim()} onClick={() => add({ question })}>
                <Plus className="size-4" /> Add
              </Button>
            </div>
          </div>
          {suggestions.length > 0 && (
            <div className="space-y-1.5" aria-label="From your answer library">
              <p className="text-xs text-muted-foreground">You&rsquo;ve answered something like this before:</p>
              {suggestions.map((s) => (
                <Button key={s.id} type="button" size="sm" variant="secondary" disabled={pending} onClick={() => add({ question, libraryAnswerId: s.id })}>
                  Use your answer to &ldquo;{s.question}&rdquo;
                </Button>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-1 text-xs text-muted-foreground">
            <label htmlFor="answer-template">Or start from a common question</label>
            <select
              id="answer-template"
              className={`${selectClass} max-w-md`}
              value=""
              disabled={pending}
              onChange={(e) => {
                if (e.target.value) add({ templateKey: e.target.value });
              }}
            >
              <option value="">Choose a question…</option>
              {templates.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.question}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>
    </div>
  );
}
