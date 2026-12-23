import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { agencyNote, duplicateItems } from "@/components/applications/agency-reading";
import { DuplicateList } from "@/components/applications/duplicate-list";
import { ApplicationMaterials } from "@/components/materials/application-materials";
import { StatusSelect } from "@/components/applications/status-select";
import { RelevanceMark } from "@/components/jobs/relevance";
import { PageBody } from "@/components/page";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOnboardedUser } from "@/lib/auth";
import { requestTime } from "@/lib/clock";
import { duplicateReport } from "@/lib/applications/duplicate-check";
import { getApplication, listStatuses } from "@/lib/applications/queries";
import { isOneOf, JOB_SOURCES, SOURCE_LABELS } from "@/lib/domain";
import { APPLICATION_DATE_LABELS } from "@/lib/applications/schema";
import { absoluteDate, dayInputValue, formatDay, relativeDate, workplaceLabel } from "@/lib/format";
import { effectiveRelevance, firstOf } from "@/lib/jobs/queries";
import { parseGrounding } from "@/lib/materials/grounding";
import { listEntries, listLibrary, listMaterials, listResumes } from "@/lib/materials/queries";
import { ANSWER_TEMPLATES } from "@/lib/materials/templates";
import { MailList } from "@/components/mail/mail-list";
import { NewOutreach } from "@/components/outreach/new-outreach";
import { PrefillCommand } from "@/components/prefill/prefill-command";
import { SubmissionList } from "@/components/prefill/submission-list";
import { mailViews } from "@/lib/mail/view";
import { listMail, listOutreach, listSubmissions } from "@/lib/outreach/queries";
import { OUTREACH_KIND_LABELS, OUTREACH_STATUS_LABELS, type OutreachKind, type OutreachStatus } from "@/lib/outreach/schema";
import { OfferForm } from "@/components/interviews/offer-form";
import { PrepFactsPanel } from "@/components/interviews/prep-facts";
import { PrepForm } from "@/components/interviews/prep-form";
import { getOffer, getPrep, prepInputs } from "@/lib/interviews/queries";
import { prepFacts } from "@/lib/interviews/schema";
import { pickResume } from "@/lib/materials/resume-pick";
import { ApplicationDates, ApplicationDetailsForm, ApplicationPeopleForm, DeleteApplication, type DateRow } from "./application-controls";

export const metadata: Metadata = { title: "Application" };

const FIELD_LABELS: Record<string, string> = {
  applied_at: "date applied",
  resume_version: "résumé version",
  salary_expectation: "salary expectation",
  cover_letter: "cover letter",
  notes: "notes",
  channel: "how you applied",
  company_id: "employer",
  agency_company_id: "agency",
  employer_disclosed: "employer disclosure",
  recruiter_contact_id: "recruiter",
};

const sourceLabel = (s: string) => (isOneOf(JOB_SOURCES, s) ? SOURCE_LABELS[s] : s);

type HistoryRow = { id: string; action: string; details: unknown; created_at: string };

