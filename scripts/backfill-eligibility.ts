// Phase 1 backfill: check every existing job's eligibility against its
// owner's settings, and report the result.
//
//   pnpm backfill:eligibility            dry run: reads only, prints what would change
//   pnpm backfill:eligibility --write    writes eligibility verdicts
//
// Safe to rerun: one job_eligibility row per job (upsert), identical results
// are not rewritten, changed verdicts are logged to activity_log with the old
// value, and the owner's overrides and relevance are never touched. Accounts
// without eligibility settings are skipped. Test accounts
// (profiles.is_test_account) are never written to, even with --write: they
// are only read and reported apart from real ones.
//
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (read from .env.local).

import { existsSync } from "node:fs";
import { ELIGIBILITY, RELEVANCE } from "@/lib/domain";
import { ELIGIBILITY_RULE_VERSION } from "@/lib/eligibility/classify";
import { reclassifyAllJobs, type ReclassifyReport } from "@/lib/eligibility/service";
import { createAdminClient } from "@/lib/supabase/admin";

const write = process.argv.includes("--write");
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const secret = process.env.SUPABASE_SECRET_KEY?.trim();
if (!secret) throw new Error("SUPABASE_SECRET_KEY is not set (.env.local).");
const db = createAdminClient(secret);

type Group = {
  accounts: number;
  configuredAccounts: number;
  jobs: number;
  relevance: Record<string, number>;
  eligibility: Record<string, number>;
  submittedByOwner: number;
  provenanceUnknown: number;
  run: Pick<ReclassifyReport, "created" | "changed" | "unchanged" | "failed">;
};

const newGroup = (): Group => ({
  accounts: 0,
  configuredAccounts: 0,
  jobs: 0,
  relevance: Object.fromEntries([...RELEVANCE, "not_matched"].map((r) => [r, 0])),
  eligibility: Object.fromEntries([...ELIGIBILITY, "not_checked"].map((e) => [e, 0])),
  submittedByOwner: 0,
  provenanceUnknown: 0,
  run: { created: 0, changed: 0, unchanged: 0, failed: 0 },
});

async function main() {
  const { data: profiles, error } = await db.from("profiles").select("id, is_test_account").order("created_at");
  if (error) throw new Error(`Could not list accounts: ${error.message}`);

  const groups = { genuine: newGroup(), test: newGroup() };
  for (const p of profiles ?? []) {
    const g = p.is_test_account ? groups.test : groups.genuine;
    g.accounts++;

    const dryRun = !write || p.is_test_account;
    const report = await reclassifyAllJobs(db, p.id, { dryRun });
    if (report.configured) g.configuredAccounts++;
    g.run.created += report.created;
    g.run.changed += report.changed;
    g.run.unchanged += report.unchanged;
    g.run.failed += report.failed;

    // Counts from the stored rows (read-only), with overrides applied, as the app shows them.
    const { data: jobs, error: jobsError } = await db
      .from("jobs")
      .select("effective_relevance, effective_eligibility, submitted_via")
      .eq("user_id", p.id);
    if (jobsError) throw new Error(`Could not count jobs: ${jobsError.message}`);
    for (const j of jobs ?? []) {
      g.jobs++;
      g.relevance[j.effective_relevance ?? "not_matched"]++;
      if (j.submitted_via === "app_form") g.submittedByOwner++;
      if (j.submitted_via === null) g.provenanceUnknown++;
      if (!dryRun || !report.configured) g.eligibility[j.effective_eligibility ?? "not_checked"]++;
    }
    // Not written (dry run, or a test account): show the computed verdicts.
    if (dryRun && report.configured) {
      for (const e of ELIGIBILITY) g.eligibility[e] += report.verdicts[e];
      g.eligibility.not_checked += report.processed - Object.values(report.verdicts).reduce((a, b) => a + b, 0);
    }
  }

  console.log(JSON.stringify({ mode: write ? "write" : "dry-run", rule_version: ELIGIBILITY_RULE_VERSION, ...groups }, null, 2));
  if (groups.genuine.run.failed + groups.test.run.failed > 0) process.exitCode = 1;
}

await main();
