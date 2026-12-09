import { expect, test } from "@playwright/test";
import { userA } from "./env";
import { addJob, signIn, watchErrors } from "./helpers";

// Milestone 1 behaviour must keep working on the M2 schema: onboarding,
// manual entry, matching, duplicate detection, triage, overrides, notes.
test.describe.configure({ mode: "serial" });

const DESCRIPTION = `We are hiring a full-stack engineer.
Requirements: React, Next.js, TypeScript and Node.js. PostgreSQL experience.
Nice to have: Docker.`;

test("existing flows still work after the M2 migration", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  // Manual entry goes through ingestion + matching.
  const jobId = await addJob(page, {
    title: "Senior Full Stack Engineer",
    company: "Regression Labs Pvt Ltd",
    description: DESCRIPTION,
    location: "Bengaluru",
    workplace: "hybrid",
  });
  await expect(page.getByText("Highly relevant").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Stack match" })).toBeVisible();

  // Duplicate detection (fingerprint: same company minus suffix, Sr = Senior, Bangalore = Bengaluru).
  await page.goto("/jobs/new");
  await page.getByLabel("Job title").filter({ visible: true }).fill("Sr. Full-stack Engineer");
  await page.getByLabel("Company", { exact: true }).filter({ visible: true }).fill("Regression Labs");
  await page.getByLabel("Location").filter({ visible: true }).fill("Bangalore");
  await page.getByRole("button", { name: "Save job" }).click();
  await expect(page.getByText("You already have this job.").filter({ visible: true })).toBeVisible();

  // Triage, override and notes on the detail page.
  await page.goto(`/jobs/${jobId}`);
  await page.getByRole("button", { name: "Shortlist" }).click();
  await expect(page.getByRole("button", { name: "Shortlisted" })).toBeVisible();
  await page.getByLabel("Your call").filter({ visible: true }).selectOption("review");
  await expect(page.getByText("Marked Review").filter({ visible: true })).toBeVisible();
  await page.getByLabel("Notes").filter({ visible: true }).fill("Referred by a friend");
  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(page.getByText("Notes saved").filter({ visible: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Notes").filter({ visible: true })).toHaveValue("Referred by a friend");
  await expect(page.getByLabel("Your call").filter({ visible: true })).toHaveValue("review");

  // Shortlisting never creates an application.
  await page.goto("/shortlisted");
  await expect(page.getByRole("link", { name: "Senior Full Stack Engineer" })).toBeVisible();

  expect(errors, errors.join("\n")).toEqual([]);
});
