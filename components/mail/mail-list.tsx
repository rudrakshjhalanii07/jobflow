"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Check, Reply, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { saveSenderAsContact, dismissSenderContact } from "@/app/(app)/contacts/actions";
import { acceptMailSuggestion, dismissMailSuggestion, linkMailToApplication } from "@/app/(app)/inbox/actions";
import { createOutreach } from "@/app/(app)/outreach/actions";
import { Button } from "@/components/ui/button";
import { MAIL_KIND_LABELS, type MailKind } from "@/lib/mail/classify";
import { cn } from "@/lib/utils";

export type MailView = {
  id: string;
  kind: MailKind;
  from: string;
  fromName: string | null;
  subject: string;
  snippet: string;
  when: string;
  quote: string | null;
  reasons: string[];
  application: { id: string; label: string } | null;
  candidates: { id: string; label: string }[];
  suggestion: { key: string; label: string; state: string } | null;
  contact: { name: string; email: string; state: string } | null;
  contactId: string | null;
};

const KIND_TONE: Partial<Record<MailKind, string>> = {
  rejection: "bg-destructive/10 text-destructive",
  offer: "bg-brand-wash text-brand-ink",
  interview: "bg-brand-wash text-brand-ink",
  assessment: "bg-amber-wash text-amber-ink",
};

/** Emails JobFlow matched, with what it suggests. Every change waits for your click. */
export function MailList({ items, choices, showApplication = true }: { items: MailView[]; choices?: { id: string; label: string }[]; showApplication?: boolean }) {
  return (
    <ul className="divide-y divide-border border-y border-border">
      {items.map((m) => (
        <MailItem key={m.id} m={m} choices={choices} showApplication={showApplication} />
      ))}
    </ul>
  );
}

function MailItem({ m, choices, showApplication }: { m: MailView; choices?: { id: string; label: string }[]; showApplication: boolean }) {
  const [pending, start] = useTransition();
  const [pick, setPick] = useState(m.candidates[0]?.id ?? "");
  const run = (fn: () => Promise<{ ok?: boolean; error?: string }>, message: string) =>
    start(async () => {
      const r = await fn();
      if (r?.error) toast.error(r.error);
      else toast.success(message);
    });
  const accept = (confirm = false) =>
    start(async () => {
      const r = await acceptMailSuggestion(m.id, confirm);
      if (r.error) toast.error(r.error);
      else if (r.duplicates?.length) {
        const d = r.duplicates[0];
        toast.warning("This may be an opening you already applied to", {
          description: `You already applied to “${d.title}” at ${d.companyName}. ${d.reasons.join(", ")}.`,
          duration: 20_000,
          action: { label: "Move anyway", onClick: () => accept(true) },
        });
      } else toast.success(`Moved to ${m.suggestion?.label}`);
    });
  const options = m.candidates.length ? m.candidates : (choices ?? []);

  return (
    <li className="space-y-2 py-4" aria-label={m.subject || "Email"}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className={cn("rounded-full px-2 py-0.5 font-medium", KIND_TONE[m.kind] ?? "bg-muted text-muted-foreground")}>{MAIL_KIND_LABELS[m.kind]}</span>
        <span className="text-muted-foreground">
          {m.fromName ? `${m.fromName} <${m.from}>` : m.from} · {m.when}
        </span>
      </div>
      <p className="font-medium">{m.subject || "(no subject)"}</p>
      {m.quote ? <p className="text-sm text-muted-foreground">&ldquo;{m.quote}&rdquo;</p> : m.snippet && <p className="text-sm text-muted-foreground">{m.snippet}</p>}
      {showApplication && m.application && (
        <p className="text-sm">
          About{" "}
          <Link href={`/applications/${m.application.id}`} className="underline underline-offset-4">
            {m.application.label}
          </Link>
          {m.reasons[0] && <span className="text-muted-foreground"> · {m.reasons[0]}</span>}
        </p>
      )}

      {!m.application && options.length > 0 && (
        <div className="flex flex-wrap items-end gap-2 rounded-md bg-muted/60 p-3 text-sm">
          <label className="flex flex-col gap-1">
            <span>{m.candidates.length ? "JobFlow couldn't tell which application this is about. Which one?" : "Which application is this about?"}</span>
            <select value={pick} onChange={(e) => setPick(e.target.value)} className="h-9 max-w-md rounded-md border border-input bg-card px-2.5 text-sm">
              {!m.candidates.length && <option value="">Choose…</option>}
              {options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <Button size="sm" variant="outline" disabled={pending || !pick} onClick={() => run(() => linkMailToApplication(m.id, pick), "Linked")}>
            Link
          </Button>
        </div>
      )}

      {m.suggestion?.state === "pending" && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card p-3 text-sm">
          <span>
            Suggests moving to <strong>{m.suggestion.label}</strong>.
          </span>
          <Button size="sm" disabled={pending} onClick={() => accept()}>
            <Check /> Move
          </Button>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => dismissMailSuggestion(m.id), "Dismissed")}>
            <X /> Not now
          </Button>
        </div>
      )}
      {m.suggestion && m.suggestion.state !== "pending" && (
        <p className="text-xs text-muted-foreground">
          {m.suggestion.state === "accepted" ? `Moved to ${m.suggestion.label}` : `Move to ${m.suggestion.label} dismissed`}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {m.contact?.state === "pending" && !m.contactId && (
          <>
            <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => saveSenderAsContact(m.id), `${m.contact!.name} saved as a contact`)}>
              <UserPlus /> Save {m.contact.name} as a contact
            </Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => dismissSenderContact(m.id), "Won't ask again for this email")}>
              No
            </Button>
          </>
        )}
        {m.contactId && (
          <Button size="sm" variant="ghost" render={<Link href={`/contacts/${m.contactId}`} />}>
            Contact
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await createOutreach({ kind: "other", replyToMailId: m.id });
              if (r?.error) toast.error(r.error);
            })
          }
        >
          <Reply /> Draft a reply
        </Button>
      </div>
    </li>
  );
}
