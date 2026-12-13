"use client";

import { useActionState, useState } from "react";
import { toast } from "sonner";
import { savePrep } from "@/app/(app)/interviews/actions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export type PrepValues = { research: string; questionsToAsk: string; notes: string };

export function PrepForm({ applicationId, values }: { applicationId: string; values: PrepValues }) {
  const [dirty, setDirty] = useState(false);
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof savePrep>>, formData: FormData) => {
    const r = await savePrep(prev, formData);
    if (r.ok) {
      toast.success("Prep sheet saved");
      setDirty(false);
    } else if (r.error) toast.error(r.error);
    return r;
  }, {});
  const err = state.fieldErrors ?? {};
  const area = (name: keyof PrepValues, label: string, placeholder: string, rows: number) => (
    <div className="space-y-1.5">
      <Label htmlFor={`prep-${name}`}>{label}</Label>
      <Textarea id={`prep-${name}`} name={name} defaultValue={values[name]} rows={rows} placeholder={placeholder} aria-invalid={Boolean(err[name])} className="bg-card text-sm" />
      {err[name] && <p className="text-xs text-destructive">{err[name]}</p>}
    </div>
  );
  return (
    <form action={action} onChange={() => setDirty(true)} className="space-y-4" aria-label="Interview prep">
      <input type="hidden" name="applicationId" value={applicationId} />
      {area("research", "What you found out", "What they build, who uses it, recent news, the team you'd join…", 5)}
      {area("questionsToAsk", "Questions to ask them", "One per line", 4)}
      {area("notes", "Prep notes", "Stories to tell, things to revise, salary range to give…", 4)}
      <div className="flex items-center gap-3">
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Saving…" : "Save prep"}
        </Button>
        {dirty && !pending && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
      </div>
    </form>
  );
}
