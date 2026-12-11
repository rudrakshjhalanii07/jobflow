// Re-screen LinkedIn alert jobs that the screen left out, with today's rules
// and profile, for the owner (JOBFLOW_OWNER_USER_ID). Alerts are forwarded
// once and never fetched again, so when the rules or target roles change,
// their screened-out jobs don't come back by themselves the way board
// postings do on the next collection.
//
//   pnpm rescreen:alerts                         dry run: writes NOTHING; lists what would be added
//   pnpm rescreen:alerts --as-if="Product manager"
//                                                dry run as if these target roles were also chosen
//   pnpm rescreen:alerts --write                 stores the jobs that now pass, through the normal ingestion
//
// Only what the alert said is used (title, company, location, LinkedIn id):
// the same as when the alert arrived. The screened record stays as history.
// Test accounts are never read or written. Needs NEXT_PUBLIC_SUPABASE_URL,
// SUPABASE_SECRET_KEY and JOBFLOW_OWNER_USER_ID (read from .env.local).

import { existsSync } from "node:fs";
import { linkedinJobUrl } from "@/lib/alerts/linkedin";
import { screenJob, screenKey } from "@/lib/discovery/screen";
import { loadEligibilityProfile } from "@/lib/eligibility/service";
import { runIngestBatch } from "@/lib/ingestion/run";
import { MAX_BATCH } from "@/lib/ingestion/webhook";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { classify, roleFamilies } from "@/lib/matching/classify";
import { detectTechnologies } from "@/lib/matching/extract";
import { loadMatcher, type Matcher } from "@/lib/matching/service";
import { createAdminClient } from "@/lib/supabase/admin";

const write = process.argv.includes("--write");
const asIf = (process.argv.find((a) => a.startsWith("--as-if="))?.slice("--as-if=".length) ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
if (write && asIf.length) throw new Error("--as-if is for dry runs only: choose the roles in Settings, then run --write.");

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const secret = process.env.SUPABASE_SECRET_KEY?.trim();
const owner = process.env.JOBFLOW_OWNER_USER_ID?.trim();
if (!secret || !owner) throw new Error("SUPABASE_SECRET_KEY and JOBFLOW_OWNER_USER_ID must be set (.env.local).");
const db = createAdminClient(secret);

const { data: profile, error: profileError } = await db.from("profiles").select("is_test_account, target_roles").eq("id", owner).maybeSingle();
if (profileError || !profile) throw new Error(`Owner profile not found: ${profileError?.message ?? "no row"}`);
if (profile.is_test_account) throw new Error("JOBFLOW_OWNER_USER_ID is a test account; this runs for the real owner only.");

let matcher: Matcher = await loadMatcher(db, owner);
if (asIf.length) {
  const families = roleFamilies([...profile.target_roles, ...asIf]);
  const base = matcher;
  matcher = { ...base, families, match: (job) => classify(job, detectTechnologies(job, base.dictionary), base.profile, base.settings, families) };
}
const eligibility = await loadEligibilityProfile(db, owner);
const key = screenKey(matcher, eligibility);

const { data: rows, error } = await db
  .from("screened_postings")
  .select("external_id, canonical_url, company_name, title, location, relevance, eligibility, first_seen_at")
  .eq("user_id", owner)
  .eq("source", "linkedin_email")
  .order("first_seen_at", { ascending: true })
  .limit(5000);
if (error) throw new Error(`Could not read screened alert jobs: ${error.message}`);

const passing: { job: NormalizedJobInput; was: string; now: string }[] = [];
for (const r of rows) {
  const url = linkedinJobUrl(r.external_id);
  const job: NormalizedJobInput = {
    source: "linkedin_email",
    externalId: r.external_id,
    title: r.title,
    companyName: r.company_name,
    location: r.location ?? undefined,
    sourceUrl: url,
    applyUrl: url,
    metadata: { rescreened: true, firstSeenInAlert: r.first_seen_at },
    raw: { linkedinId: r.external_id, title: r.title, company: r.company_name, location: r.location },
  };
  const s = screenJob(job, matcher, eligibility);
  if (s?.keep) passing.push({ job, was: `${r.relevance} / ${r.eligibility}`, now: `${s.relevance} / ${s.eligibility}` });
}

console.log(
  `${write ? "WRITE" : "DRY RUN"}${asIf.length ? ` as if also targeting: ${asIf.join(", ")}` : ""}. Role families: ${matcher.families.join(", ")}.`,
);
console.log(`Screened-out alert jobs: ${rows.length}. Pass today's screen: ${passing.length}.`);
for (const p of passing) console.log(`  + ${p.job.title} | ${p.job.companyName} | ${p.job.location ?? "-"} | was ${p.was} -> ${p.now}`);

if (write && passing.length) {
  let inserted = 0;
  let duplicate = 0;
  let errors = 0;
  for (let i = 0; i < passing.length; i += MAX_BATCH) {
    const result = await runIngestBatch(db, owner, {
      trigger: "manual",
      sourceType: "gmail_linkedin_alerts",
      idempotencyKey: `rescreen-linkedin:${key}:${i / MAX_BATCH}`,
      jobs: passing.slice(i, i + MAX_BATCH).map((p) => p.job),
    });
    if (result.status === "error") throw new Error(result.message);
    inserted += result.counts.inserted;
    duplicate += result.counts.duplicate;
    errors += result.counts.errors;
    for (const e of result.errors) console.log(`  error at ${i + e.index}: ${e.message}`);
  }
  console.log(`Stored: ${inserted} new, ${duplicate} already there, ${errors} errors.`);
} else if (!write) {
  console.log("Nothing written. Run with --write to store them.");
}
