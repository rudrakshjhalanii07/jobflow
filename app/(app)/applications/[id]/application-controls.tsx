"use client";

import { useActionState, useState, useTransition } from "react";
import { Check, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { APPLICATION_CHANNEL_LABELS, APPLICATION_CHANNELS, APPLICATION_DATE_KINDS, APPLICATION_DATE_LABELS, type EmployerMode } from "@/lib/applications/schema";
import { cn } from "@/lib/utils";
import { RoundNote } from "@/components/interviews/round-note";
import {
  addApplicationDate,
  deleteApplication,
  deleteApplicationDate,
  saveApplicationDetails,
  saveApplicationPeople,
  setApplicationDateDone,
} from "../actions";

const fieldClass = "bg-card";

export type DetailsValues = {
  appliedAt: string; // YYYY-MM-DD or ""
  resumeVersion: string;
  salaryExpectation: string;
  coverLetter: string;
  notes: string;
};

export function ApplicationDetailsForm({ applicationId, values }: { applicationId: string; values: DetailsValues }) {
  const [dirty, setDirty] = useState(false);
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof saveApplicationDetails>>, formData: FormData) => {
    const result = await saveApplicationDetails(prev, formData);
    if (result.ok) {
      toast.success("Application saved");
      setDirty(false);
    } else if (result.error) toast.error(result.error);
    return result;
  }, {});
  const err = state.fieldErrors ?? {};

  const field = (name: keyof DetailsValues, label: string, hint?: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} defaultValue={values[name]} aria-invalid={Boolean(err[name])} aria-describedby={hint ? `${name}-hint` : undefined} className={fieldClass} {...props} />
      {hint && (
        <p id={`${name}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {err[name] && <p className="text-xs text-destructive">{err[name]}</p>}
    </div>
  );

  return (
    <form action={action} onChange={() => setDirty(true)} className="space-y-5" aria-label="Application details">
      <input type="hidden" name="applicationId" value={applicationId} />
      <div className="grid gap-4 sm:grid-cols-3">
        {field("appliedAt", "Date applied", undefined, { type: "date" })}
        {field("resumeVersion", "Résumé version", "Which file or variant you sent", { placeholder: "e.g. v4 backend", maxLength: 200 })}
        {field("salaryExpectation", "Salary expectation", "What you asked for, as you said it", { placeholder: "e.g. 24 LPA", maxLength: 200 })}
      </div>
      {/* Cover letters live under Materials since 5A-3; this keeps one pasted before then editable. */}
      {values.coverLetter ? (
        <div className="space-y-1.5">
          <Label htmlFor="coverLetter">Cover letter (pasted earlier)</Label>
          <Textarea id="coverLetter" name="coverLetter" defaultValue={values.coverLetter} rows={8} className={cn(fieldClass, "text-sm leading-relaxed")} />
          {err.coverLetter && <p className="text-xs text-destructive">{err.coverLetter}</p>}
        </div>
      ) : (
        <input type="hidden" name="coverLetter" value="" />
      )}
      <div className="space-y-1.5">
        <Label htmlFor="notes">Notes</Label>
        <Textarea id="notes" name="notes" defaultValue={values.notes} rows={5} className={cn(fieldClass, "text-sm")} placeholder="Who you spoke to, what they asked, what to prepare…" />
        {err.notes && <p className="text-xs text-destructive">{err.notes}</p>}
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save details"}
        </Button>
        {dirty && !pending && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
      </div>
    </form>
  );
}

export type DateRow = { id: string; kind: string; title: string; when: string; status: string; note: string | null; past: boolean };

export function ApplicationDates({ applicationId, dates }: { applicationId: string; dates: DateRow[] }) {
  const [pending, start] = useTransition();
  const [kind, setKind] = useState<(typeof APPLICATION_DATE_KINDS)[number]>("interview");
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const add = () =>
    start(async () => {
      // A datetime-local value has no zone; the browser reads it as local time.
      const parsed = when ? new Date(when) : null;
      const dueAt = parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null;
      if (!dueAt) {
        setErrors({ dueAt: "Pick a date and time" });
        return;
      }
      const r = await addApplicationDate({ applicationId, kind, title: title || APPLICATION_DATE_LABELS[kind], dueAt });
      if (r.error) {
        setErrors(r.fieldErrors ?? {});
        toast.error(r.error);
        return;
      }
      setErrors({});
      setTitle("");
      setWhen("");
      toast.success(`${APPLICATION_DATE_LABELS[kind]} added`);
    });

  const run = (fn: () => Promise<{ error?: string }>, message: string) =>
    start(async () => {
      const r = await fn();
      if (r.error) toast.error(r.error);
      else toast.success(message);
    });

  return (
    <div className="space-y-4">
      {dates.length === 0 ? (
        <p className="text-sm text-muted-foreground">No interviews or follow-ups yet.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border" aria-label="Interviews and follow-ups">
          {dates.map((d) => {
            const done = d.status === "done" || d.status === "dismissed";
            return (
              <li key={d.id} className="flex items-start justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <div className={cn(done && "text-muted-foreground line-through decoration-muted-foreground/50")}>
                    <p>
                      <span className="mr-2 inline-flex h-5 items-center rounded bg-muted px-1.5 text-xs text-muted-foreground no-underline">
                        {APPLICATION_DATE_LABELS[d.kind as keyof typeof APPLICATION_DATE_LABELS] ?? d.kind}
                      </span>
                      <span className="font-medium">{d.title}</span>
                    </p>
                    <p className={cn("text-muted-foreground", !done && d.past && "font-medium text-amber-ink")}>
                      {d.when}
                      {!done && d.past && (d.kind === "application_follow_up" ? " · due" : " · passed")}
                    </p>
                  </div>
                  {d.kind === "interview" && <RoundNote reminderId={d.id} title={d.title} note={d.note} />}
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={pending}
                    title={done ? "Mark as not done" : "Mark as done"}
                    aria-label={`${done ? "Reopen" : "Mark done"}: ${d.title}`}
                    onClick={() => run(() => setApplicationDateDone(d.id, !done), done ? "Reopened" : "Marked done")}
                  >
                    {done ? <RotateCcw /> : <Check />}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={pending}
                    title="Remove"
                    aria-label={`Remove: ${d.title}`}
                    onClick={() => run(() => deleteApplicationDate(d.id), "Removed")}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <fieldset className="space-y-3 rounded-md border border-border bg-card/50 p-3">
        <legend className="px-1 text-sm font-medium">Add a date</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Kind">
          {APPLICATION_DATE_KINDS.map((k) => (
            <Button key={k} type="button" size="sm" variant={kind === k ? "secondary" : "ghost"} role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>
              {APPLICATION_DATE_LABELS[k]}
            </Button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="date-title">Name</Label>
            <Input id="date-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder={kind === "interview" ? "e.g. Technical round" : "e.g. Email the recruiter"} className="bg-card" />
            {errors.title && <p className="text-xs text-destructive">{errors.title}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="date-when">When</Label>
            <Input id="date-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} aria-invalid={Boolean(errors.dueAt)} className="bg-card" />
            {errors.dueAt && <p className="text-xs text-destructive">{errors.dueAt}</p>}
          </div>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={add}>
          Add {APPLICATION_DATE_LABELS[kind].toLowerCase()}
        </Button>
      </fieldset>
    </div>
  );
}

export function DeleteApplication({ applicationId }: { applicationId: string }) {
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  if (!confirming) {
    return (
      <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setConfirming(true)}>
        <Trash2 /> Delete application
      </Button>
    );
  }
  return (
    <div role="alertdialog" aria-label="Confirm delete" className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
      <p>Delete this application, its dates and its history? The job itself stays.</p>
      <div className="flex gap-2">
        <Button
          variant="destructive"
          size="sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await deleteApplication(applicationId);
              if (r?.error) toast.error(r.error);
            })
          }
        >
          {pending ? "Deleting…" : "Delete"}
        </Button>
        <Button variant="ghost" size="sm" disabled={pending} onClick={() => setConfirming(false)}>
          Keep it
        </Button>
      </div>
    </div>
  );
}

// --- who's involved -------------------------------------------------------------

export type PeopleValues = {
  channel: string;
  employerMode: EmployerMode;
  employerName: string;
  agencyName: string;
  recruiterName: string;
  recruiterEmail: string;
  recruiterLinkedin: string;
};

const selectClass =
  "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40";

/**
 * Employer, agency and recruiter are separate facts. "Not disclosed" means the
 * agency hasn't named its client: no employer is stored, never a guess.
 */
export function ApplicationPeopleForm({
  applicationId,
  postingCompany,
  values,
  suggested = null,
}: {
  applicationId: string;
  postingCompany: string;
  values: PeopleValues;
  /** Set when the values were filled in from the posting and nothing is saved yet. */
  suggested?: string | null;
}) {
  const [mode, setMode] = useState<EmployerMode>(values.employerMode);
  const [dirty, setDirty] = useState(false);
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof saveApplicationPeople>>, formData: FormData) => {
    const result = await saveApplicationPeople(prev, formData);
    if (result.ok) {
      toast.success("Saved who's involved");
      setDirty(false);
    } else if (result.error) toast.error(result.error);
    return result;
  }, {});
  const err = state.fieldErrors ?? {};
  const error = (name: string) => err[name] && <p className="text-xs text-destructive">{err[name]}</p>;

  return (
    <form action={action} onChange={() => setDirty(true)} className="space-y-5" aria-label="Who's involved">
      <input type="hidden" name="applicationId" value={applicationId} />
      {suggested && (
        <p role="note" className="rounded-md bg-amber-wash/60 px-3 py-2 text-sm text-amber-ink">
          Filled in from the posting: {suggested} Nothing is saved until you check it and press Save.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="channel">How you applied</Label>
          <select id="channel" name="channel" defaultValue={values.channel} className={selectClass}>
            <option value="">Not recorded</option>
            {APPLICATION_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {APPLICATION_CHANNEL_LABELS[c]}
              </option>
            ))}
          </select>
          {error("channel")}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agencyName">Recruiting agency</Label>
          <Input id="agencyName" name="agencyName" defaultValue={values.agencyName} maxLength={200} placeholder="None" aria-invalid={Boolean(err.agencyName)} className={fieldClass} />
          {error("agencyName")}
        </div>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Employer</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {(
            [
              ["posting", `${postingCompany} (from the posting)`],
              ["named", "Another company"],
              ["undisclosed", "Not disclosed"],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="inline-flex items-center gap-2">
              <input type="radio" name="employerMode" value={value} checked={mode === value} onChange={() => setMode(value)} className="accent-brand" />
              {label}
            </label>
          ))}
        </div>
        {mode === "named" && (
          <div className="max-w-sm space-y-1.5">
            <Label htmlFor="employerName" className="sr-only">
              Employer name
            </Label>
            <Input id="employerName" name="employerName" defaultValue={values.employerName} maxLength={200} placeholder="The company you'd work for" aria-invalid={Boolean(err.employerName)} className={fieldClass} />
            {error("employerName")}
          </div>
        )}
        {mode === "undisclosed" && <p className="text-xs text-muted-foreground">The agency hasn&rsquo;t named its client. No employer is recorded until you know it.</p>}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="sr-only">Recruiter</legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="recruiterName">Recruiter name</Label>
            <Input id="recruiterName" name="recruiterName" defaultValue={values.recruiterName} maxLength={200} aria-invalid={Boolean(err.recruiterName)} className={fieldClass} />
            {error("recruiterName")}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="recruiterEmail">Recruiter email</Label>
            <Input id="recruiterEmail" name="recruiterEmail" type="email" defaultValue={values.recruiterEmail} maxLength={320} aria-invalid={Boolean(err.recruiterEmail)} className={fieldClass} />
            {error("recruiterEmail")}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="recruiterLinkedin">Recruiter LinkedIn</Label>
            <Input id="recruiterLinkedin" name="recruiterLinkedin" type="url" defaultValue={values.recruiterLinkedin} maxLength={500} placeholder="https://" aria-invalid={Boolean(err.recruiterLinkedin)} className={fieldClass} />
            {error("recruiterLinkedin")}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Saved as a contact. Clearing the name unlinks the recruiter and keeps the contact.</p>
      </fieldset>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending} variant="outline">
          {pending ? "Saving…" : "Save who's involved"}
        </Button>
        {dirty && !pending && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
      </div>
    </form>
  );
}
