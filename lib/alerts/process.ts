import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { screenJob, screenKey, type Screening } from "@/lib/discovery/screen";
import { recordScreened, upsertLeads } from "@/lib/discovery/store";
import type { CompanyLead } from "@/lib/discovery/types";
import { loadEligibilityProfile } from "@/lib/eligibility/service";
import { runIngestBatch } from "@/lib/ingestion/run";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { titleKind } from "@/lib/matching/classify";
import { loadMatcher } from "@/lib/matching/service";
import type { Database } from "@/lib/supabase/database.types";
import { alertJobToNormalized, isLinkedInAlert, linkedinJobUrl, parseLinkedInAlert, type AlertEmail } from "./linkedin";

type Db = SupabaseClient<Database>;

export type AlertJobReport = {
  linkedinId: string;
  title: string;
  company: string;
  location: string | null;
  keep: boolean;
  relevance: string | null;
  eligibility: string | null;
  reasons: string[];
};

export type AlertEmailReport = {
  id: string;
  subject: string;
  skipped?: string;
  jobs: AlertJobReport[];
  problems: string[];
  /** Only when stored (not a dry run). */
  stored?: { inserted: number; duplicate: number; errors: number; screenedOut: number; runId: string | null };
};

export type AlertReport = { dryRun: boolean; emails: AlertEmailReport[]; leads: { added: number; updated: number } | null };

/**
 * Read LinkedIn alert emails for the owner: each job is screened the same
 * way as a discovered posting. Jobs that pass become jobs (through the
 * normal ingestion, one run per email, idempotent by Gmail message id);
 * clear failures are kept as screened postings; companies hiring for an
 * engineering role become leads for the resolver. A dry run parses and
 * screens and writes nothing.
 */
export async function processLinkedInAlerts(db: Db, userId: string, emails: AlertEmail[], options: { dryRun: boolean }): Promise<AlertReport> {
  const matcher = await loadMatcher(db, userId);
  const profile = await loadEligibilityProfile(db, userId);
  const key = screenKey(matcher, profile);
  const report: AlertReport = { dryRun: options.dryRun, emails: [], leads: null };
  const leads: CompanyLead[] = [];

  for (const email of emails) {
    const entry: AlertEmailReport = { id: email.id, subject: email.subject, jobs: [], problems: [] };
    report.emails.push(entry);
    if (!isLinkedInAlert(email)) {
      entry.skipped = "Not from LinkedIn's job-alert address";
      continue;
    }
    const parsed = parseLinkedInAlert(email);
    entry.problems.push(...parsed.problems);

    const kept: NormalizedJobInput[] = [];
    const screenedOut: { job: NormalizedJobInput; screening: Screening }[] = [];
    for (const job of parsed.jobs) {
      const normalized = alertJobToNormalized(job, email);
      const screening = screenJob(normalized, matcher, profile);
      if (!screening) {
        entry.problems.push(`Job ${job.linkedinId}: not a valid job`);
        continue;
      }
      entry.jobs.push({
        linkedinId: job.linkedinId,
        title: job.title,
        company: job.company,
        location: job.location ?? null,
        keep: screening.keep,
        relevance: screening.relevance,
        eligibility: screening.eligibility,
        reasons: screening.reasons,
      });
      if (screening.keep) kept.push(normalized);
      else screenedOut.push({ job: normalized, screening });
      // A company hiring for a role the owner targets may have more on its own board.
      const kind = titleKind(job.title);
      if ((kind === "engineering" || kind === "product") && matcher.families.includes(kind)) {
        leads.push({
          name: job.company,
          ats: [],
          evidenceUrl: linkedinJobUrl(job.linkedinId),
          source: "linkedin_alert",
          postedByCompany: false,
          contacts: { emails: [] },
        });
      }
    }
    if (options.dryRun) continue;

    let stored: AlertEmailReport["stored"] = { inserted: 0, duplicate: 0, errors: 0, screenedOut: screenedOut.length, runId: null };
    if (kept.length) {
      const result = await runIngestBatch(db, userId, {
        trigger: "webhook",
        sourceType: "gmail_linkedin_alerts",
        idempotencyKey: `gmail:${email.id}`,
        jobs: kept,
      });
      if (result.status === "error") entry.problems.push(result.message);
      else {
        stored = { ...stored, inserted: result.counts.inserted, duplicate: result.counts.duplicate, errors: result.counts.errors, runId: result.runId };
        entry.problems.push(...result.errors.map((e) => `Job ${String((kept[e.index]?.externalId as string | undefined) ?? e.index)}: ${e.message}`));
      }
    }
    if (screenedOut.length) {
      await recordScreened(
        db,
        userId,
        null,
        key,
        screenedOut.map(({ job, screening }) => ({
          source: "linkedin_email",
          externalId: String(job.externalId),
          canonicalUrl: (job.sourceUrl as string | undefined) ?? null,
          companyName: job.companyName,
          title: job.title,
          location: (job.location as string | undefined) ?? null,
          screening,
        })),
      );
    }
    entry.stored = stored;
  }

  if (!options.dryRun && leads.length) report.leads = await upsertLeads(db, userId, leads);
  return report;
}
