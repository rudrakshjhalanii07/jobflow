"use client";

import { useActionState, useState, useTransition } from "react";
import { ArrowUpRight, Copy, Mail, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  approveOutreach,
  cancelOutreach,
  deleteOutreach,
  markOutreachReplied,
  markOutreachSent,
  requestGmailDraft,
  saveOutreach,
  unapproveOutreach,
} from "@/app/(app)/outreach/actions";
import { GroundingReport } from "@/components/materials/grounding-report";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Grounding } from "@/lib/materials/grounding";
import { LINKEDIN_NOTE_MAX, OUTREACH_KIND_LABELS, OUTREACH_KINDS, outreachActions, type OutreachKind } from "@/lib/outreach/schema";

export type OutreachView = {
  id: string;
  kind: OutreachKind;
  channel: "email" | "linkedin";
  status: string;
  subject: string | null;
  body: string;
  toEmail: string | null;
  threadId: string | null;
  draftRequestedAt: string | null;
  gmailDraftId: string | null;
  grounding: Grounding | null;
  contactLinkedin: string | null;
};

const selectClass = "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm";

/**
 * Edit, check, approve, then send it yourself: copy the text, or have the
 * Apps Script put it in Gmail as a draft. JobFlow never sends.
 */
export function OutreachEditor({ o }: { o: OutreachView }) {
  const [pending, start] = useTransition();
  const [blocked, setBlocked] = useState<string[] | null>(null);
  const [subject, setSubject] = useState(o.subject ?? "");
  const [toEmail, setToEmail] = useState(o.toEmail ?? "");
  const [body, setBody] = useState(o.body);
  const [kind, setKind] = useState<OutreachKind>(o.kind);
  const [dirty, setDirty] = useState(false);
  const can = outreachActions({ status: o.status, channel: o.channel, to_email: o.toEmail, gmail_thread_id: o.threadId, draft_requested_at: o.draftRequestedAt, gmail_draft_id: o.gmailDraftId });
  const [state, action, saving] = useActionState(async (prev: Awaited<ReturnType<typeof saveOutreach>>, formData: FormData) => {
    const r = await saveOutreach(prev, formData);
    if (r.ok) {
      setDirty(false);
      setBlocked(null);
      toast.success("Saved");
    } else if (r.error) toast.error(r.error);
    return r;
  }, {});
  const err = state.fieldErrors ?? {};
  const kinds = OUTREACH_KINDS.filter((k) => (k.startsWith("linkedin_") ? "linkedin" : "email") === o.channel);

  const run = (fn: () => Promise<{ ok?: boolean; error?: string }>, message: string) =>
    start(async () => {
      const r = await fn();
      if (r.error) toast.error(r.error);
      else toast.success(message);
    });
  const approve = (override: boolean) =>
    start(async () => {
      const r = await approveOutreach({ outreachId: o.id, override });
      if (r.ok) {
        setBlocked(null);
        toast.success(override ? "Approved despite the check" : "Approved");
      } else {
        if (r.issues) setBlocked(r.issues);
        toast.error(r.error ?? "Could not approve");
      }
    });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(o.channel === "email" && subject ? `${subject}\n\n${body}` : body);
      toast.success("Copied");
    } catch {
      toast.error("Your browser blocked the clipboard. Select the text and copy it instead.");
    }
  };

  return (
    <div className="space-y-6">
      {can.edit ? (
        <form action={action} onChange={() => setDirty(true)} className="space-y-4" aria-label="Edit message">
          <input type="hidden" name="outreachId" value={o.id} />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="kind">Kind</Label>
              <select id="kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value as OutreachKind)} className={selectClass}>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {OUTREACH_KIND_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
            {o.channel === "email" && (
              <div className="space-y-1.5">
                <Label htmlFor="toEmail">To</Label>
                <Input id="toEmail" name="toEmail" type="email" value={toEmail} onChange={(e) => setToEmail(e.target.value)} placeholder="name@company.com" aria-invalid={Boolean(err.toEmail)} className="bg-card" />
                {err.toEmail && <p className="text-xs text-destructive">{err.toEmail}</p>}
              </div>
            )}
          </div>
          {o.channel === "email" && (
            <div className="space-y-1.5">
              <Label htmlFor="subject">Subject</Label>
              <Input id="subject" name="subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={300} className="bg-card" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="body">Message</Label>
            <Textarea id="body" name="body" value={body} onChange={(e) => setBody(e.target.value)} rows={14} aria-invalid={Boolean(err.body)} className="bg-card text-sm leading-relaxed" />
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>{err.body ? <span className="text-destructive">{err.body}</span> : "Fill every [[placeholder]] in your own words."}</span>
              {kind === "linkedin_connection" && (
                <span className={body.length > LINKEDIN_NOTE_MAX ? "text-destructive" : undefined}>
                  {body.length}/{LINKEDIN_NOTE_MAX}
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant={o.status === "draft" ? "default" : "outline"} disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
            {dirty && !saving && <span className="text-xs text-muted-foreground">Unsaved changes{o.status === "approved" ? ": saving puts it back to draft" : ""}</span>}
          </div>
        </form>
      ) : (
        <div className="space-y-3 rounded-lg border border-border bg-card p-4 text-sm">
          {o.channel === "email" && (
            <p>
              <span className="text-muted-foreground">To </span>
              {o.toEmail ?? "the thread"} · <span className="text-muted-foreground">Subject </span>
              {o.subject}
            </p>
          )}
          <p className="whitespace-pre-wrap leading-relaxed">{o.body}</p>
        </div>
      )}

      <GroundingReport grounding={o.grounding} />
      {blocked && (
        <div className="space-y-2 rounded-md border border-destructive/40 p-3 text-sm" role="alert">
          <p>The check found things it can&rsquo;t trace to your experience. Fix them, or approve anyway if you&rsquo;re sure (this is logged).</p>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => approve(true)}>
            Approve anyway
          </Button>
        </div>
      )}

      <div className="flex flex-wrap gap-2" aria-label="Actions">
        {can.approve && (
          <Button disabled={pending || dirty} onClick={() => approve(false)} title={dirty ? "Save first" : undefined}>
            Approve
          </Button>
        )}
        {can.requestDraft && (
          <Button disabled={pending} onClick={() => run(() => requestGmailDraft(o.id), "Gmail draft requested: it appears in Drafts within 15 minutes")}>
            <Mail /> Create Gmail draft
          </Button>
        )}
        {can.cancelDraftRequest && (
          <Button variant="outline" disabled={pending} onClick={() => run(() => requestGmailDraft(o.id, true), "Draft request cancelled")}>
            Cancel draft request
          </Button>
        )}
        {(o.status === "approved" || o.status === "sent" || o.status === "replied") && (
          <Button variant="outline" disabled={pending} onClick={copy}>
            <Copy /> Copy text
          </Button>
        )}
        {o.status === "approved" && o.channel === "linkedin" && o.contactLinkedin && (
          <Button variant="outline" render={<a href={o.contactLinkedin} target="_blank" rel="noopener noreferrer" />}>
            Open LinkedIn profile <ArrowUpRight />
          </Button>
        )}
        {o.status === "approved" && o.channel === "email" && o.toEmail && !o.gmailDraftId && (
          <Button
            variant="outline"
            render={<a href={`mailto:${encodeURIComponent(o.toEmail)}?subject=${encodeURIComponent(o.subject ?? "")}&body=${encodeURIComponent(o.body)}`} />}
          >
            Open in mail app
          </Button>
        )}
        {can.markSent && (
          <Button variant="outline" disabled={pending} onClick={() => run(() => markOutreachSent(o.id), "Marked sent; a follow-up is scheduled")}>
            <Send /> I sent it
          </Button>
        )}
        {o.status === "approved" && !o.gmailDraftId && (
          <Button variant="ghost" disabled={pending} onClick={() => run(() => unapproveOutreach(o.id), "Back to draft")}>
            Back to draft
          </Button>
        )}
        {can.markReplied && (
          <Button variant="outline" disabled={pending} onClick={() => run(() => markOutreachReplied(o.id), "Marked replied; its follow-up is dismissed")}>
            They replied
          </Button>
        )}
        {can.cancel && !o.gmailDraftId && (
          <Button variant="ghost" disabled={pending} onClick={() => run(() => cancelOutreach(o.id), "Cancelled")}>
            Cancel
          </Button>
        )}
        {(o.status === "draft" || o.status === "cancelled") && (
          <Button variant="ghost" className="text-destructive" disabled={pending} onClick={() => confirm("Delete this message?") && run(() => deleteOutreach(o.id), "Deleted")}>
            <Trash2 /> Delete
          </Button>
        )}
      </div>
      {o.gmailDraftId && o.status === "approved" && (
        <p className="text-sm text-muted-foreground" role="status">
          It&rsquo;s in your Gmail drafts. Read it there and send it yourself; JobFlow notices within 15 minutes and marks it sent.
        </p>
      )}
      {o.draftRequestedAt && !o.gmailDraftId && (
        <p className="text-sm text-muted-foreground" role="status">
          Waiting for the Gmail script to create the draft (it runs every 15 minutes). Set it up from integrations/gmail-replies if you haven&rsquo;t.
        </p>
      )}
    </div>
  );
}
