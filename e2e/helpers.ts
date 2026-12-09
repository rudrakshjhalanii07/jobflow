import { expect, type Page } from "@playwright/test";
import type { TestUser } from "./env";

// Next 16 (Cache Components) keeps recently visited routes mounted but hidden,
// so the same label or text can exist twice in the DOM. Role queries skip
// hidden elements; getByLabel/getByText do not, so every one of those in these
// tests is narrowed with .filter({ visible: true }).

export async function signIn(page: Page, user: TestUser) {
  await page.goto("/login");
  await page.getByLabel("Email").filter({ visible: true }).fill(user.email);
  await page.getByLabel("Password").filter({ visible: true }).fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  // The onboarding redirect streams in after "/" starts rendering, so ask the
  // onboarding page directly: it shows the form, or sends onboarded users home.
  await page.goto("/onboarding");
  const form = page.getByRole("heading", { name: "Tell JobFlow what you’re after" });
  await expect(form.or(page.getByRole("link", { name: "Overview" }).first())).toBeVisible();
  if (await form.isVisible()) await completeOnboarding(page);
}

/** First sign-in for a fresh test user: keep the defaults (full-stack stack). */
export async function completeOnboarding(page: Page) {
  await page.getByLabel("Name", { exact: true }).filter({ visible: true }).fill("E2E Tester");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Finish setup" }).click();
  await page.waitForURL((url) => url.pathname === "/");
}

export type JobInput = {
  title: string;
  company: string;
  description?: string;
  location?: string;
  workplace?: "remote" | "hybrid" | "onsite";
  employment?: "full_time" | "part_time" | "contract" | "freelance" | "internship" | "temporary";
  experienceMin?: number;
  experienceMax?: number;
  salaryMin?: number;
  salaryMax?: number;
  currency?: string;
  period?: "year" | "month" | "hour" | "project";
  postedOn?: string; // YYYY-MM-DD
};

/** Adds a job through the real manual-entry form and returns its id. */
export async function addJob(page: Page, job: JobInput): Promise<string> {
  await page.goto("/jobs/new");
  await page.getByLabel("Job title").filter({ visible: true }).fill(job.title);
  await page.getByLabel("Company", { exact: true }).filter({ visible: true }).fill(job.company);
  if (job.description) await page.getByLabel("Description").filter({ visible: true }).fill(job.description);
  if (job.location) await page.getByLabel("Location").filter({ visible: true }).fill(job.location);
  if (job.workplace) await page.getByLabel("Workplace").filter({ visible: true }).selectOption(job.workplace);
  if (job.employment) await page.getByLabel("Employment").filter({ visible: true }).selectOption(job.employment);
  if (job.experienceMin != null) await page.getByLabel("Experience from (yrs)").filter({ visible: true }).fill(String(job.experienceMin));
  if (job.experienceMax != null) await page.getByLabel("Experience to (yrs)").filter({ visible: true }).fill(String(job.experienceMax));
  if (job.salaryMin != null) await page.getByLabel("From", { exact: true }).filter({ visible: true }).fill(String(job.salaryMin));
  if (job.salaryMax != null) await page.getByLabel("To", { exact: true }).filter({ visible: true }).fill(String(job.salaryMax));
  if (job.currency) await page.getByLabel("Currency").filter({ visible: true }).fill(job.currency);
  if (job.period) await page.getByLabel("Per", { exact: true }).filter({ visible: true }).selectOption(job.period);
  if (job.postedOn) await page.getByLabel("Date posted").filter({ visible: true }).fill(job.postedOn);
  await page.getByRole("button", { name: "Save job" }).click();
  await page.waitForURL(/\/jobs\/[0-9a-f-]{36}\?added=1/);
  await expect(page.getByRole("status").filter({ hasText: "Saved and matched" })).toBeVisible();
  return new URL(page.url()).pathname.split("/").pop()!;
}

/** Collects console errors and failed requests so a test can assert none happened. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}
