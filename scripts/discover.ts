// Automated discovery for the owner's account (JOBFLOW_OWNER_USER_ID):
// HN hiring posts -> company leads -> careers pages / ATS links -> verified
// boards -> screened postings.
//
//   pnpm discover                 dry run: reads the profile, fetches public
//                                 sources, writes NOTHING; prints a report
//   pnpm discover --write         stores leads, boards and screened jobs
//                                 through the normal pipeline, then collects
//   pnpm discover --report=FILE   also write the report as Markdown
//   pnpm discover --limit=N       resolve at most N leads
//
// Only the owner's account is touched; test accounts are never read for
// discovery or written to. Needs NEXT_PUBLIC_SUPABASE_URL,
// SUPABASE_SECRET_KEY and JOBFLOW_OWNER_USER_ID (read from .env.local).

import { existsSync, writeFileSync } from "node:fs";
import { ADAPTERS } from "@/lib/collectors";
import { collectAll } from "@/lib/collectors/collect";
import { discoverForUser, type DiscoveryReport } from "@/lib/discovery/run";
import { loadEligibilityProfile } from "@/lib/eligibility/service";
import { loadMatcher } from "@/lib/matching/service";
import { mergeLeads, pool, resolveLead, type LeadResolution } from "@/lib/discovery/resolve";
import { screenJob, type Screening } from "@/lib/discovery/screen";
import { newWebContext } from "@/lib/discovery/web";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { createAdminClient } from "@/lib/supabase/admin";

const write = process.argv.includes("--write");
const reportPath = process.argv.find((a) => a.startsWith("--report="))?.slice("--report=".length);
const limit = Number(process.argv.find((a) => a.startsWith("--limit="))?.slice("--limit=".length) ?? "0") || undefined;

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const secret = process.env.SUPABASE_SECRET_KEY?.trim();
const owner = process.env.JOBFLOW_OWNER_USER_ID?.trim();
if (!secret || !owner) throw new Error("SUPABASE_SECRET_KEY and JOBFLOW_OWNER_USER_ID must be set (.env.local).");
const db = createAdminClient(secret);

type Opportunity = { company: string; title: string; location: string | null; relevance: string; eligibility: string | null; url: string | null; via: string };

async function assertOwnerIsReal() {
  const { data, error } = await db.from("profiles").select("is_test_account, work_authorized_countries").eq("id", owner!).maybeSingle();
  if (error || !data) throw new Error(`Owner profile not found: ${error?.message ?? "no row"}`);
  if (data.is_test_account) throw new Error("JOBFLOW_OWNER_USER_ID is a test account; discovery runs for the real owner only.");
  if (!data.work_authorized_countries?.length) throw new Error("Eligibility is not configured in Settings yet.");
}

async function dryRun() {
  const started = Date.now();
  const matcher = await loadMatcher(db, owner!);
  const profile = await loadEligibilityProfile(db, owner!);
  const screen = (j: NormalizedJobInput) => screenJob(j, matcher, profile);

  const hn = await ADAPTERS.hn.collect({}, { fetch, signal: AbortSignal.timeout(60_000) });
  const hnScreened = hn.jobs.map((job) => ({ job, s: screen(job) }));
  const leads = mergeLeads(hn.leads ?? []);
  const todo = limit ? leads.slice(0, limit) : leads;

  const web = newWebContext(fetch, 8_000);
  let done = 0;
  const resolutions: LeadResolution[] = await pool(todo, 8, Date.now() + 30 * 60_000, async (lead) => {
    const r = await resolveLead(lead, web, screen);
    if (++done % 20 === 0) console.error(`[discover] ${done}/${todo.length} leads`);
    return r;
  });
  return summarize({ mode: "dry-run", started, hnScreened, leads: leads.length, resolutions, requests: web.requests });
}

