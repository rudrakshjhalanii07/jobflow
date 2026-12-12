// Phase 5C: prefill an application form in your own Chrome, then stop.
//
//   pnpm prefill <application id>             open the form, fill what JobFlow knows, wait for you
//   pnpm prefill <application id> --dry-run   read the form and print the plan; fills nothing, saves nothing
//   pnpm prefill <application id> --url=<u>   use this form address instead of the job's apply link
//
// It runs on your machine, in a visible Chrome window. It fills fields from
// your profile and from materials you approved (the résumé must be approved
// and have its PDF; a cover letter and answers are used only if approved).
// It never presses Submit, never ticks consent boxes, never answers
// demographic questions and never invents an answer: those are listed as
// "left for you".
//
// When you press Submit yourself, it records what the form held at that
// moment and a screenshot: a submission snapshot on the application. It does
// not change the application's status: move it to Applied in JobFlow.
// If your click isn't detected, press Enter here to take the snapshot.
//
// Reads NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY and
// JOBFLOW_OWNER_USER_ID from .env.local. Owner only; never a test account.

import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { chromium, type Frame, type Page } from "@playwright/test";
import { firstOf } from "@/lib/jobs/queries";
import { extractFields, installCapture } from "@/lib/prefill/dom";
import { applyPlan } from "@/lib/prefill/fill";
import { atsOf, formUrl, planFill, resumeFileName, snapshotFields, splitName, type CapturedField, type FillPlan, type FormField, type PrefillPackage } from "@/lib/prefill/plan";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const urlArg = args.find((a) => a.startsWith("--url="))?.slice("--url=".length);
const applicationId = args.find((a) => !a.startsWith("--"));
if (!applicationId || !/^[0-9a-f-]{36}$/i.test(applicationId)) {
  console.error("Usage: pnpm prefill <application id> [--dry-run] [--url=<form address>]\nThe id is in the application's address: /applications/<id>.");
  process.exit(1);
}

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const secret = process.env.SUPABASE_SECRET_KEY?.trim();
const owner = process.env.JOBFLOW_OWNER_USER_ID?.trim();
if (!secret || !owner) throw new Error("SUPABASE_SECRET_KEY and JOBFLOW_OWNER_USER_ID must be set (.env.local).");
const db = createAdminClient(secret);

// --- what JobFlow knows ---------------------------------------------------------------

const { data: profile, error: profileError } = await db
  .from("profiles")
  .select("is_test_account, full_name, location, linkedin_url, github_url, portfolio_url, phone, contact_email")
  .eq("id", owner)
  .maybeSingle();
if (profileError || !profile) throw new Error(`Owner profile not found: ${profileError?.message ?? "no row"}`);
if (profile.is_test_account) throw new Error("JOBFLOW_OWNER_USER_ID is a test account; prefill runs for the real owner only.");

const { data: app, error: appError } = await db
  .from("applications")
  .select("id, job_id, resume_id, status:application_statuses(label, system_key), job:jobs!applications_job_id_fkey(title, company_name, apply_url, source_url)")
  .eq("user_id", owner)
  .eq("id", applicationId)
  .maybeSingle();
if (appError) throw new Error(appError.message);
if (!app) throw new Error("No application with that id.");
const job = firstOf(app.job);
const status = firstOf(app.status);
console.log(`\n${job?.title} · ${job?.company_name} (${status?.label ?? "?"})`);
if (status?.system_key !== "ready_for_review") console.log(`Note: this application is in ${status?.label}, not Ready for review. Prefill works anyway; it only uses approved materials.`);

const problems: string[] = [];
let resume: PrefillPackage["resume"] = null;
if (!app.resume_id) problems.push("No résumé is chosen for this application (Materials → Résumé).");
else {
  const { data: r, error } = await db.from("resumes").select("id, name, status, file_path").eq("user_id", owner).eq("id", app.resume_id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!r) problems.push("The application's résumé no longer exists.");
  else if (r.status !== "approved") problems.push(`The résumé “${r.name}” isn't approved yet.`);
  else if (!r.file_path) problems.push(`The résumé “${r.name}” has no PDF attached.`);
  else resume = { id: r.id, path: r.file_path, fileName: resumeFileName(profile.full_name) };
}
if (problems.length && !dryRun) {
  console.error(`\nNot ready to prefill:\n${problems.map((p) => `  - ${p}`).join("\n")}\nFix these in JobFlow, then run this again (or use --dry-run to see the form).`);
  process.exit(1);
}

