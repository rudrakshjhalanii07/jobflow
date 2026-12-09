"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  EMPLOYMENT_LABELS,
  EMPLOYMENT_TYPES,
  SALARY_PERIODS,
  WORKPLACE_LABELS,
  WORKPLACE_TYPES,
} from "@/lib/domain";
import { createManualJob, type ManualJobState } from "../actions";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 aria-invalid:border-destructive";

const MATCHED_ON: Record<string, string> = {
  source_id: "the same listing id",
  canonical_url: "the same posting URL",
  fingerprint: "the same company, title and location",
};

function Field({
  name,
  label,
  hint,
  error,
  className,
  children,
}: {
  name: string;
  label: string;
  hint?: string;
  error?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`space-y-1.5 ${className ?? ""}`}>
      <Label htmlFor={name}>{label}</Label>
      {children}
      {error ? (
        <p id={`${name}-error`} className="text-xs text-destructive">
          {error}
        </p>
      ) : (
        hint && <p className="text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

export function ManualJobForm() {
  const [state, action, pending] = useActionState<ManualJobState, FormData>(createManualJob, {});
  const v = state.values ?? {};
  const err = state.fieldErrors ?? {};
  const input = (name: string, props: React.ComponentProps<typeof Input> = {}) => (
    <Input
      id={name}
      name={name}
      defaultValue={v[name]}
      aria-invalid={Boolean(err[name]) || undefined}
      aria-describedby={err[name] ? `${name}-error` : undefined}
      className="h-9 bg-card"
      {...props}
    />
  );

  return (
    // key resets uncontrolled inputs to the values the server echoed back
    <form action={action} key={JSON.stringify(v)} className="max-w-3xl space-y-10">
      {state.duplicateOf && (
        <div role="status" className="rounded-lg border border-border bg-card px-4 py-3 text-sm">
          <p className="font-medium">You already have this job.</p>
          <p className="text-muted-foreground">
            It matched {MATCHED_ON[state.duplicateOf.matchedOn] ?? "an existing record"}, so no copy was made.{" "}
            <Link href={`/jobs/${state.duplicateOf.id}`} className="text-foreground underline underline-offset-4">
              Open the existing job
            </Link>
          </p>
        </div>
      )}
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}

      <fieldset className="grid gap-5 sm:grid-cols-2">
        <legend className="mb-4 font-heading text-xl">The posting</legend>
        <Field name="title" label="Job title" error={err.title}>
          {input("title", { required: true, placeholder: "Full Stack Developer" })}
        </Field>
        <Field name="companyName" label="Company" error={err.companyName}>
          {input("companyName", { required: true, placeholder: "Acme" })}
        </Field>
        <Field name="sourceUrl" label="Posting URL" hint="LinkedIn, Greenhouse, Lever, Ashby or any careers page." error={err.sourceUrl} className="sm:col-span-2">
          {input("sourceUrl", { type: "url", placeholder: "https://" })}
        </Field>
        <Field name="companyWebsite" label="Company website" hint="Optional" error={err.companyWebsite} className="sm:col-span-2">
          {input("companyWebsite", { type: "url", placeholder: "https://" })}
        </Field>
      </fieldset>

      <fieldset className="space-y-1.5">
        <legend className="mb-1 font-heading text-xl">Description</legend>
        <p className="pb-2 text-sm text-muted-foreground">
          Paste the full text. Technologies, experience and work arrangement are read from it.
        </p>
        <Label htmlFor="description" className="sr-only">
          Description
        </Label>
        <Textarea
          id="description"
          name="description"
          defaultValue={v.description}
          rows={14}
          className="bg-card font-sans text-sm leading-relaxed"
          placeholder="About the role…"
        />
        {err.description && <p className="text-xs text-destructive">{err.description}</p>}
      </fieldset>

      <fieldset className="grid gap-5 sm:grid-cols-3">
        <legend className="mb-1 font-heading text-xl">Details</legend>
        <p className="pb-2 text-sm text-muted-foreground sm:col-span-3">Leave blank to read them from the description.</p>
        <Field name="location" label="Location" error={err.location}>
          {input("location", { placeholder: "Bengaluru or Remote" })}
        </Field>
        <Field name="workplaceType" label="Workplace" error={err.workplaceType}>
          <select id="workplaceType" name="workplaceType" defaultValue={v.workplaceType ?? ""} className={selectClass}>
            <option value="">Detect</option>
            {WORKPLACE_TYPES.map((w) => (
              <option key={w} value={w}>
                {WORKPLACE_LABELS[w]}
              </option>
            ))}
          </select>
        </Field>
        <Field name="employmentType" label="Employment" error={err.employmentType}>
          <select id="employmentType" name="employmentType" defaultValue={v.employmentType ?? ""} className={selectClass}>
            <option value="">Detect</option>
            {EMPLOYMENT_TYPES.map((e) => (
              <option key={e} value={e}>
                {EMPLOYMENT_LABELS[e]}
              </option>
            ))}
          </select>
        </Field>
        <Field name="experienceMin" label="Experience from (yrs)" error={err.experienceMin}>
          {input("experienceMin", { type: "number", min: 0, max: 40, step: 0.5, inputMode: "decimal" })}
        </Field>
        <Field name="experienceMax" label="Experience to (yrs)" error={err.experienceMax}>
          {input("experienceMax", { type: "number", min: 0, max: 40, step: 0.5, inputMode: "decimal" })}
        </Field>
        <Field name="publishedAt" label="Date posted" error={err.publishedAt}>
          {input("publishedAt", { type: "date" })}
        </Field>
      </fieldset>

      <fieldset className="grid gap-5 sm:grid-cols-4">
        <legend className="mb-4 font-heading text-xl">Salary</legend>
        <Field name="salaryMin" label="From" error={err.salaryMin}>
          {input("salaryMin", { type: "number", min: 0, inputMode: "numeric" })}
        </Field>
        <Field name="salaryMax" label="To" error={err.salaryMax}>
          {input("salaryMax", { type: "number", min: 0, inputMode: "numeric" })}
        </Field>
        <Field name="salaryCurrency" label="Currency" error={err.salaryCurrency}>
          {input("salaryCurrency", { maxLength: 3, placeholder: "INR", className: "h-9 bg-card uppercase" })}
        </Field>
        <Field name="salaryPeriod" label="Per" error={err.salaryPeriod}>
          <select id="salaryPeriod" name="salaryPeriod" defaultValue={v.salaryPeriod ?? ""} className={selectClass}>
            <option value="">—</option>
            {SALARY_PERIODS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </Field>
      </fieldset>

      <div className="flex items-center gap-3 border-t border-border pt-6">
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? "Saving and matching…" : "Save job"}
        </Button>
        <Button variant="ghost" size="lg" render={<Link href="/jobs" />}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
