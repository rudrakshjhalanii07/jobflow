"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { saveProfile, type FormState } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EMPLOYMENT_LABELS, EMPLOYMENT_TYPES, SALARY_PERIODS, WORKPLACE_LABELS, WORKPLACE_TYPES } from "@/lib/domain";
import type { Tables } from "@/lib/supabase/database.types";

export const ROLE_OPTIONS = [
  "Full-stack engineer",
  "Backend engineer",
  "Frontend engineer",
  "Mobile engineer",
  "Product manager",
  "Contract / freelance",
  "Early-stage startup",
];

const box = "size-4 rounded border-input accent-[var(--brand)]";

function Check({ name, value, label, checked }: { name: string; value: string; label: string; checked: boolean }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name={name} value={value} defaultChecked={checked} className={box} />
      {label}
    </label>
  );
}

export function ProfileForm({
  profile,
  submitLabel = "Save profile",
  onSaved,
}: {
  profile: Tables<"profiles">;
  submitLabel?: string;
  onSaved?: () => void;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveProfile, {});
  const err = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.ok) {
      if (onSaved) onSaved();
      else toast.success(state.message ?? "Saved");
    }
  }, [state, onSaved]);

  const otherRoles = profile.target_roles.filter((r) => !ROLE_OPTIONS.includes(r));
  const field = (name: keyof Tables<"profiles">, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={name}>{label}</Label>
      <Input
        id={name}
        name={name}
        defaultValue={(profile[name] as string | number | null) ?? ""}
        aria-invalid={Boolean(err[name]) || undefined}
        className="h-9 bg-card"
        {...props}
      />
      {err[name] && <p className="text-xs text-destructive">{err[name]}</p>}
    </div>
  );

  return (
    <form action={action} className="max-w-3xl space-y-10">
      <fieldset className="grid gap-5 sm:grid-cols-2">
        <legend className="mb-4 font-heading text-xl">About you</legend>
        {field("full_name", "Name", { autoComplete: "name" })}
        {field("headline", "Headline", { placeholder: "Full-stack developer, React and Python" })}
        {field("location", "Based in", { placeholder: "City, country" })}
        {field("years_experience", "Years of experience", { type: "number", min: 0, max: 60, step: 0.5, inputMode: "decimal" })}
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="summary">Summary</Label>
          <Textarea id="summary" name="summary" rows={4} defaultValue={profile.summary ?? ""} className="bg-card" />
          <p className="text-xs text-muted-foreground">Used later as a placeholder in outreach templates.</p>
        </div>
        {field("linkedin_url", "LinkedIn", { type: "url", placeholder: "https://linkedin.com/in/…" })}
        {field("github_url", "GitHub", { type: "url", placeholder: "https://github.com/…" })}
        {field("portfolio_url", "Portfolio", { type: "url", placeholder: "https://" })}
        {field("phone", "Phone", { type: "tel", autoComplete: "tel", placeholder: "+91 …" })}
        {field("contact_email", "Email for applications", { type: "email", autoComplete: "email", placeholder: "Leave empty to use your sign-in email" })}
        <p className="text-xs text-muted-foreground sm:col-span-2">Phone and email go into application forms when you run the prefill on your computer; nowhere else.</p>
        <input type="hidden" name="timezone" value={profile.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone} />
      </fieldset>

      <fieldset className="space-y-6">
        <legend className="mb-4 font-heading text-xl">What you&rsquo;re looking for</legend>
        <div className="space-y-2">
          <p className="text-sm font-medium">Roles</p>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Decides which kinds of job count as relevant. Engineering roles are matched against your stack; product
            manager roles by their title. Roles not chosen here are left out of Discover.
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            {ROLE_OPTIONS.map((r) => (
              <Check key={r} name="target_roles" value={r} label={r} checked={profile.target_roles.includes(r)} />
            ))}
          </div>
          <Input
            name="target_roles_other"
            aria-label="Other roles, comma separated"
            defaultValue={otherRoles.join(", ")}
            placeholder="Other roles, comma separated"
            className="mt-2 h-9 max-w-md bg-card"
          />
        </div>
        <div className="grid gap-6 sm:grid-cols-2">
          <div className="space-y-2">
            <p className="text-sm font-medium">Employment</p>
            {EMPLOYMENT_TYPES.map((e) => (
              <Check key={e} name="employment_types" value={e} label={EMPLOYMENT_LABELS[e]} checked={profile.employment_types.includes(e)} />
            ))}
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">Workplace</p>
            {WORKPLACE_TYPES.map((w) => (
              <Check key={w} name="workplace_types" value={w} label={WORKPLACE_LABELS[w]} checked={profile.workplace_types.includes(w)} />
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="preferred_locations">Preferred locations</Label>
          <Input
            id="preferred_locations"
            name="preferred_locations"
            defaultValue={profile.preferred_locations.join(", ")}
            placeholder="Remote, Bengaluru, Europe"
            className="h-9 max-w-md bg-card"
          />
        </div>
        <div className="grid max-w-xl gap-4 sm:grid-cols-3">
          {field("salary_min", "Minimum salary", { type: "number", min: 0, inputMode: "numeric" })}
          {field("salary_currency", "Currency", { maxLength: 3, placeholder: "INR", className: "h-9 bg-card uppercase" })}
          <div className="space-y-1.5">
            <Label htmlFor="salary_period">Per</Label>
            <select
              id="salary_period"
              name="salary_period"
              defaultValue={profile.salary_period ?? ""}
              className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm"
            >
              <option value="">—</option>
              {SALARY_PERIODS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
        </div>
      </fieldset>

      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? "Saving…" : submitLabel}
      </Button>
    </form>
  );
}
