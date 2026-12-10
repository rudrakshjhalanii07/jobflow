import { expect, test } from "@playwright/test";
import { signedInClient, userA } from "./env";
import { addJob, signIn, watchErrors } from "./helpers";

// Phase 1: eligibility settings, the check, Discover's default view, and
// provenance (your own submissions are always shown). Fictional answers.
test.describe.configure({ mode: "serial" });

const STACK = "React, TypeScript and Node.js with PostgreSQL.";

test("eligibility decides what Discover shows, except for your own jobs", async ({ page }) => {
  const errors = watchErrors(page);

  // Two collected-looking jobs, inserted directly: relevant, not from the form.
  const { client, userId } = await signedInClient(userA());
  const rows = [
    { title: "Eligibility Remote US", location: "Remote - US", workplace_type: "remote" },
    { title: "Eligibility Remote LATAM", location: "Remote (LATAM)", workplace_type: "remote" },
  ].map((j, i) => ({
    ...j,
    user_id: userId,
    source: "greenhouse" as const,
    submitted_via: "collector",
    company_name: "Elig Co",
    description: STACK,
    relevance: "relevant",
    fingerprint: `e2e-elig-${i}`,
  }));
  const { error } = await client.from("jobs").insert(rows);
  expect(error).toBeNull();

  await signIn(page, userA());

  // Before setup: nothing is hidden for its location.
  await page.goto("/jobs?q=Eligibility");
  await expect(page.getByText("say where you can work").filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Eligibility Remote US" })).toBeVisible();

  // Your own submission, outside the allowed countries.
  const mineId = await addJob(page, { title: "Eligibility Mine Berlin", company: "Elig Own", description: STACK, location: "Berlin", workplace: "onsite" });

  // Settings: live in Brazil, may work in Brazil, would need sponsorship, would not move abroad.
  await page.goto("/settings#eligibility");
  await page.getByLabel("You live in").filter({ visible: true }).selectOption("BR");
  await page.getByLabel("You may work in").filter({ visible: true }).fill("Brazil, Atlantis");
  await page.getByRole("radio", { name: "Yes" }).check();
  await page.getByRole("radio", { name: "Within the countries where I may work" }).check();
  await page.getByRole("button", { name: "Save and check jobs" }).click();
  await expect(page.getByText("Not a country JobFlow knows: Atlantis").filter({ visible: true })).toBeVisible();
  await page.getByLabel("You may work in").filter({ visible: true }).fill("Brazil");
  await page.getByRole("button", { name: "Save and check jobs" }).click();
  await expect(page.getByText(/Saved \(Brazil\)\. Checked \d+ jobs?/).filter({ visible: true })).toBeVisible();

  // Default view: LATAM remote shown, US remote hidden, your Berlin job still shown.
  await page.goto("/jobs?q=Eligibility");
  await expect(page.getByRole("link", { name: "Eligibility Remote LATAM" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Eligibility Mine Berlin" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Eligibility Remote US" })).toHaveCount(0);

  // The hidden job is one filter away, and Everything shows it too.
  await page.goto("/jobs?q=Eligibility&elig=not_eligible");
  await expect(page.getByRole("link", { name: "Eligibility Remote US" })).toBeVisible();
  await page.getByRole("link", { name: "Everything" }).click();
  await expect(page).toHaveURL(/show=all/);
  await expect(page.getByRole("link", { name: "Eligibility Remote US" })).toBeVisible();

  // The job page explains the verdict and says why your own job stays visible.
  await page.goto(`/jobs/${mineId}`);
  await expect(page.getByRole("heading", { name: "Can you take it?" })).toBeVisible();
  await expect(page.getByText("Berlin: in Germany, outside the countries you'd move to").filter({ visible: true })).toBeVisible();
  await expect(page.getByText("You added this job yourself, so Discover always shows it.").filter({ visible: true })).toBeVisible();

  // An override wins over the check.
  await page.getByLabel("Your verdict").filter({ visible: true }).selectOption("eligible");
  await expect(page.getByText("Marked open to you").filter({ visible: true })).toBeVisible();

  // Rerunning the check changes nothing and keeps the override.
  await page.goto("/settings#eligibility");
  await page.getByRole("button", { name: "Save and check jobs" }).click();
  await expect(page.getByText(/Saved \(Brazil\)/).filter({ visible: true })).toBeVisible();
  const { data: mine } = await client.from("jobs").select("eligibility, eligibility_override, effective_eligibility").eq("id", mineId).single();
  expect(mine).toEqual({ eligibility: "not_eligible", eligibility_override: "eligible", effective_eligibility: "eligible" });
  const { count } = await client.from("job_eligibility").select("job_id", { count: "exact", head: true }).eq("job_id", mineId);
  expect(count).toBe(1);

  // Provenance is the database's to set: a client cannot mark its account as test or not.
  const flip = await client.from("profiles").update({ is_test_account: false }).eq("id", userId);
  expect(flip.error?.message).toMatch(/managed by the database/);

  expect(errors).toEqual([]);
});
