"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { saveMatchSettings, type FormState } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { MatchSettings } from "@/lib/matching/classify";

const POLICIES: { value: MatchSettings["excludedPolicy"]; label: string }[] = [
  { value: "downgrade", label: "Move the job down one category" },
  { value: "cap_review", label: "Put the job in Review at most" },
  { value: "irrelevant", label: "Mark the job Irrelevant" },
  { value: "ignore", label: "Do nothing" },
];

export function MatchSettingsForm({ settings }: { settings: MatchSettings }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveMatchSettings, {});
  const err = state.fieldErrors ?? {};
  useEffect(() => {
    if (state.ok) toast.success(state.message ?? "Saved");
  }, [state]);

  const num = (name: keyof MatchSettings, label: string, hint: string, max: number) => (
    <div className="grid items-start gap-2 sm:grid-cols-[1fr_6rem]">
      <div>
        <Label htmlFor={name}>{label}</Label>
        <p className="text-xs text-muted-foreground">{hint}</p>
        {err[name] && <p className="text-xs text-destructive">{err[name]}</p>}
      </div>
      <Input id={name} name={name} type="number" min={name === "minDescriptionLength" ? 0 : 1} max={max} defaultValue={settings[name] as number} className="h-9 bg-card tabular" />
    </div>
  );

  return (
    <form action={action} className="max-w-2xl space-y-6">
      {num("highlyRelevantMinCore", "Highly relevant", "Core technologies a job must mention.", 10)}
      {num("relevantMinCore", "Relevant: core", "Core technologies that alone make a job relevant.", 10)}
      {num("relevantMinSecondary", "Relevant: secondary", "Or this many secondary technologies.", 10)}
      {num("minDescriptionLength", "Thin description", "Below this many characters, a job without matches goes to Review instead of Irrelevant.", 5000)}
      <div className="space-y-1.5">
        <Label htmlFor="excludedPolicy">When a job requires an excluded technology</Label>
        <select id="excludedPolicy" name="excludedPolicy" defaultValue={settings.excludedPolicy} className="h-9 w-full max-w-sm rounded-md border border-input bg-card px-2.5 text-sm">
          {POLICIES.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="countOptionalMatches" defaultChecked={settings.countOptionalMatches} className="mt-0.5 size-4 accent-[var(--brand)]" />
        <span>
          Count “nice to have” technologies as matches
          <span className="block text-xs text-muted-foreground">They are never listed as missing either way.</span>
        </span>
      </label>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? "Saving and re-matching…" : "Save thresholds"}
      </Button>
    </form>
  );
}
