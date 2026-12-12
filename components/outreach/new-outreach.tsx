"use client";

import { useState, useTransition } from "react";
import { PenLine } from "lucide-react";
import { toast } from "sonner";
import { createOutreach } from "@/app/(app)/outreach/actions";
import { Button } from "@/components/ui/button";
import { OUTREACH_KIND_LABELS, OUTREACH_KINDS, type OutreachKind } from "@/lib/outreach/schema";

const selectClass = "h-9 rounded-md border border-input bg-card px-2.5 text-sm";

/** Starts an outreach draft from a template. Opens it for editing; nothing is sent. */
export function NewOutreach({
  applicationId,
  contactId,
  contacts,
  defaultKind = "recruiter_email",
}: {
  applicationId?: string;
  contactId?: string;
  contacts?: { id: string; label: string }[];
  defaultKind?: OutreachKind;
}) {
  const [pending, start] = useTransition();
  const [kind, setKind] = useState<OutreachKind>(defaultKind);
  const [contact, setContact] = useState(contactId ?? contacts?.[0]?.id ?? "");
  const go = () =>
    start(async () => {
      const r = await createOutreach({ kind, applicationId, contactId: contact || undefined });
      if (r?.error) toast.error(r.error);
    });
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Message
        <select value={kind} onChange={(e) => setKind(e.target.value as OutreachKind)} className={selectClass} aria-label="Kind of message">
          {OUTREACH_KINDS.map((k) => (
            <option key={k} value={k}>
              {OUTREACH_KIND_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      {contacts && contacts.length > 0 && !contactId && (
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          To
          <select value={contact} onChange={(e) => setContact(e.target.value)} className={selectClass} aria-label="Contact">
            <option value="">Nobody yet</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <Button variant="outline" disabled={pending} onClick={go}>
        <PenLine /> {pending ? "Drafting…" : "Draft"}
      </Button>
    </div>
  );
}
