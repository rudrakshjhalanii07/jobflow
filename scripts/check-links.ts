// Apply-link check for the owner's HN jobs (JOBFLOW_OWNER_USER_ID): is the HN
// post deleted or marked filled, and is a linked ATS posting gone?
//
//   pnpm check-links                 dry run: fetches, writes NOTHING; prints a report
//   pnpm check-links --write         records verdicts, closes and reopens jobs
//   pnpm check-links --report=FILE   also write the report as Markdown
//
// Only the owner's HN jobs are read or written; test accounts are never
// touched. Needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY and
// JOBFLOW_OWNER_USER_ID (read from .env.local).

import { existsSync, writeFileSync } from "node:fs";
import { checkHnLinks, type LinkCheckRow } from "@/lib/discovery/link-check-run";
import { createAdminClient } from "@/lib/supabase/admin";

const write = process.argv.includes("--write");
const reportPath = process.argv.find((a) => a.startsWith("--report="))?.slice("--report=".length);

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const secret = process.env.SUPABASE_SECRET_KEY?.trim();
const owner = process.env.JOBFLOW_OWNER_USER_ID?.trim();
if (!secret || !owner) throw new Error("SUPABASE_SECRET_KEY and JOBFLOW_OWNER_USER_ID must be set (.env.local).");
const db = createAdminClient(secret);

const { data: profile, error } = await db.from("profiles").select("is_test_account").eq("id", owner).maybeSingle();
if (error || !profile) throw new Error(`Owner profile not found: ${error?.message ?? "no row"}`);
if (profile.is_test_account) throw new Error("JOBFLOW_OWNER_USER_ID is a test account; the link check runs for the real owner only.");

const started = Date.now();
const rows = await checkHnLinks(db, owner, {
  write,
  onProgress: (done, total) => {
    if (done % 10 === 0 || done === total) process.stderr.write(`checked ${done}/${total}\n`);
  },
});

const by = (a: LinkCheckRow["action"]) => rows.filter((r) => r.action === a);
const verdicts: Record<string, number> = {};
for (const r of rows) verdicts[r.result.verdict] = (verdicts[r.result.verdict] ?? 0) + 1;
const line = (r: LinkCheckRow) => `- ${r.company_name}: ${r.title}. ${r.result.reason}${r.result.evidence ? ` (${r.result.evidence})` : ""}`;

const report = [
  `# HN apply-link check (${write ? "written" : "dry run, nothing written"})`,
  "",
  `${rows.length} HN jobs checked in ${Math.round((Date.now() - started) / 1000)} s. Verdicts: ${Object.entries(verdicts).map(([k, v]) => `${v} ${k}`).join(", ")}.`,
  "",
  `## ${write ? "Closed" : "Would close"} (${by("close").length})`,
  ...by("close").map(line),
  "",
  `## ${write ? "Reopened" : "Would reopen"} (${by("reopen").length})`,
  ...by("reopen").map(line),
  "",
  `## Broken apply link, left open (${by("flag").length})`,
  ...by("flag").map(line),
  "",
  `## Couldn't check (${rows.filter((r) => r.result.verdict === "unknown").length})`,
  ...rows.filter((r) => r.result.verdict === "unknown").map(line),
].join("\n");

console.log(report);
if (reportPath) writeFileSync(reportPath, report + "\n");
