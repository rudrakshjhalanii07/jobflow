import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { extractFields, installCapture } from "../lib/prefill/dom";
import { applyPlan } from "../lib/prefill/fill";
import { planFill, type CapturedField, type PrefillPackage } from "../lib/prefill/plan";

// Phase 5C in a real browser, against local copies of ATS-style forms (served
// through page.route: nothing leaves this machine, no ATS is contacted). The
// prefill must fill what it knows, leave personal and consent questions
// alone, never submit, and capture the form when the test (standing in for
// you) presses Submit.

const pdfDir = mkdtempSync(path.join(tmpdir(), "jobflow-prefill-test-"));
const pdf = path.join(pdfDir, "Asha-Verma-Resume.pdf");
writeFileSync(pdf, "%PDF-1.4\n% fictional test file\n");

const pkg: PrefillPackage = {
  firstName: "Asha",
  lastName: "Verma",
  fullName: "Asha Verma",
  email: "asha@example.test",
  phone: "+91 90000 00000",
  location: "Bengaluru, India",
  linkedin: "https://www.linkedin.com/in/asha-example",
  github: "https://github.com/asha-example",
  portfolio: null,
  resume: { id: "r1", path: pdf, fileName: "Asha-Verma-Resume.pdf" },
  coverLetter: { id: "c1", text: "Dear Lumen Labs team,\nI'm applying for the Backend Engineer role." },
  answers: [
    { id: "a1", question: "Are you authorized to work in India?", body: "Yes" },
    { id: "a2", question: "What is your notice period?", body: "30 days" },
  ],
};

const submitCounter = `<script>window.__submits = 0; document.addEventListener("submit", (e) => { e.preventDefault(); window.__submits++; });</script>`;

const GREENHOUSE = `<!doctype html><html><body><main><h1>Backend Engineer</h1>
<form id="application-form">
  <div class="field"><label for="first_name">First Name<span>*</span></label><input id="first_name" name="first_name" required></div>
  <div class="field"><label for="last_name">Last Name<span>*</span></label><input id="last_name" name="last_name" required></div>
  <div class="field"><label for="email">Email<span>*</span></label><input id="email" name="email" type="email" required></div>
  <div class="field"><label for="phone">Phone</label><input id="phone" name="phone" type="tel"></div>
  <div class="field"><label for="resume">Resume/CV<span>*</span></label><input id="resume" name="resume" type="file" style="position:absolute;width:1px;height:1px;opacity:0" required></div>
  <div class="field"><label for="cover_letter_text">Cover Letter</label><textarea id="cover_letter_text" name="cover_letter_text"></textarea></div>
  <div class="field"><label for="q_linkedin">LinkedIn Profile</label><input id="q_linkedin" name="question_1"></div>
  <fieldset><legend>Are you legally authorized to work in India?*</legend>
    <label><input type="radio" name="question_2" value="1">Yes</label><label><input type="radio" name="question_2" value="0">No</label></fieldset>
  <div class="field"><label for="notice">Notice period<span>*</span></label><input id="notice" name="question_3" required></div>
  <div class="field"><label for="why">Why do you want to work at Lumen Labs?<span>*</span></label><textarea id="why" name="question_4" required></textarea></div>
  <div class="field"><label for="gender">Gender</label><select id="gender" name="gender"><option value="">Please select</option><option value="f">Female</option><option value="m">Male</option></select></div>
  <div class="field"><label><input type="checkbox" name="consent" required> I agree to the privacy policy*</label></div>
  <button type="submit">Submit application</button>
</form></main>${submitCounter}</body></html>`;

const LEVER = `<!doctype html><html><body><form>
  <div class="application-question"><div class="application-label">Full name<span class="required">✱</span></div><div class="application-field"><input name="name" type="text" required></div></div>
  <div class="application-question"><div class="application-label">Email<span class="required">✱</span></div><div class="application-field"><input name="email" type="email" required></div></div>
  <div class="application-question"><div class="application-label">Resume/CV<span class="required">✱</span></div><div class="application-field"><input name="resume" type="file" required></div></div>
  <div class="application-question"><div class="application-label">GitHub URL</div><div class="application-field"><input name="urls[GitHub]" type="text"></div></div>
  <div class="application-question"><div class="application-label">Additional information</div><div class="application-field"><textarea name="comments"></textarea></div></div>
  <button type="submit" class="template-btn-submit">Submit application</button>
</form>${submitCounter}</body></html>`;

