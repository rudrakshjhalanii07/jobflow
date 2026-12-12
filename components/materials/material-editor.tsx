"use client";

import { useActionState, useState, useTransition } from "react";
import { BookmarkPlus, Copy, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { approveMaterial, deleteMaterial, saveAnswerToLibrary, saveMaterial, unapproveMaterial } from "@/app/(app)/answers/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Grounding } from "@/lib/materials/grounding";
import { ApprovalBadge, GroundingReport } from "./grounding-report";

export type MaterialView = {
  id: string;
  kind: "cover_letter" | "answer";
  question: string | null;
  body: string;
  status: string;
  origin: string;
  applicationId: string | null;
  grounding: Grounding | null;
};

const ORIGIN_LABELS: Record<string, string> = { template: "Drafted from a template", library: "From your answer library", manual: "Written by you" };

/**
 * One cover letter or answer: edit, check, approve. Approval re-checks the
 * text on the server; with problems it asks again ("Approve anyway").
 * Copy puts the text on your clipboard; JobFlow never sends it anywhere.
 */
export function MaterialEditor({ material, label }: { material: MaterialView; label: string }) {
  const [pending, start] = useTransition();
  const [dirty, setDirty] = useState(false);
  const [blocked, setBlocked] = useState<string[] | null>(null);
  // Controlled, so a save that fails keeps what you typed (React resets uncontrolled fields after an action).
  const [question, setQuestion] = useState(material.question ?? "");
  const [body, setBody] = useState(material.body);
  const [state, action, saving] = useActionState(async (prev: Awaited<ReturnType<typeof saveMaterial>>, formData: FormData) => {
    const r = await saveMaterial(prev, formData);
    if (r.ok) {
      setDirty(false);
      setBlocked(null);
      toast.success(`${label} saved`);
    } else if (r.error) toast.error(r.error);
    return r;
  }, {});
  const err = state.fieldErrors ?? {};
  const f = (s: string) => `${s}-${material.id}`;

  const approve = (override: boolean) =>
    start(async () => {
      const r = await approveMaterial({ materialId: material.id, override });
      if (r.ok) {
        setBlocked(null);
        toast.success(override ? `${label} approved despite the check` : `${label} approved`);
      } else {
        if (r.issues) setBlocked(r.issues);
        toast.error(r.error ?? "Could not approve");
      }
    });
  const run = (fn: () => Promise<{ ok?: boolean; error?: string }>, message: string) =>
    start(async () => {
      const r = await fn();
      if (r.error) toast.error(r.error);
      else toast.success(message);
    });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(body);
      toast.success("Copied");
    } catch {
      toast.error("Your browser blocked the clipboard. Select the text and copy it instead.");
    }
  };

  return (
    <article className="space-y-3 rounded-lg border border-border bg-card p-4" aria-label={material.question ?? label}>
      <div className="flex flex-wrap items-center gap-2">
        <ApprovalBadge status={material.status} />
        <span className="text-xs text-muted-foreground">{ORIGIN_LABELS[material.origin] ?? material.origin}</span>
      </div>
      <form action={action} onChange={() => setDirty(true)} className="space-y-3">
        <input type="hidden" name="materialId" value={material.id} />
        {material.kind === "answer" && (
          <div className="space-y-1.5">
            <Label htmlFor={f("question")}>Question</Label>
            <Input id={f("question")} name="question" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={1000} aria-invalid={Boolean(err.question)} className="bg-background" />
            {err.question && <p className="text-xs text-destructive">{err.question}</p>}
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor={f("body")}>{material.kind === "answer" ? "Answer" : label}</Label>
          <Textarea
            id={f("body")}
            name="body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={material.kind === "cover_letter" ? 14 : 5}
            className="bg-background text-sm leading-relaxed"
            aria-invalid={Boolean(err.body)}
          />
          {err.body && <p className="text-xs text-destructive">{err.body}</p>}
          <p className="text-xs text-muted-foreground">Parts in [[double brackets]] are for you to write. Editing approved text makes it a draft again.</p>
        </div>
        <GroundingReport grounding={material.grounding} />
        {blocked && (
          <div role="alert" className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <p>The check found {blocked.length === 1 ? "something it can't trace" : `${blocked.length} things it can't trace`} to your library. Fix {blocked.length === 1 ? "it" : "them"}, or approve anyway if you&rsquo;re sure.</p>
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => approve(true)}>
              Approve anyway
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" disabled={saving || pending}>
            {saving ? "Saving…" : "Save"}
          </Button>
          {material.status === "approved" ? (
            <Button type="button" size="sm" variant="outline" disabled={pending || dirty} onClick={() => run(() => unapproveMaterial(material.id), "Back to draft")}>
              Back to draft
            </Button>
          ) : (
            <Button type="button" size="sm" variant="outline" disabled={pending || dirty} title={dirty ? "Save first" : undefined} onClick={() => approve(false)}>
              Approve
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" disabled={dirty} title={dirty ? "Save first" : undefined} onClick={copy}>
            <Copy className="size-3.5" /> Copy
          </Button>
          {material.kind === "answer" && material.applicationId && (
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => saveAnswerToLibrary(material.id), "Saved to your answer library")}>
              <BookmarkPlus className="size-3.5" /> Save to library
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ml-auto text-muted-foreground hover:text-destructive"
            disabled={pending}
            onClick={() => {
              if (confirm(`Delete this ${material.kind === "answer" ? "answer" : "cover letter"}?`)) run(() => deleteMaterial(material.id), "Deleted");
            }}
          >
            <Trash2 className="size-3.5" /> Delete
          </Button>
          {dirty && !saving && <span className="w-full text-xs text-muted-foreground">Unsaved changes</span>}
        </div>
      </form>
    </article>
  );
}
