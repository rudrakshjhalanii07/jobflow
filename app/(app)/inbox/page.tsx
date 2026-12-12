import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/loading";
import { MailList } from "@/components/mail/mail-list";
import { EmptyState, PageBody, PageHeader, SectionTitle } from "@/components/page";
import { requireOnboardedUser } from "@/lib/auth";
import { listStatuses } from "@/lib/applications/queries";
import { choiceMap, mailViews } from "@/lib/mail/view";
import { applicationChoices, listMail } from "@/lib/outreach/queries";

export const metadata: Metadata = { title: "Email updates" };

async function Inbox() {
  const { supabase, user, profile } = await requireOnboardedUser();
  const [rows, statuses, apps] = await Promise.all([listMail(supabase, user.id, { limit: 200 }), listStatuses(supabase, user.id), applicationChoices(supabase, user.id)]);
  const labels = new Map(statuses.filter((s) => s.system_key).map((s) => [s.system_key!, s.label]));
  const choices = choiceMap(apps);
  const views = mailViews(rows, { labels, timeZone: profile.timezone, choices });
  const choiceList = [...choices].map(([id, label]) => ({ id, label }));
  const pending = views.filter((v) => v.suggestion?.state === "pending" || (!v.application && v.candidates.length > 0));
  const rest = views.filter((v) => !pending.includes(v));

  if (!views.length) {
    return (
      <EmptyState title="No application emails yet">
        Once the Gmail script runs (integrations/gmail-replies in the repository), emails about your applications and outreach show up here: confirmations,
        rejections, interview and assessment invitations, offers and replies. JobFlow suggests a move; nothing changes until you accept it.
      </EmptyState>
    );
  }
  return (
    <div className="space-y-12">
      <section aria-labelledby="pending">
        <SectionTitle aside={<span className="tabular">{pending.length}</span>}>
          <span id="pending">Waiting for you</span>
        </SectionTitle>
        {pending.length ? <MailList items={pending} choices={choiceList} /> : <p className="text-sm text-muted-foreground">Nothing to decide.</p>}
      </section>
      {rest.length > 0 && (
        <section aria-labelledby="recent">
          <SectionTitle>
            <span id="recent">Recent</span>
          </SectionTitle>
          <MailList items={rest} choices={choiceList} />
        </section>
      )}
    </div>
  );
}

export default function InboxPage() {
  return (
    <>
      <PageHeader
        title="Email updates"
        description={
          <>
            Emails about your applications, read by JobFlow. A suggested move happens only when you press Move. Set-up:{" "}
            <Link href="/outreach" className="underline underline-offset-4">
              Outreach
            </Link>{" "}
            drafts and these updates both come from the Gmail script.
          </>
        }
      />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <Inbox />
        </Suspense>
      </PageBody>
    </>
  );
}