function describe(entry: HistoryRow, timeZone: string | null): string {
  const d = (entry.details ?? {}) as Record<string, unknown>;
  const kind = APPLICATION_DATE_LABELS[d.kind as keyof typeof APPLICATION_DATE_LABELS] ?? "Date";
  switch (entry.action) {
    case "application.created":
      return `Created in ${d.to ?? "the pipeline"}`;
    case "application.status_changed":
      return `${d.from ?? "?"} → ${d.to ?? "?"}`;
    case "application.updated": {
      const fields = Array.isArray(d.fields) ? d.fields.map((f) => FIELD_LABELS[String(f)] ?? String(f)) : [];
      return fields.length ? `Updated ${fields.join(", ")}` : "Updated details";
    }
    case "application.date_added":
      return `Added ${kind.toLowerCase()} “${d.title}” for ${absoluteDate(String(d.due_at), timeZone)}`;
    case "application.date_done":
      return `${kind} “${d.title}” done`;
    case "application.date_reopened":
      return `${kind} “${d.title}” reopened`;
    case "application.date_removed":
      return `Removed ${kind.toLowerCase()} “${d.title}”`;
    case "application.follow_up_scheduled":
      return `Follow-up scheduled for ${absoluteDate(String(d.due_at), timeZone)} (${d.days} days after applying)`;
    case "application.follow_ups_dismissed":
      return `${d.count} pending follow-up${d.count === 1 ? "" : "s"} dismissed on moving to ${d.status}`;
    case "application.duplicate_warning_overridden": {
      const n = Array.isArray(d.matches) ? d.matches.length : 0;
      return `${d.stage === "applied" ? "Moved to Applied" : "Created"} despite ${n} possible duplicate${n === 1 ? "" : "s"}`;
    }
    case "material.drafted":
      return d.kind === "cover_letter" ? "Drafted a cover letter" : `Added the question “${d.question}”`;
    case "material.updated":
      return `Edited ${d.kind === "cover_letter" ? "the cover letter" : "an answer"}${d.unapproved ? " (back to draft)" : ""}`;
    case "material.approved": {
      const n = Array.isArray(d.overridden) ? d.overridden.length : 0;
      const what = d.kind === "cover_letter" ? "the cover letter" : `the answer to “${d.question}”`;
      return n ? `Approved ${what} despite ${n} unchecked claim${n === 1 ? "" : "s"}` : `Approved ${what}`;
    }
    case "material.unapproved":
      return `Moved ${d.kind === "cover_letter" ? "the cover letter" : "an answer"} back to draft`;
    case "material.deleted":
      return `Deleted ${d.kind === "cover_letter" ? "a cover letter" : `the answer to “${d.question}”`}`;
    case "resume.tailored":
      return `Tailored “${d.base}” for this job`;
    case "application.resume_set":
      return d.name ? `Résumé set to “${d.name}”` : "Résumé cleared";
    case "application.resume_suggested":
      return `Started with the résumé “${d.name}”: ${d.reason}`;
    case "resume.approved":
      return "Approved the tailored résumé";
    case "resume.updated":
      return "Edited the tailored résumé";
    case "resume.unapproved":
      return "Moved the tailored résumé back to draft";
    case "resume.file_uploaded":
      return `Attached ${d.file_name} to the tailored résumé`;
    case "resume.file_removed":
      return "Removed the tailored résumé's PDF";
    case "resume.deleted":
      return `Deleted the résumé “${d.name}”`;
    case "submission.captured":
      return d.trigger === "submit_click" ? "Submission snapshot taken on your Submit click" : "Submission snapshot taken";
    case "mail.received":
      return `Email: ${d.subject ?? "(no subject)"}${d.suggestion ? ` (suggests ${d.suggestion})` : ""}`;
    case "mail.suggestion_accepted":
      return `Moved to ${d.to} from an email`;
    case "mail.suggestion_dismissed":
      return "Dismissed an email's suggestion";
    case "mail.linked":
      return `Linked the email “${d.subject}”`;
    case "outreach.drafted":
      return "Drafted outreach";
    case "outreach.approved":
      return "Approved outreach";
    case "outreach.sent":
      return "Outreach sent";
    case "outreach.replied":
      return "Outreach replied";
    case "outreach.gmail_draft_created":
      return "Outreach put in Gmail drafts";
    case "contact.created":
      return "Saved a contact";
    case "application.prep_updated":
      return "Updated the interview prep sheet";
    case "application.round_notes_updated":
      return `Notes on “${d.title}”`;
    case "offer.recorded":
      return `Recorded an offer (${d.currency})`;
    case "offer.updated":
      return d.to ? `Offer: ${d.from} → ${d.to}` : "Edited the offer";
    case "offer.deleted":
      return "Deleted the offer";
    case "application.people_updated": {
      const fields = Array.isArray(d.fields) ? d.fields.map((f) => FIELD_LABELS[String(f)] ?? String(f)) : [];
      return fields.length ? `Updated ${fields.join(", ")}` : "Updated who's involved";
    }
    default:
      return entry.action;
  }
}

