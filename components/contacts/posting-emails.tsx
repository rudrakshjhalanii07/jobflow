"use client";

import Link from "next/link";
import { useTransition } from "react";
import { UserPlus } from "lucide-react";
import { toast } from "sonner";
import { savePostingContact } from "@/app/(app)/contacts/actions";
import { Button } from "@/components/ui/button";
import type { PostingEmail } from "@/lib/outreach/extract";

/** Addresses the posting itself shows. Saved unverified: nobody has answered from them yet. */
export function PostingEmails({ jobId, emails, saved }: { jobId: string; emails: PostingEmail[]; saved: Record<string, string> }) {
  const [pending, start] = useTransition();
  return (
    <ul className="space-y-3">
      {emails.map((e) => (
        <li key={e.email} className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{e.email}</span>
            {e.generic && <span className="text-xs text-muted-foreground">careers inbox</span>}
            {saved[e.email] ? (
              <Link href={`/contacts/${saved[e.email]}`} className="text-sm underline underline-offset-4">
                Contact
              </Link>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await savePostingContact({ jobId, email: e.email });
                    if (r.error) toast.error(r.error);
                    else toast.success("Saved as a contact (unverified)");
                  })
                }
              >
                <UserPlus /> Save as contact
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">&ldquo;{e.context}&rdquo;</p>
        </li>
      ))}
    </ul>
  );
}
