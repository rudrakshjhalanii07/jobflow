"use client";

import { useActionState, useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteOffer, saveOffer } from "@/app/(app)/interviews/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EMPLOYMENT_LABELS, EMPLOYMENT_TYPES, WORKPLACE_LABELS, WORKPLACE_TYPES } from "@/lib/domain";
import { BASE_PERIOD_LABELS, BASE_PERIODS, OFFER_STATUS_LABELS, OFFER_STATUSES } from "@/lib/interviews/schema";

export type OfferValues = {
  currency: string;
  baseAmount: string;
  basePeriod: string;
  bonusAmount: string;
  signingBonus: string;
  equitySummary: string;
  equityAnnualValue: string;
  benefits: string;
  workplaceType: string;
  location: string;
  employmentType: string;
  startDate: string;
  decisionDeadline: string;
  receivedOn: string;
  status: string;
  notes: string;
};

const selectClass =
  "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40";

export function OfferForm({ applicationId, values, exists }: { applicationId: string; values: OfferValues; exists: boolean }) {
  const [dirty, setDirty] = useState(false);
  const [deleting, startDelete] = useTransition();
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof saveOffer>>, formData: FormData) => {
    const r = await saveOffer(prev, formData);
    if (r.ok) {
      toast.success("Offer saved");
      setDirty(false);
    } else if (r.error) toast.error(r.error);
    return r;
  }, {});
  const err = state.fieldErrors ?? {};
  const error = (name: string) => err[name] && <p className="text-xs text-destructive">{err[name]}</p>;
  const field = (name: keyof OfferValues, label: string, props: React.ComponentProps<typeof Input> = {}, hint?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`offer-${name}`}>{label}</Label>
      <Input id={`offer-${name}`} name={name} defaultValue={values[name]} aria-invalid={Boolean(err[name])} className="bg-card" {...props} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error(name)}
    </div>
  );
  const select = (name: keyof OfferValues, label: string, options: readonly string[], labels: Record<string, string>, empty?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`offer-${name}`}>{label}</Label>
      <select id={`offer-${name}`} name={name} defaultValue={values[name]} className={selectClass}>
        {empty !== undefined && <option value="">{empty}</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {labels[o]}
          </option>
        ))}
      </select>
      {error(name)}
    </div>
  );

  return (
    <form action={action} onChange={() => setDirty(true)} className="space-y-5" aria-label="Offer">
      <input type="hidden" name="applicationId" value={applicationId} />
      <div className="grid gap-4 sm:grid-cols-4">
        {field("currency", "Currency", { required: true, maxLength: 3, placeholder: "INR", className: "bg-card uppercase" })}
        <div className="sm:col-span-2">{field("baseAmount", "Base pay", { required: true, inputMode: "decimal", placeholder: "e.g. 2400000" })}</div>
        {select("basePeriod", "Per", BASE_PERIODS, BASE_PERIOD_LABELS)}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {field("bonusAmount", "Yearly bonus (target)", { inputMode: "decimal" })}
        {field("signingBonus", "Signing bonus", { inputMode: "decimal" })}
        {field("equityAnnualValue", "Equity per year (your estimate)", { inputMode: "decimal" }, "Leave empty if you can't value it")}
      </div>
      {field("equitySummary", "Equity as offered", { maxLength: 500, placeholder: "e.g. 2,000 options over 4 years, 1-year cliff" })}
      <div className="grid gap-4 sm:grid-cols-3">
        {select("workplaceType", "Where", WORKPLACE_TYPES, WORKPLACE_LABELS, "Not stated")}
        {field("location", "Location", { maxLength: 200 })}
        {select("employmentType", "Arrangement", EMPLOYMENT_TYPES, EMPLOYMENT_LABELS, "Not stated")}
      </div>
      <div className="grid gap-4 sm:grid-cols-4">
        {field("receivedOn", "Received", { type: "date" })}
        {field("decisionDeadline", "Answer by", { type: "date" })}
        {field("startDate", "Start date", { type: "date" })}
        {select("status", "Status", OFFER_STATUSES, OFFER_STATUS_LABELS)}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="offer-benefits">Benefits</Label>
        <Textarea id="offer-benefits" name="benefits" defaultValue={values.benefits} rows={3} className="bg-card text-sm" placeholder="Health cover, leave, equipment, learning budget…" />
        {error("benefits")}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="offer-notes">Offer notes</Label>
        <Textarea id="offer-notes" name="notes" defaultValue={values.notes} rows={3} className="bg-card text-sm" placeholder="What you'd negotiate, what they said, how you feel about it" />
        {error("notes")}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : exists ? "Save offer" : "Record offer"}
        </Button>
        {dirty && !pending && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
        {exists && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto text-muted-foreground"
            disabled={deleting}
            onClick={() =>
              startDelete(async () => {
                if (!window.confirm("Delete this offer? Its history stays in the activity log.")) return;
                const r = await deleteOffer(applicationId);
                if (r.error) toast.error(r.error);
                else toast.success("Offer deleted");
              })
            }
          >
            <Trash2 /> Delete offer
          </Button>
        )}
      </div>
    </form>
  );
}
