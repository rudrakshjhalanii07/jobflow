"use client";

import { useActionState, useState } from "react";
import { toast } from "sonner";
import { saveCompanyDetails } from "@/app/(app)/companies/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export type CompanyValues = {
  website: string;
  industry: string;
  employeeRange: string;
  fundingStage: string;
  location: string;
  notes: string;
};

export function CompanyForm({ companyId, values }: { companyId: string; values: CompanyValues }) {
  const [dirty, setDirty] = useState(false);
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof saveCompanyDetails>>, formData: FormData) => {
    const r = await saveCompanyDetails(prev, formData);
    if (r.ok) {
      toast.success("Company saved");
      setDirty(false);
    } else if (r.error) toast.error(r.error);
    return r;
  }, {});
  const err = state.fieldErrors ?? {};
  const field = (name: keyof CompanyValues, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`co-${name}`}>{label}</Label>
      <Input id={`co-${name}`} name={name} defaultValue={values[name]} aria-invalid={Boolean(err[name])} className="bg-card" {...props} />
      {err[name] && <p className="text-xs text-destructive">{err[name]}</p>}
    </div>
  );
  return (
    <form action={action} onChange={() => setDirty(true)} className="space-y-4" aria-label="Company details">
      <input type="hidden" name="companyId" value={companyId} />
      {field("website", "Website", { type: "url", placeholder: "https://", maxLength: 500 })}
      <div className="grid gap-4 sm:grid-cols-2">
        {field("industry", "Industry", { maxLength: 200 })}
        {field("location", "Headquarters", { maxLength: 200 })}
        {field("employeeRange", "Size", { placeholder: "e.g. 51–200", maxLength: 100 })}
        {field("fundingStage", "Funding stage", { placeholder: "e.g. Series B", maxLength: 100 })}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="co-notes">Notes</Label>
        <Textarea id="co-notes" name="notes" defaultValue={values.notes} rows={6} className="bg-card text-sm" placeholder="What they build, who you know there, what you heard…" />
        {err.notes && <p className="text-xs text-destructive">{err.notes}</p>}
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Saving…" : "Save company"}
        </Button>
        {dirty && !pending && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
      </div>
    </form>
  );
}
