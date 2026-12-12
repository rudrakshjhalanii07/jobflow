"use client";

import { useActionState, useState, useTransition } from "react";
import { toast } from "sonner";
import { approveResume, saveResume, unapproveResume } from "@/app/(app)/resumes/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Grounding } from "@/lib/materials/grounding";
import { GroundingReport } from "./grounding-report";

export type EditorEntry = {
  id: string;
  title: string;
  meta: string; // organisation · dates
  kindLabel: string;
  /** Highlights in display order: the résumé's chosen ones first, in its order, then the rest of the library's. */
  highlights: { text: string; inLibrary: boolean }[];
};

export type EditorValues = {
  name: string;
  headline: string;
  summary: string;
  technologies: string;
  selected: string[]; // entry ids in the résumé
  chosen: Record<string, string[]>; // entry id → chosen highlight texts
};

/**
 * Choose what a résumé shows. Highlights are checkboxes over the library's
 * own lines, so the résumé quotes them; there is nowhere to retype them.
 * Controlled, so a failed save keeps your choices.
 */
export function ResumeEditor({ resumeId, status, entries, values, grounding }: { resumeId: string; status: string; entries: EditorEntry[]; values: EditorValues; grounding: Grounding | null }) {
  const [name, setName] = useState(values.name);
  const [headline, setHeadline] = useState(values.headline);
  const [summary, setSummary] = useState(values.summary);
  const [technologies, setTechnologies] = useState(values.technologies);
  const [selected, setSelected] = useState(new Set(values.selected));
  const [chosen, setChosen] = useState<Record<string, Set<string>>>(Object.fromEntries(Object.entries(values.chosen).map(([k, v]) => [k, new Set(v)])));
  const [dirty, setDirty] = useState(false);
  const [blocked, setBlocked] = useState<string[] | null>(null);
  const [pending, start] = useTransition();
  const [state, action, saving] = useActionState(async (prev: Awaited<ReturnType<typeof saveResume>>, formData: FormData) => {
    const r = await saveResume(prev, formData);
    if (r.ok) {
      setDirty(false);
      setBlocked(null);
      toast.success("Résumé saved");
    } else if (r.error) toast.error(r.error);
    return r;
  }, {});
  const err = state.fieldErrors ?? {};

  const toggleEntry = (id: string, on: boolean) => {
    setSelected((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    setDirty(true);
  };
  const toggleHighlight = (id: string, text: string, on: boolean) => {
    setChosen((cur) => {
      const set = new Set(cur[id] ?? []);
      if (on) set.add(text);
      else set.delete(text);
      return { ...cur, [id]: set };
    });
    setDirty(true);
  };
  const approve = (override: boolean) =>
    start(async () => {
      const r = await approveResume({ resumeId, override });
      if (r.ok) {
        setBlocked(null);
        toast.success(override ? "Approved despite the check" : "Résumé approved");
      } else {
        if (r.issues) setBlocked(r.issues);
        toast.error(r.error ?? "Could not approve");
      }
    });

  return (
    <form action={action} className="space-y-8" aria-label="Résumé contents">
      <input type="hidden" name="resumeId" value={resumeId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="name">Name</Label>
          <Input id="name" name="name" value={name} onChange={(e) => (setName(e.target.value), setDirty(true))} maxLength={120} aria-invalid={Boolean(err.name)} className="bg-card" />
          {err.name && <p className="text-xs text-destructive">{err.name}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="headline">Headline</Label>
          <Input id="headline" name="headline" value={headline} onChange={(e) => (setHeadline(e.target.value), setDirty(true))} maxLength={200} placeholder="e.g. Backend engineer" className="bg-card" />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="summary">Summary</Label>
        <Textarea id="summary" name="summary" value={summary} onChange={(e) => (setSummary(e.target.value), setDirty(true))} rows={3} maxLength={2000} className="bg-card text-sm leading-relaxed" />
        <p className="text-xs text-muted-foreground">Checked against your library like everything else: numbers and technologies here must appear in an entry.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="technologies">Technologies</Label>
        <Input id="technologies" name="technologies" value={technologies} onChange={(e) => (setTechnologies(e.target.value), setDirty(true))} className="bg-card" />
      </div>

      <fieldset className="space-y-3">
        <legend className="mb-2 text-lg">Entries and highlights</legend>
        {entries.length === 0 && <p className="text-sm text-muted-foreground">Your experience library is empty. Add entries under Experience first.</p>}
        {entries.map((e) => {
          const on = selected.has(e.id);
          return (
            <div key={e.id} className="rounded-lg border border-border bg-card p-4">
              <label className="flex items-start gap-2.5">
                <input type="checkbox" name="entries" value={e.id} checked={on} onChange={(ev) => toggleEntry(e.id, ev.target.checked)} className="mt-1 size-4 accent-[var(--brand)]" />
                <span className="min-w-0">
                  <span className="font-medium">{e.title}</span>
                  <span className="block text-xs text-muted-foreground">{[e.kindLabel, e.meta].filter(Boolean).join(" · ")}</span>
                </span>
              </label>
              {on && e.highlights.length > 0 && (
                <ul className="mt-3 space-y-1.5 pl-6">
                  {e.highlights.map((h) => (
                    <li key={h.text}>
                      <label className="flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          name={`highlights.${e.id}`}
                          value={h.text}
                          checked={chosen[e.id]?.has(h.text) ?? false}
                          onChange={(ev) => toggleHighlight(e.id, h.text, ev.target.checked)}
                          className="mt-0.5 size-4 shrink-0 accent-[var(--brand)]"
                        />
                        <span className={h.inLibrary ? undefined : "text-destructive line-through"}>
                          {h.text}
                          {!h.inLibrary && <span className="ml-1 text-xs no-underline">(no longer in your library — untick it)</span>}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </fieldset>

      <div className="space-y-3 border-t border-border pt-5">
        <GroundingReport grounding={grounding} />
        {blocked && (
          <div role="alert" className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <p>The check found {blocked.length === 1 ? "something it can't trace" : `${blocked.length} things it can't trace`} to your library. Fix {blocked.length === 1 ? "it" : "them"}, or approve anyway if you&rsquo;re sure.</p>
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => approve(true)}>
              Approve anyway
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={saving || pending}>
            {saving ? "Saving…" : "Save résumé"}
          </Button>
          {status === "approved" ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending || dirty}
              onClick={() =>
                start(async () => {
                  const r = await unapproveResume(resumeId);
                  if (r.error) toast.error(r.error);
                  else toast.success("Back to draft");
                })
              }
            >
              Back to draft
            </Button>
          ) : (
            <Button type="button" variant="outline" disabled={pending || dirty} title={dirty ? "Save first" : undefined} onClick={() => approve(false)}>
              Approve
            </Button>
          )}
          {dirty && !saving && <span className="text-xs text-muted-foreground">Unsaved changes. Saving an approved résumé makes it a draft again.</span>}
        </div>
      </div>
    </form>
  );
}
