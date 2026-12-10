"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { saveEligibility, type FormState } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RELOCATION, RELOCATION_LABELS } from "@/lib/domain";
import { countryName, countryOptions } from "@/lib/eligibility/geo";
import type { Tables } from "@/lib/supabase/database.types";

const radio = "size-4 border-input accent-[var(--brand)]";
const COUNTRIES = countryOptions();

type Profile = Pick<
  Tables<"profiles">,
  "residence_country" | "work_authorized_countries" | "needs_sponsorship_elsewhere" | "relocation"
>;

export function EligibilityForm({ profile }: { profile: Profile }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveEligibility, {});
  const err = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.ok) toast.success(state.message ?? "Saved");
    if (state.ok && state.error) toast.error(state.error);
  }, [state]);

  const sponsorship = profile.needs_sponsorship_elsewhere === null ? "" : profile.needs_sponsorship_elsewhere ? "yes" : "no";

  return (
    <form action={action} className="max-w-3xl space-y-8">
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="residence_country">You live in</Label>
          <select
            id="residence_country"
            name="residence_country"
            defaultValue={profile.residence_country ?? ""}
            aria-invalid={Boolean(err.residence_country) || undefined}
            className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm"
          >
            <option value="">—</option>
            {COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">Where you would work from on a remote job.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="work_authorized_countries">You may work in</Label>
          <Input
            id="work_authorized_countries"
            name="work_authorized_countries"
            defaultValue={profile.work_authorized_countries.map(countryName).join(", ")}
            placeholder="Countries, comma separated"
            aria-invalid={Boolean(err.work_authorized_countries) || undefined}
            aria-describedby="work_authorized_countries-hint"
            className="h-9 bg-card"
          />
          <p id="work_authorized_countries-hint" className="text-xs text-muted-foreground">
            Countries where you can work without a visa sponsor. Names or two-letter codes.
          </p>
          {err.work_authorized_countries && <p className="text-xs text-destructive">{err.work_authorized_countries}</p>}
        </div>
      </div>

      <fieldset className="space-y-2" aria-invalid={Boolean(err.needs_sponsorship_elsewhere) || undefined}>
        <legend className="mb-2 text-sm font-medium">Anywhere else, would you need visa sponsorship?</legend>
        {[
          ["yes", "Yes"],
          ["no", "No"],
        ].map(([value, label]) => (
          <label key={value} className="flex items-center gap-2 text-sm">
            <input type="radio" name="needs_sponsorship_elsewhere" value={value} defaultChecked={sponsorship === value} className={radio} />
            {label}
          </label>
        ))}
        {err.needs_sponsorship_elsewhere && <p className="text-xs text-destructive">{err.needs_sponsorship_elsewhere}</p>}
      </fieldset>

      <fieldset className="space-y-2" aria-invalid={Boolean(err.relocation) || undefined}>
        <legend className="mb-2 text-sm font-medium">Would you relocate for an on-site or hybrid job?</legend>
        {RELOCATION.map((r) => (
          <label key={r} className="flex items-center gap-2 text-sm">
            <input type="radio" name="relocation" value={r} defaultChecked={profile.relocation === r} className={radio} />
            {RELOCATION_LABELS[r]}
          </label>
        ))}
        {err.relocation && <p className="text-xs text-destructive">{err.relocation}</p>}
      </fieldset>

      <p className="text-sm text-muted-foreground">
        No time-zone rule is applied: jobs are never hidden for their working hours.
      </p>

      {state.error && !state.ok && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? "Saving and checking jobs…" : "Save and check jobs"}
      </Button>
    </form>
  );
}
