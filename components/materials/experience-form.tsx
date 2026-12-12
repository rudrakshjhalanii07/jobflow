"use client";

import { useActionState, useState, useTransition } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteExperienceEntry, saveExperienceEntry } from "@/app/(app)/experience/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { dateRange, EXPERIENCE_KIND_LABELS, EXPERIENCE_KINDS, type ExperienceEntry, type ExperienceKind } from "@/lib/materials/experience";

type Values = {
  id: string;
  kind: string;
  title: string;
  organization: string;
  location: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
  summary: string;
  highlights: string;
  technologies: string;
  url: string;
};

const EMPTY: Values = { id: "", kind: "role", title: "", organization: "", location: "", startDate: "", endDate: "", isCurrent: false, summary: "", highlights: "", technologies: "", url: "" };

function toValues(e: ExperienceEntry): Values {
  return {
    id: e.id,
    kind: e.kind,
    title: e.title,
    organization: e.organization ?? "",
    location: e.location ?? "",
    startDate: e.start_date?.slice(0, 7) ?? "",
    endDate: e.end_date?.slice(0, 7) ?? "",
    isCurrent: e.is_current,
    summary: e.summary ?? "",
    highlights: e.highlights.join("\n"),
    technologies: e.technologies.join(", "),
    url: e.url ?? "",
  };
}

const ORG_LABEL: Record<ExperienceKind, string> = {
  role: "Company",
  project: "For (optional)",
  education: "School",
  certification: "Issued by",
  award: "Given by",
  other: "Organisation",
};