const [{ data: materials, error: mError }, authUser] = await Promise.all([
  db
    .from("application_materials")
    .select("id, kind, question, body, application_id, updated_at")
    .eq("user_id", owner)
    .eq("status", "approved")
    .or(`application_id.eq.${app.id},application_id.is.null`)
    .order("updated_at", { ascending: false }),
  db.auth.admin.getUserById(owner),
]);
if (mError) throw new Error(mError.message);
const coverLetter = (materials ?? []).find((m) => m.kind === "cover_letter" && m.application_id === app.id) ?? null;
// This application's answers first, then the library's.
const answers = (materials ?? [])
  .filter((m) => m.kind === "answer" && m.question)
  .sort((a, b) => Number(b.application_id === app.id) - Number(a.application_id === app.id))
  .map((m) => ({ id: m.id, question: m.question!, body: m.body }));

const { first, last } = splitName(profile.full_name);
const pkg: PrefillPackage = {
  firstName: first,
  lastName: last,
  fullName: profile.full_name,
  email: profile.contact_email ?? authUser.data.user?.email ?? null,
  phone: profile.phone,
  location: profile.location,
  linkedin: profile.linkedin_url,
  github: profile.github_url,
  portfolio: profile.portfolio_url,
  resume: null,
  coverLetter: coverLetter ? { id: coverLetter.id, text: coverLetter.body } : null,
  answers,
};

// The PDF goes to a private temp folder under a clean name, for the upload.
if (resume) {
  const { data: blob, error } = await db.storage.from("resumes").download(resume.path);
  if (error || !blob) throw new Error(`Could not download the résumé PDF: ${error?.message ?? "empty"}`);
  const dir = mkdtempSync(path.join(tmpdir(), "jobflow-prefill-"));
  const file = path.join(dir, resume.fileName);
  writeFileSync(file, new Uint8Array(await blob.arrayBuffer()), { mode: 0o600 });
  pkg.resume = { ...resume, path: file };
}

const rawUrl = urlArg ?? job?.apply_url ?? job?.source_url;
if (!rawUrl) throw new Error("The job has no apply link. Pass the form's address with --url=…");
if (/linkedin\.com/i.test(rawUrl)) throw new Error("This is a LinkedIn link. JobFlow doesn't open LinkedIn; pass the company's own form with --url=…");
const url = formUrl(rawUrl);
const ats = atsOf(url);

// --- the browser -----------------------------------------------------------------

const browser = await chromium.launch({ channel: process.env.PREFILL_BROWSER_CHANNEL ?? "chrome", headless: dryRun });
const context = await browser.newContext({ viewport: null });
await context.addInitScript(installCapture);

type Capture = { url: string; fields: CapturedField[] };
let onCapture: ((c: Capture, frame: Frame | null) => void) | null = null;
await context.exposeBinding("__jobflowCapture", (source, payload: Capture) => onCapture?.(payload, source.frame ?? null));

const page = await context.newPage();
console.log(`Opening ${url}`);
await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });

/** The frame holding the form: the one with the most fields (Greenhouse forms are often embedded). */
async function formFrame(p: Page): Promise<{ frame: Frame; fields: FormField[] }> {
  const deadline = Date.now() + 20_000;
  let best: { frame: Frame; fields: FormField[] } = { frame: p.mainFrame(), fields: [] };
  while (Date.now() < deadline) {
    for (const frame of p.frames()) {
      const fields = await frame.evaluate(extractFields).catch(() => [] as FormField[]);
      if (fields.length > best.fields.length) best = { frame, fields };
    }
    if (best.fields.length >= 3) break;
    await p.waitForTimeout(1000);
  }
  return best;
}