async function ApplicationDetail({ params, searchParams }: PageProps<"/applications/[id]">) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { supabase, user, profile } = await requireOnboardedUser();
  const [app, statuses] = await Promise.all([getApplication(supabase, user.id, id), listStatuses(supabase, user.id)]);
  if (!app) notFound();

  const job = firstOf(app.job);
  const report = job ? await duplicateReport(supabase, user.id, job.id) : null;
  const status = firstOf(app.status);
  const tz = profile.timezone;
  const now = await requestTime();
  const link = job?.apply_url ?? job?.source_url;
  const dates: DateRow[] = app.dates.map((d) => ({
    id: d.id,
    kind: d.kind,
    title: d.title,
    when: absoluteDate(d.due_at, tz) ?? "",
    status: d.status,
    note: d.note,
    past: Date.parse(d.due_at) <= now,
  }));
  const employer = firstOf(app.employer);
  const agency = firstOf(app.agency);
  const recruiter = firstOf(app.recruiter);
  const employerMode = !app.employer_disclosed ? "undisclosed" : app.company_id && app.company_id !== job?.company_id ? "named" : "posting";
  // Nothing recorded yet and the posting reads as an agency's: suggest it,
  // without saving. A client is named only if the posting names it.
  const signal = report?.agency;
  const suggest = !app.channel && !app.agency_company_id && signal?.involvement === "agency" ? signal : null;
  const suggestedMode = suggest ? (suggest.client === "disclosed" && suggest.clientName ? "named" : "undisclosed") : null;
  const employerLabel = employerMode === "undisclosed" ? "Client not disclosed" : employerMode === "named" ? employer?.name : job?.company_name;
  const [materials, resumes, library, entries, submissions, mail, outreach, prep, prepIn, offer] = await Promise.all([
    listMaterials(supabase, user.id, app.id),
    listResumes(supabase, user.id),
    listLibrary(supabase, user.id),
    listEntries(supabase, user.id),
    listSubmissions(supabase, user.id, app.id),
    listMail(supabase, user.id, { applicationId: app.id, limit: 50 }),
    listOutreach(supabase, user.id, { applicationId: app.id }),
    getPrep(supabase, user.id, app.id),
    prepInputs(supabase, user.id, app),
    getOffer(supabase, user.id, app.id),
  ]);
  const facts = prepFacts({ jobTechs: prepIn.jobTechs, entries, stack: prepIn.stack });
  const statusKey = status?.system_key ?? null;
  const showOffer = Boolean(offer) || statusKey === "offer";
  const money = (n: number | null) => (n === null || n === undefined ? "" : String(Number(n)));
  const stageLabels = new Map(statuses.filter((s) => s.system_key).map((s) => [s.system_key!, s.label]));
  const mailItems = mailViews(mail, { labels: stageLabels, timeZone: tz, choices: new Map() });
  const materialView = (m: (typeof materials)[number]) => ({
    id: m.id,
    kind: m.kind as "cover_letter" | "answer",
    question: m.question,
    body: m.body,
    status: m.status,
    origin: m.origin,
    applicationId: m.application_id,
    grounding: parseGrounding(m.grounding),
  });
  const statusChanges = app.history.filter((h) => h.action === "application.created" || h.action === "application.status_changed");

  return (
    <>
      <header className="border-b border-border px-5 pt-8 pb-6 lg:px-10 lg:pt-10">
        <Link href="/applications" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Applications
        </Link>
        {sp.created === "1" && (
          <p role="status" className="mb-5 rounded-md bg-brand-wash px-3 py-2 text-sm text-brand-ink">
            Application created. Add dates and notes as it moves along.
          </p>
        )}
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 space-y-2">
            {job && <RelevanceMark relevance={effectiveRelevance(job)} overridden={Boolean(job.relevance_override)} />}
            <h1 className="text-3xl leading-tight sm:text-4xl">{job?.title}</h1>
            <p className="text-base">
              {employerMode !== "undisclosed" && (employer?.id ?? job?.company_id) ? (
                <Link href={`/companies/${employer?.id ?? job?.company_id}`} className="font-medium hover:underline hover:underline-offset-4">
                  {employerLabel}
                </Link>
              ) : (
                <span className="font-medium">{employerLabel}</span>
              )}
              {agency && (
                <span className="text-muted-foreground">
                  {" "}
                  · via{" "}
                  <Link href={`/companies/${agency.id}`} className="hover:underline hover:underline-offset-4">
                    {agency.name}
                  </Link>
                </span>
              )}
              {job?.location && <span className="text-muted-foreground"> · {job.location}</span>}
              {workplaceLabel(job?.workplace_type ?? null) && <span className="text-muted-foreground"> · {workplaceLabel(job?.workplace_type ?? null)}</span>}
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Status
              <StatusSelect applicationId={app.id} statusId={app.status_id} statuses={statuses} label="Application status" className="h-9 min-w-44" />
            </label>
            {job && (
              <Link href={`/jobs/${job.id}`} className="inline-flex h-9 items-center rounded-md px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">
                View job
              </Link>
            )}
            {link && (
              <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-1 rounded-md px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">
                Posting <ArrowUpRight className="size-3.5" />
              </a>
            )}
          </div>
        </div>
      </header>

      <PageBody className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-labelledby="details" className="min-w-0 space-y-4">
          <h2 id="details" className="text-xl">
            Details
          </h2>
          <ApplicationDetailsForm
            applicationId={app.id}
            values={{
              appliedAt: dayInputValue(app.applied_at),
              resumeVersion: app.resume_version ?? "",
              salaryExpectation: app.salary_expectation ?? "",
              coverLetter: app.cover_letter ?? "",
              notes: app.notes ?? "",
            }}
          />

          <h2 id="materials" className="pt-6 text-xl">
            Materials
          </h2>
          <ApplicationMaterials
            applicationId={app.id}
            resumeId={app.resume_id}
            suggestion={(() => {
              const pick = pickResume(
                job?.title ?? "",
                resumes.map((r) => ({
                  id: r.id,
                  name: r.name,
                  kind: r.kind,
                  status: r.status,
                  headline: typeof (r.content as { headline?: unknown } | null)?.headline === "string" ? (r.content as { headline: string }).headline : null,
                  updatedAt: r.updated_at,
                })),
              );
              return pick ? { id: pick.id, name: pick.name, reason: pick.reason } : null;
            })()}
            resumes={resumes.map((r) => ({ id: r.id, name: r.name, kind: r.kind, status: r.status, forThisApplication: r.application_id === app.id }))}
            coverLetters={materials.filter((m) => m.kind === "cover_letter").map(materialView)}
            answers={materials.filter((m) => m.kind === "answer").map(materialView)}
            library={library.map((l) => ({ id: l.id, question: l.question, status: l.status }))}
            templates={ANSWER_TEMPLATES.map((t) => ({ key: t.key, question: t.question }))}
            entryCount={entries.length}
          />

          <h2 id="prefill" className="pt-6 text-xl">
            Prefill the form
          </h2>
          <div className="space-y-3 text-sm">
            <p className="max-w-2xl text-muted-foreground">
              On your computer, in the JobFlow folder, this opens the application form in Chrome and fills what JobFlow knows: your profile, the approved résumé
              and its PDF, the approved cover letter and answers. It never presses Submit and leaves personal and consent questions to you. When you submit,
              it saves a snapshot of what you sent here. Add <code className="font-mono text-xs">--dry-run</code> to see the plan without filling.
            </p>
            <PrefillCommand applicationId={app.id} />
            {submissions.length > 0 && (
              <>
                <h3 className="pt-2 text-base">What you submitted</h3>
                <SubmissionList applicationId={app.id} items={submissions} timeZone={tz} />
              </>
            )}
          </div>

          <h2 id="outreach" className="pt-6 text-xl">
            Outreach
          </h2>
          <div className="space-y-4">
            <NewOutreach applicationId={app.id} defaultKind={app.applied_at ? "application_follow_up" : "recruiter_email"} />
            {outreach.length > 0 && (
              <ul className="divide-y divide-border border-y border-border text-sm">
                {outreach.map((o) => (
                  <li key={o.id} className="flex justify-between gap-4 py-3">
                    <Link href={`/outreach/${o.id}`} className="font-medium hover:underline hover:underline-offset-4">
                      {o.subject || OUTREACH_KIND_LABELS[o.kind as OutreachKind]}
                    </Link>
                    <span className="shrink-0 text-muted-foreground">
                      {OUTREACH_STATUS_LABELS[o.status as OutreachStatus]}
                      {firstOf(o.contact)?.name && ` · ${firstOf(o.contact)?.name}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {mailItems.length > 0 && (
            <>
              <h2 id="emails" className="pt-6 text-xl">
                Emails
              </h2>
              <MailList items={mailItems} showApplication={false} />
            </>
          )}

          <h2 id="prep" className="pt-6 text-xl">
            Interview prep
          </h2>
          <div className="space-y-4">
            <p className="max-w-2xl text-sm text-muted-foreground">
              Beside your notes: the posting&rsquo;s stack against yours and the entries in your library that cover it, quoted as you wrote them. Notes on each round go
              on its date, under Interviews and follow-ups.
            </p>
            <PrepFactsPanel facts={facts} labels={prepIn.labels} contacts={prepIn.contacts} answers={prepIn.answers} />
            <PrepForm applicationId={app.id} values={{ research: prep?.research ?? "", questionsToAsk: prep?.questions_to_ask ?? "", notes: prep?.notes ?? "" }} />
          </div>

          <h2 id="offer" className="pt-6 text-xl">
            Offer
          </h2>
          {(() => {
            const form = (
              <OfferForm
                applicationId={app.id}
                exists={Boolean(offer)}
                values={{
                  currency: offer?.currency ?? "",
                  baseAmount: money(offer?.base_amount ?? null),
                  basePeriod: offer?.base_period ?? "year",
                  bonusAmount: money(offer?.bonus_amount ?? null),
                  signingBonus: money(offer?.signing_bonus ?? null),
                  equitySummary: offer?.equity_summary ?? "",
                  equityAnnualValue: money(offer?.equity_annual_value ?? null),
                  benefits: offer?.benefits ?? "",
                  workplaceType: offer?.workplace_type ?? "",
                  location: offer?.location ?? "",
                  employmentType: offer?.employment_type ?? "",
                  startDate: offer?.start_date ?? "",
                  decisionDeadline: offer?.decision_deadline ?? "",
                  receivedOn: offer?.received_on ?? "",
                  status: offer?.status ?? "pending",
                  notes: offer?.notes ?? "",
                }}
              />
            );
            return showOffer ? (
              <div className="space-y-3">
                {offer && (
                  <p className="text-sm text-muted-foreground">
                    Compare it with your other offers on{" "}
                    <Link href="/offers" className="underline underline-offset-4">
                      Offers
                    </Link>
                    .
                  </p>
                )}
                {form}
              </div>
            ) : (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Record an offer</summary>
                <div className="pt-4">{form}</div>
              </details>
            );
          })()}

          <h2 id="people" className="pt-6 text-xl">
            Who&rsquo;s involved
          </h2>
          <ApplicationPeopleForm
            applicationId={app.id}
            postingCompany={job?.company_name ?? "The company"}
            suggested={suggest ? `${agencyNote(suggest)}, from “${suggest.evidence[0]?.quote}”.` : null}
            values={{
              channel: app.channel ?? (suggest ? "agency" : ""),
              employerMode: suggestedMode ?? employerMode,
              employerName: suggestedMode === "named" ? (suggest?.clientName ?? "") : employerMode === "named" ? (employer?.name ?? "") : "",
              agencyName: agency?.name ?? (suggest ? (job?.company_name ?? "") : ""),
              recruiterName: recruiter?.name ?? "",
              recruiterEmail: recruiter?.email ?? "",
              recruiterLinkedin: recruiter?.linkedin_url ?? "",
            }}
          />
        </section>

        <aside className="space-y-10 text-sm">
          <section aria-labelledby="dates" className="space-y-3">
            <h2 id="dates" className="text-lg">
              Interviews and follow-ups
            </h2>
            <ApplicationDates applicationId={app.id} dates={dates} />
          </section>

          {report && report.duplicates.length > 0 && (
            <section aria-labelledby="duplicates" className="space-y-3">
              <h2 id="duplicates" className="text-lg">
                Possible duplicates
              </h2>
              <DuplicateList items={duplicateItems(report.duplicates, sourceLabel)} />
            </section>
          )}

          <section aria-labelledby="history" className="space-y-3">
            <h2 id="history" className="text-lg">
              Status history
            </h2>
            <ol className="space-y-2" aria-label="Status history">
              {statusChanges.map((h) => (
                <li key={h.id} className="flex justify-between gap-3">
                  <span>{describe(h, tz)}</span>
                  <time dateTime={h.created_at} title={absoluteDate(h.created_at, tz) ?? undefined} className="shrink-0 text-muted-foreground">
                    {relativeDate(h.created_at, now)}
                  </time>
                </li>
              ))}
            </ol>
            <p className="text-xs text-muted-foreground">
              In {status?.label} since {absoluteDate(app.status_changed_at, tz)}
              {app.applied_at && ` · applied ${formatDay(app.applied_at)}`}
            </p>
          </section>

          <section aria-labelledby="activity" className="space-y-3">
            <h2 id="activity" className="text-lg">
              Activity
            </h2>
            <ol className="space-y-2 text-muted-foreground" aria-label="Activity">
              {app.history.map((h) => (
                <li key={h.id} className="flex justify-between gap-3">
                  <span className="text-foreground">{describe(h, tz)}</span>
                  <time dateTime={h.created_at} className="shrink-0">
                    {absoluteDate(h.created_at, tz)}
                  </time>
                </li>
              ))}
            </ol>
          </section>

          <DeleteApplication applicationId={app.id} />
        </aside>
      </PageBody>
    </>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-4 px-5 py-10 lg:px-10" role="status" aria-label="Loading">
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-9 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="mt-10 h-40 w-full max-w-3xl" />
    </div>
  );
}

export default function ApplicationPage(props: PageProps<"/applications/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <ApplicationDetail {...props} />
    </Suspense>
  );
}