function summarize(input: {
  mode: string;
  started: number;
  hnScreened: { job: NormalizedJobInput; s: Screening | null }[];
  leads: number;
  resolutions: LeadResolution[];
  requests: number;
}) {
  const count = <T,>(xs: T[], f: (x: T) => string) => xs.reduce<Record<string, number>>((m, x) => ((m[f(x)] = (m[f(x)] ?? 0) + 1), m), {});
  const boards = input.resolutions.flatMap((r) => r.boards.map((b) => ({ ...b, lead: r.lead.name })));
  const kept = boards.filter((b) => b.decision !== "discard");

  const opp = (job: NormalizedJobInput, s: Screening, via: string): Opportunity => ({
    company: String(job.companyName),
    title: String(job.title),
    location: (job.location as string | undefined) ?? null,
    relevance: s.relevance,
    eligibility: s.eligibility,
    url: ((job.applyUrl ?? job.sourceUrl) as string | undefined) ?? null,
    via,
  });
  const strongHn = input.hnScreened.filter((x) => x.s?.strong).map((x) => opp(x.job, x.s!, "HN post"));
  const strongActive = kept
    .filter((b) => b.decision === "active")
    .flatMap((b) => b.screened.filter((p) => p.screening?.strong).map((p) => opp(p.job, p.screening!, `${b.key} (active)`)));
  const strongReview = kept
    .filter((b) => b.decision === "review")
    .flatMap((b) => b.screened.filter((p) => p.screening?.strong).map((p) => opp(p.job, p.screening!, `${b.key} (review)`)));

  const allBoardPostings = kept.filter((b) => b.decision === "active").flatMap((b) => b.screened);
  return {
    mode: input.mode,
    minutes: Math.round((Date.now() - input.started) / 6000) / 10,
    requests: input.requests,
    hn: {
      posts: input.hnScreened.length,
      relevance: count(input.hnScreened, (x) => x.s?.relevance ?? "invalid"),
      eligibility: count(input.hnScreened, (x) => x.s?.eligibility ?? "not_checked"),
      stored: input.hnScreened.filter((x) => x.s?.keep).length,
      screenedOut: input.hnScreened.filter((x) => x.s && !x.s.keep).length,
      relevantAndOpen: strongHn.length,
    },
    discovery: {
      leads: input.leads,
      resolved: input.resolutions.length,
      leadsWithBoard: input.resolutions.filter((r) => r.outcome === "resolved").length,
      boardsChecked: boards.length,
      decisions: count(boards, (b) => b.decision),
      foundBy: count(kept, (b) => (b.signals.ownership?.startsWith("Linked from the company's own site") ? "careers_page" : b.signals.ownership ? "hn_post" : "slug_guess")),
      byAts: count(kept, (b) => b.ref.type),
      // Why companies ended with no board.
      noBoard: count(
        input.resolutions.filter((r) => r.outcome === "no_board"),
        (r) =>
          !r.lead.website && r.lead.ats.length === 0
            ? "no website or ATS link in the post"
            : r.steps.some((s) => /read 0 page/.test(s))
              ? "company site could not be read (robots, error, JS-only)"
              : r.lead.ats.length > 0
                ? "linked board had nothing relevant and open"
                : "site read, no Greenhouse/Lever/Ashby board found",
      ),
    },
    activeBoardPostings: {
      postings: allBoardPostings.length,
      relevance: count(allBoardPostings, (p) => p.screening?.relevance ?? "invalid"),
      eligibility: count(allBoardPostings, (p) => p.screening?.eligibility ?? "not_checked"),
      stored: allBoardPostings.filter((p) => p.screening?.keep).length,
      relevantAndOpen: strongActive.length,
    },
    boards: kept.map((b) => ({ key: b.key, company: b.lead, decision: b.decision, confidence: b.confidence, postings: b.postings, strong: b.strong, reasons: b.reasons, signals: b.signals })),
    opportunities: { hn: strongHn, activeBoards: strongActive, reviewBoards: strongReview },
  };
}

function markdown(r: ReturnType<typeof summarize> | DiscoveryReport): string {
  return "```json\n" + JSON.stringify(r, null, 2) + "\n```\n";
}

async function main() {
  await assertOwnerIsReal();
  if (!write) {
    const report = await dryRun();
    console.log(JSON.stringify({ ...report, opportunities: undefined, boards: undefined }, null, 2));
    if (reportPath) writeFileSync(reportPath, markdown(report));
    return;
  }
  const report = await discoverForUser(db, owner!, { deadline: Date.now() + 30 * 60_000, leadLimit: limit, fetch });
  const collected = await collectAll(db, owner!, { trigger: "manual", deadline: Date.now() + 20 * 60_000 });
  const out = { ...report, collected };
  console.log(JSON.stringify(out, null, 2));
  if (reportPath) writeFileSync(reportPath, markdown(out));
}

await main();