async function open(page: Page, url: string, html: string) {
  await page.context().addInitScript(installCapture);
  const captures: { url: string; fields: CapturedField[] }[] = [];
  await page.context().exposeBinding("__jobflowCapture", (_source, payload: { url: string; fields: CapturedField[] }) => {
    captures.push(payload);
  });
  await page.route(url, (route) => route.fulfill({ status: 200, contentType: "text/html", body: html }));
  await page.goto(url);
  return captures;
}

test.describe("prefill", () => {
  test("fills a Greenhouse-style form, leaves personal and consent questions, and never submits", async ({ page }) => {
    const captures = await open(page, "https://job-boards.greenhouse.io/lumen/jobs/1", GREENHOUSE);
    const frame = page.mainFrame();
    const fields = await frame.evaluate(extractFields);
    expect(fields.map((f) => f.label)).toContain("Are you legally authorized to work in India?");

    const plan = planFill(fields, pkg);
    expect(await applyPlan(frame, plan)).toEqual([]);

    await expect(page.locator("#first_name")).toHaveValue("Asha");
    await expect(page.locator("#last_name")).toHaveValue("Verma");
    await expect(page.locator("#email")).toHaveValue("asha@example.test");
    await expect(page.locator("#phone")).toHaveValue("+91 90000 00000");
    await expect(page.locator("#cover_letter_text")).toHaveValue(pkg.coverLetter!.text);
    await expect(page.locator("#q_linkedin")).toHaveValue(pkg.linkedin!);
    await expect(page.locator('input[name="question_2"][value="1"]')).toBeChecked();
    await expect(page.locator("#notice")).toHaveValue("30 days");
    expect(await page.locator("#resume").evaluate((el: HTMLInputElement) => el.files?.[0]?.name)).toBe("Asha-Verma-Resume.pdf");

    // Left for you: never filled, never ticked.
    await expect(page.locator("#why")).toHaveValue("");
    await expect(page.locator("#gender")).toHaveValue("");
    await expect(page.locator('input[name="consent"]')).not.toBeChecked();
    expect(plan.left.map((l) => l.label)).toEqual(expect.arrayContaining(["Why do you want to work at Lumen Labs?", "Gender", "I agree to the privacy policy"]));

    // Nothing was submitted and nothing captured.
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as unknown as { __submits: number }).__submits)).toBe(0);
    expect(captures).toHaveLength(0);

    // You answer the rest and press Submit yourself: the snapshot captures the form as sent.
    await page.locator("#why").fill("Because of the team.");
    await page.locator('input[name="consent"]').check();
    await page.getByRole("button", { name: "Submit application" }).click();
    await expect.poll(() => captures.length).toBe(1);
    const sent = Object.fromEntries(captures[0].fields.map((f) => [f.label, f.value]));
    expect(sent["First Name"]).toBe("Asha");
    expect(sent["Resume/CV"]).toBe("Asha-Verma-Resume.pdf");
    expect(sent["Are you legally authorized to work in India?"]).toBe("Yes");
    expect(sent["Why do you want to work at Lumen Labs?"]).toBe("Because of the team.");
    expect(sent["I agree to the privacy policy"]).toBe("checked");
    expect(await page.evaluate(() => (window as unknown as { __submits: number }).__submits)).toBe(1);
  });

  test("fills a Lever-style form with its single name field and label blocks", async ({ page }) => {
    await open(page, "https://jobs.lever.co/lumen/0b6f7c1e-1111-4111-8111-111111111111/apply", LEVER);
    const frame = page.mainFrame();
    const plan = planFill(await frame.evaluate(extractFields), pkg);
    expect(await applyPlan(frame, plan)).toEqual([]);
    await expect(page.locator('input[name="name"]')).toHaveValue("Asha Verma");
    await expect(page.locator('input[name="email"]')).toHaveValue("asha@example.test");
    await expect(page.locator('input[name="urls[GitHub]"]')).toHaveValue(pkg.github!);
    await expect(page.locator('textarea[name="comments"]')).toHaveValue(pkg.coverLetter!.text);
    expect(await page.locator('input[name="resume"]').evaluate((el: HTMLInputElement) => el.files?.length)).toBe(1);
    expect(await page.evaluate(() => (window as unknown as { __submits: number }).__submits)).toBe(0);
  });
});