const { frame, fields } = await formFrame(page);
if (!fields.length) {
  console.error("No form found on that page. Open the form in a browser, copy its address and pass it with --url=…");
  await browser.close();
  process.exit(1);
}
const plan: FillPlan = planFill(fields, pkg);

function printPlan() {
  console.log(`\nForm: ${ats === "other" ? "unknown ATS" : ats}, ${fields.length} fields`);
  for (const s of plan.steps) console.log(`  fill   ${s.label}  ←  ${s.source}${s.kind === "file" ? ` (${path.basename(s.value)})` : ""}`);
  for (const l of plan.left) console.log(`  ${l.required ? "YOU*" : "you "}   ${l.label}  (${l.reason})`);
  if (problems.length) console.log(`\nBefore a real run:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
}

if (dryRun) {
  printPlan();
  console.log("\nDry run: nothing was filled or saved.");
  await browser.close();
  process.exit(0);
}

// Fill. Typing, choosing and attaching only: no element is clicked or pressed.
const failed = await applyPlan(frame, plan);
printPlan();
if (failed.length) console.log(`\nCouldn't fill (do these yourself):\n${failed.map((f) => `  - ${f}`).join("\n")}`);
console.log(
  "\nReview everything in the browser, fill what's left, and press Submit yourself.\n" +
    "JobFlow records a snapshot when you click Submit. Press Enter here to take one now; type q and Enter to quit.",
);

// --- snapshots ------------------------------------------------------------------------

let saving = Promise.resolve();
async function save(capture: Capture, trigger: "submit_click" | "manual") {
  const shot = await page.screenshot({ fullPage: true }).catch(() => null);
  const id = randomUUID();
  const shotPath = shot ? `${owner}/${app!.id}/${id}.png` : null;
  if (shot && shotPath) {
    const { error } = await db.storage.from("submissions").upload(shotPath, shot, { contentType: "image/png", upsert: false });
    if (error) console.error(`Screenshot not saved: ${error.message}`);
  }
  const fieldsWithSource = snapshotFields(capture.fields, plan);
  const usedMaterials = [...new Set(plan.steps.map((s) => (s.source.startsWith("answer:") ? s.source.slice(7) : s.source === "cover_letter" ? pkg.coverLetter?.id : null)).filter((x): x is string => Boolean(x)))];
  const { error } = await db.from("application_submissions").insert({
    id,
    user_id: owner!,
    application_id: app!.id,
    trigger,
    page_url: capture.url.slice(0, 2000),
    ats,
    fields: fieldsWithSource as unknown as NonNullable<Json>,
    left_for_you: plan.left as unknown as NonNullable<Json>,
    resume_id: pkg.resume?.id ?? null,
    material_ids: usedMaterials,
    screenshot_path: shotPath,
  });
  if (error) {
    console.error(`Snapshot not saved: ${error.message}`);
    return;
  }
  await db.from("activity_log").insert({
    user_id: owner!,
    entity_type: "submission",
    entity_id: id,
    application_id: app!.id,
    job_id: app!.job_id,
    action: "submission.captured",
    details: { trigger, ats, fields: capture.fields.length, filled: plan.steps.length, left: plan.left.length },
  });
  console.log(`Snapshot saved (${trigger === "submit_click" ? "on your Submit click" : "on request"}): ${capture.fields.length} fields${shotPath ? " + screenshot" : ""}.`);
}

onCapture = (c) => {
  saving = saving.then(() => save(c, "submit_click"));
};

const rl = createInterface({ input: process.stdin });
let quitting = false;
const quit = async () => {
  if (quitting) return;
  quitting = true;
  rl.close();
  await saving;
  await browser.close().catch(() => {});
  console.log("Done. In JobFlow, move the application to Applied once it's really submitted.");
  process.exit(0);
};
rl.on("line", (line) => {
  if (line.trim().toLowerCase() === "q") void quit();
  else
    saving = saving.then(async () => {
      const fields = await frame.evaluate(() => (window as unknown as { __jobflow?: { collect: () => CapturedField[] } }).__jobflow?.collect() ?? []).catch(() => [] as CapturedField[]);
      await save({ url: frame.url(), fields }, "manual");
    });
});
browser.on("disconnected", () => void quit());
