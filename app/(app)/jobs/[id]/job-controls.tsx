"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ELIGIBILITY, ELIGIBILITY_LABELS, RELEVANCE, RELEVANCE_LABELS } from "@/lib/domain";
import { saveJobNotes, setEligibilityOverride, setRelevanceOverride } from "../actions";

export function RelevanceOverride({ jobId, override }: { jobId: string; override: string | null }) {
  const [pending, start] = useTransition();
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      Your call
      {/* Labelled by the wrapping <label>. ux-lint-disable-next-line select-without-label */}
      <select
        className="h-8 rounded-md border border-input bg-card px-2 text-sm text-foreground disabled:opacity-60"
        defaultValue={override ?? ""}
        disabled={pending}
        onChange={(e) => {
          const value = e.target.value || null;
          start(async () => {
            const r = await setRelevanceOverride(jobId, value);
            if (r?.error) toast.error(r.error);
            else toast.success(value ? `Marked ${RELEVANCE_LABELS[value as keyof typeof RELEVANCE_LABELS]}` : "Using the automatic category");
          });
        }}
      >
        <option value="">Use automatic category</option>
        {RELEVANCE.map((r) => (
          <option key={r} value={r}>
            {RELEVANCE_LABELS[r]}
          </option>
        ))}
      </select>
    </label>
  );
}

export function EligibilityOverride({ jobId, override }: { jobId: string; override: string | null }) {
  const [pending, start] = useTransition();
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      Your verdict
      {/* Labelled by the wrapping <label>. ux-lint-disable-next-line select-without-label */}
      <select
        className="h-8 rounded-md border border-input bg-card px-2 text-sm text-foreground disabled:opacity-60"
        defaultValue={override ?? ""}
        disabled={pending}
        onChange={(e) => {
          const value = e.target.value || null;
          start(async () => {
            const r = await setEligibilityOverride(jobId, value);
            if (r?.error) toast.error(r.error);
            else toast.success(value ? `Marked ${ELIGIBILITY_LABELS[value as keyof typeof ELIGIBILITY_LABELS].toLowerCase()}` : "Using the automatic check");
          });
        }}
      >
        <option value="">Use automatic check</option>
        {ELIGIBILITY.map((e) => (
          <option key={e} value={e}>
            {ELIGIBILITY_LABELS[e]}
          </option>
        ))}
      </select>
    </label>
  );
}

export function JobNotes({ jobId, notes }: { jobId: string; notes: string | null }) {
  const [value, setValue] = useState(notes ?? "");
  const [saved, setSaved] = useState(notes ?? "");
  const [pending, start] = useTransition();
  const dirty = value !== saved;
  return (
    <div className="space-y-2">
      <label htmlFor="job-notes" className="sr-only">
        Notes
      </label>
      <Textarea
        id="job-notes"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        rows={5}
        placeholder="Who referred you, what stood out, questions to ask…"
        className="bg-card text-sm"
      />
      <div className="flex items-center gap-3">
        <Button
          size="sm"
          variant="secondary"
          disabled={!dirty || pending}
          onClick={() =>
            start(async () => {
              const r = await saveJobNotes(jobId, value);
              if (r?.error) toast.error(r.error);
              else {
                setSaved(value);
                toast.success("Notes saved");
              }
            })
          }
        >
          {pending ? "Saving…" : "Save notes"}
        </Button>
        {dirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
      </div>
    </div>
  );
}
