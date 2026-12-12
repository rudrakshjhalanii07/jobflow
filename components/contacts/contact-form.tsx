"use client";

import { useActionState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteContact, saveContact } from "@/app/(app)/contacts/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CONTACT_ROLE_LABELS, CONTACT_ROLES } from "@/lib/outreach/schema";

export type ContactValues = {
  id?: string;
  name: string;
  designation: string;
  role: string;
  companyName: string;
  email: string;
  linkedinUrl: string;
  notes: string;
  verified: boolean;
  emailSource: string | null;
};

const EMPTY: ContactValues = { name: "", designation: "", role: "", companyName: "", email: "", linkedinUrl: "", notes: "", verified: false, emailSource: null };

export function ContactForm({ values = EMPTY }: { values?: ContactValues }) {
  const [pending, start] = useTransition();
  const [state, action, saving] = useActionState(async (prev: Awaited<ReturnType<typeof saveContact>>, formData: FormData) => {
    const r = await saveContact(prev, formData);
    if (r.ok) toast.success("Contact saved");
    else if (r.error) toast.error(r.error);
    return r;
  }, {});
  const err = state.fieldErrors ?? {};
  const field = (name: keyof ContactValues, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`c-${name}`}>{label}</Label>
      <Input id={`c-${name}`} name={name} defaultValue={String(values[name] ?? "")} aria-invalid={Boolean(err[name])} className="bg-card" {...props} />
      {err[name] && <p className="text-xs text-destructive">{err[name]}</p>}
    </div>
  );
  return (
    <form action={action} className="space-y-4" aria-label={values.id ? "Edit contact" : "New contact"}>
      {values.id && <input type="hidden" name="contactId" value={values.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        {field("name", "Name", { required: true, maxLength: 200 })}
        {field("companyName", "Company", { maxLength: 200 })}
        {field("designation", "Title", { placeholder: "e.g. Engineering Manager", maxLength: 200 })}
        <div className="space-y-1.5">
          <Label htmlFor="c-role">Role</Label>
          <select id="c-role" name="role" defaultValue={values.role} className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm">
            <option value="">Not set</option>
            {CONTACT_ROLES.map((r) => (
              <option key={r} value={r}>
                {CONTACT_ROLE_LABELS[r]}
              </option>
            ))}
          </select>
        </div>
        {field("email", "Email", { type: "email", maxLength: 320 })}
        {field("linkedinUrl", "LinkedIn", { type: "url", placeholder: "https://www.linkedin.com/in/…" })}
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="verified" defaultChecked={values.verified} className="mt-1" />
        <span>
          I know this email is right
          <span className="block text-xs text-muted-foreground">
            {values.emailSource === "gmail"
              ? "This address wrote to you, so it's verified."
              : "Leave it unticked for an address you found but haven't heard back from. JobFlow never guesses addresses."}
          </span>
        </span>
      </label>
      <div className="space-y-1.5">
        <Label htmlFor="c-notes">Notes</Label>
        <Textarea id="c-notes" name="notes" defaultValue={values.notes} rows={3} className="bg-card text-sm" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : values.id ? "Save contact" : "Add contact"}
        </Button>
        {values.id && (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive"
            disabled={pending}
            onClick={() =>
              confirm("Delete this contact? Outreach and applications keep their history; the link to the contact is removed.") &&
              start(async () => {
                const r = await deleteContact(values.id!);
                if (r?.error) toast.error(r.error);
              })
            }
          >
            <Trash2 /> Delete
          </Button>
        )}
      </div>
    </form>
  );
}
