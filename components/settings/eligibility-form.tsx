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
  "residence_country" | "work_authorized_countries" | "needs_sponsorship_elsewhere" | "relocation" | "accepts_contractor" | "home_city"
>;

function Group({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 border-t border-border pt-5 first:border-t-0 first:pt-0">
      <div className="space-y-1">
        <h3 className="text-base font-medium">{title}</h3>
        <p className="max-w-2xl text-sm text-muted-foreground">{hint}</p>
      </div>
      {children}
    </section>
  );
}

function Choice({
  name,
  legend,
  options,
  checked,
  error,
}: {
  name: string;
  legend: string;
  options: readonly (readonly [string, string])[];
  checked: string;
  error?: string;
}) {
  return (
    <fieldset className="space-y-2" aria-invalid={Boolean(error) || undefined}>
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      {options.map(([value, label]) => (
        <label key={value} className="flex items-center gap-2 text-sm">
          <input type="radio" name={name} value={value} defaultChecked={checked === value} className={radio} />
          {label}
        </label>
      ))}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </fieldset>
  );
}

export function EligibilityForm({ profile }: { profile: Profile }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveEligibility, {});
  const err = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.ok) toast.success(state.message ?? "Saved");
    if (state.ok && state.error) toast.error(state.error);
  }, [state]);

  // After a failed save React resets the form to its defaults, so the
  // defaults become what was just submitted; otherwise the saved profile.
  const sent = state.ok ? undefined : state.values;
  const pick = (key: string, saved: string) => sent?.[key] ?? saved;
  const sponsorship = pick(
    "needs_sponsorship_elsewhere",
    profile.needs_sponsorship_elsewhere === null ? "" : profile.needs_sponsorship_elsewhere ? "yes" : "no",
  );
  const home = profile.residence_country ? countryName(profile.residence_country) : "your country";

  return (
    <form action={action} className="max-w-3xl space-y-8">
      <Group
        title="Remote work"
        hint={`Remote jobs open worldwide, or to a region that includes ${home}, count as open to you. Remote jobs limited to other countries ("US only") don't, unless the employer hires international contractors. A company's headquarters never decides this.`}
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="residence_country">You live in</Label>
            <select
              id="residence_country"
              name="residence_country"
              defaultValue={pick("residence_country", profile.residence_country ?? "")}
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
        </div>
        <Choice
          name="accepts_contractor"
          legend="International contractor arrangements"
          checked={pick("accepts_contractor", profile.accepts_contractor === false ? "no" : "yes")}
          error={err.accepts_contractor}
          options={[
            ["yes", "Count them: contractor, Deel or employer-of-record roles are fine"],
            ["no", "Employee roles only"],
          ]}
        />
      </Group>

      <Group title="Where you may work" hint="On-site and hybrid jobs in these countries count as open to you, in any city you would move to.">
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="work_authorized_countries">You may work in</Label>
            <Input
              id="work_authorized_countries"
              name="work_authorized_countries"
              defaultValue={pick("work_authorized_countries", profile.work_authorized_countries.map(countryName).join(", "))}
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
          <div className="space-y-1.5">
            <Label htmlFor="home_city">Your city</Label>
            <Input
              id="home_city"
              name="home_city"
              defaultValue={pick("home_city", profile.home_city ?? "")}
              placeholder="Optional"
              maxLength={80}
              aria-invalid={Boolean(err.home_city) || undefined}
              className="h-9 bg-card"
            />
            <p className="text-xs text-muted-foreground">Jobs there say so in their reasons.</p>
            {err.home_city && <p className="text-xs text-destructive">{err.home_city}</p>}
          </div>
        </div>
      </Group>

      <Group
        title="Moving"
        hint="Jobs abroad are kept in Discover's Abroad tab, apart from your matches. They count when the employer sponsors a visa or helps with relocation; when the posting says neither, they are marked unclear."
      >
        <Choice
          name="relocation"
          legend="Would you relocate for an on-site or hybrid job?"
          checked={pick("relocation", profile.relocation ?? "")}
          error={err.relocation}
          options={RELOCATION.map((r) => [r, RELOCATION_LABELS[r]] as const)}
        />
        <Choice
          name="needs_sponsorship_elsewhere"
          legend="Anywhere else, would you need visa sponsorship?"
          checked={sponsorship}
          error={err.needs_sponsorship_elsewhere}
          options={[
            ["yes", "Yes"],
            ["no", "No"],
          ]}
        />
      </Group>

      <p className="text-sm text-muted-foreground">
        No time-zone rule is applied: jobs are never hidden for their working hours. A posting that only asks for certain time zones is marked unclear, not ruled out.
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