/** Add or edit one entry. Fields are controlled, so a failed save keeps what you typed. */
export function ExperienceForm({ entry, onDone }: { entry?: ExperienceEntry; onDone?: () => void }) {
  const [v, setV] = useState<Values>(entry ? toValues(entry) : EMPTY);
  const set = <K extends keyof Values>(k: K, value: Values[K]) => setV((cur) => ({ ...cur, [k]: value }));
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof saveExperienceEntry>>, formData: FormData) => {
    const r = await saveExperienceEntry(prev, formData);
    if (r.ok) {
      toast.success(entry ? "Entry saved" : "Entry added");
      if (!entry) setV({ ...EMPTY, kind: v.kind });
      onDone?.();
    } else if (r.error) toast.error(r.error);
    return r;
  }, {});
  const err = state.fieldErrors ?? {};
  const p = entry?.id ?? "new";
  const kind = (EXPERIENCE_KINDS as readonly string[]).includes(v.kind) ? (v.kind as ExperienceKind) : "other";

  const text = (k: "title" | "organization" | "location" | "url", label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`${k}-${p}`}>{label}</Label>
      <Input id={`${k}-${p}`} name={k} value={v[k]} onChange={(e) => set(k, e.target.value)} aria-invalid={Boolean(err[k])} className="bg-card" {...props} />
      {err[k] && <p className="text-xs text-destructive">{err[k]}</p>}
    </div>
  );

  return (
    <form action={action} className="space-y-4" aria-label={entry ? `Edit ${entry.title}` : "Add an entry"}>
      <input type="hidden" name="id" value={v.id} />
      <div className="grid gap-4 sm:grid-cols-[10rem_1fr_1fr]">
        <div className="space-y-1.5">
          <Label htmlFor={`kind-${p}`}>Kind</Label>
          <select id={`kind-${p}`} name="kind" value={v.kind} onChange={(e) => set("kind", e.target.value)} className="h-9 w-full rounded-md border border-input bg-card px-2 text-sm">
            {EXPERIENCE_KINDS.map((k) => (
              <option key={k} value={k}>
                {EXPERIENCE_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
        {text("title", kind === "role" ? "Job title" : kind === "education" ? "Degree or course" : "Title", { required: true, maxLength: 200 })}
        {text("organization", ORG_LABEL[kind], { maxLength: 200 })}
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto_1fr]">
        <div className="space-y-1.5">
          <Label htmlFor={`startDate-${p}`}>From</Label>
          <Input id={`startDate-${p}`} name="startDate" type="month" value={v.startDate} onChange={(e) => set("startDate", e.target.value)} className="bg-card" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`endDate-${p}`}>To</Label>
          <Input id={`endDate-${p}`} name="endDate" type="month" value={v.isCurrent ? "" : v.endDate} disabled={v.isCurrent} onChange={(e) => set("endDate", e.target.value)} aria-invalid={Boolean(err.endDate)} className="bg-card" />
          {err.endDate && <p className="text-xs text-destructive">{err.endDate}</p>}
        </div>
        <div className="flex items-center gap-2 pb-2 sm:self-end">
          <input type="checkbox" id={`isCurrent-${p}`} name="isCurrent" checked={v.isCurrent} onChange={(e) => set("isCurrent", e.target.checked)} className="size-4 accent-[var(--brand)]" />
          <Label htmlFor={`isCurrent-${p}`} className="font-normal">
            Current
          </Label>
        </div>
        {text("location", "Location", { maxLength: 200 })}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`summary-${p}`}>Summary</Label>
        <Textarea id={`summary-${p}`} name="summary" value={v.summary} onChange={(e) => set("summary", e.target.value)} rows={2} maxLength={2000} className="bg-card text-sm" placeholder="One or two sentences on what this was." />
        {err.summary && <p className="text-xs text-destructive">{err.summary}</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`highlights-${p}`}>Highlights</Label>
        <Textarea
          id={`highlights-${p}`}
          name="highlights"
          value={v.highlights}
          onChange={(e) => set("highlights", e.target.value)}
          rows={5}
          className="bg-card text-sm leading-relaxed"
          aria-describedby={`highlights-hint-${p}`}
          placeholder={"One per line, as you'd put it on a résumé.\nCut checkout time by 30% by caching prices in Redis"}
        />
        <p id={`highlights-hint-${p}`} className="text-xs text-muted-foreground">
          One per line. Résumés and drafts quote these word for word, so write only what you&rsquo;d stand behind in an interview.
        </p>
        {err.highlights && <p className="text-xs text-destructive">{err.highlights}</p>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`technologies-${p}`}>Technologies</Label>
          <Input id={`technologies-${p}`} name="technologies" value={v.technologies} onChange={(e) => set("technologies", e.target.value)} placeholder="React, Node.js, PostgreSQL" className="bg-card" />
          {err.technologies && <p className="text-xs text-destructive">{err.technologies}</p>}
        </div>
        {text("url", "Link", { type: "url", placeholder: "https://", maxLength: 500 })}
      </div>
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : entry ? "Save entry" : "Add entry"}
        </Button>
        {onDone && (
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

/** One entry as it reads in the library, with Edit and Delete. */
export function ExperienceCard({ entry }: { entry: ExperienceEntry }) {
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  if (editing) {
    return (
      <li className="rounded-lg border border-border bg-background p-4">
        <ExperienceForm entry={entry} onDone={() => setEditing(false)} />
      </li>
    );
  }
  const range = dateRange(entry);
  return (
    <li className="group rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">
            {entry.title}
            {entry.organization && <span className="font-normal text-muted-foreground"> · {entry.organization}</span>}
          </p>
          {(range || entry.location) && <p className="text-xs text-muted-foreground">{[range, entry.location].filter(Boolean).join(" · ")}</p>}
        </div>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)} aria-label={`Edit ${entry.title}`}>
            <Pencil className="size-3.5" /> Edit
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground hover:text-destructive"
            disabled={pending}
            aria-label={`Delete ${entry.title}`}
            onClick={() => {
              if (!confirm(`Delete “${entry.title}”? Résumés that quote it will flag the missing lines until you update them.`)) return;
              start(async () => {
                const r = await deleteExperienceEntry(entry.id);
                if (r.error) toast.error(r.error);
                else toast.success("Entry deleted");
              });
            }}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </div>
      {entry.summary && <p className="mt-2 text-sm">{entry.summary}</p>}
      {entry.highlights.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {entry.highlights.map((h, i) => (
            <li key={i}>{h}</li>
          ))}
        </ul>
      )}
      {entry.technologies.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{entry.technologies.join(" · ")}</p>}
    </li>
  );
}
