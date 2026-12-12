// Phase 5A-2: possible duplicates warn (at create and at move-to-Applied) and
// never merge; agency postings are read from their text and suggested, not
// saved. Runs as test user A only.
import { expect, test } from "@playwright/test";
import { signedInClient, userA } from "./env";
import { addJob, signIn, watchErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

const TEXT = "Platform team. You will build TypeScript, Node.js and PostgreSQL services and run them on AWS.";
let firstJob = "";
let secondJob = "";

test("an application already sent makes a similar job warn before a second one is created", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());

  // The first posting: tracked and applied to.
  firstJob = await addJob(page, { title: "Platform Developer", company: "Dupe Co", location: "Bengaluru", description: TEXT });
  await expect(page.getByRole("region", { name: "Who’s hiring" })).toContainText("doesn’t mention a recruiter or agency");
  const form = page.getByRole("form", { name: "Create application" });
  await form.getByLabel("Start in").filter({ visible: true }).selectOption({ label: "Applied" });
  await form.getByRole("button", { name: "Create application" }).click();
  await page.waitForURL(/\/applications\/[0-9a-f-]{36}\?created=1/);

  // The same opening found again, worded differently: a separate job.
  secondJob = await addJob(page, { title: "Platform Engineer", company: "Dupe Co Pvt Ltd", location: "Bangalore", description: TEXT });
  const dupes = page.getByRole("region", { name: "Possible duplicates" });
  await expect(dupes).toContainText("Likely same");
  await expect(dupes).toContainText("Platform Developer");
  await expect(dupes).toContainText("Your application: Applied");

  const create = page.getByRole("form", { name: "Create application" });
  await expect(create).toContainText("You may already have an application for this opening");
  await expect(create.getByRole("button", { name: "Create application" })).toBeDisabled();
  await create.getByLabel(/Create anyway/).check();
  await create.getByRole("button", { name: "Create application" }).click();
  await page.waitForURL(/\/applications\/[0-9a-f-]{36}\?created=1/);
  await expect(page.getByRole("list", { name: "Activity" })).toContainText("Created despite 1 possible duplicate");

  // Nothing merged: two jobs, two applications, each its own.
  const { client } = await signedInClient(userA());
  const { data } = await client.from("applications").select("job_id").in("job_id", [firstJob, secondJob]);
  expect(data?.map((a) => a.job_id).sort()).toEqual([firstJob, secondJob].sort());
  const { data: log } = await client.from("activity_log").select("details").eq("job_id", secondJob).eq("action", "application.duplicate_warning_overridden");
  expect(JSON.stringify(log)).toContain(firstJob);
  expect(errors).toEqual([]);
});

test("moving the second one to Applied warns, and moves only when confirmed", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto(`/jobs/${secondJob}`);
  await page.getByRole("link", { name: "Open application" }).click();
  await page.waitForURL(/\/applications\//);

  await page.getByLabel("Application status").filter({ visible: true }).selectOption({ label: "Applied" });
  await expect(page.getByText("This may be an opening you already applied to").filter({ visible: true })).toBeVisible();
  const { client } = await signedInClient(userA());
  const status = async () => {
    const { data } = await client.from("applications").select("applied_at, status:application_statuses(system_key)").eq("job_id", secondJob).single();
    return data;
  };
  expect(JSON.stringify((await status())?.status)).not.toContain('"applied"');

  await page.getByRole("button", { name: "Move anyway" }).click();
  await expect(page.getByText("Moved to Applied").filter({ visible: true })).toBeVisible();
  expect(JSON.stringify((await status())?.status)).toContain('"applied"');
  await page.reload();
  await expect(page.getByRole("list", { name: "Activity" })).toContainText("Moved to Applied despite 1 possible duplicate");
  expect(errors).toEqual([]);
});

test("an agency posting is read from its text and suggested, not saved", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  const jobId = await addJob(page, {
    title: "Rust Systems Engineer",
    company: "Hire Partners",
    location: "Pune",
    description: "We are hiring on behalf of our client, a fast-growing fintech. Rust and Kubernetes in production. Client name will be disclosed at the interview stage.",
  });
  const hiring = page.getByRole("region", { name: "Who’s hiring" });
  await expect(hiring).toContainText("Hire Partners looks like a recruiter hiring for a client");
  await expect(hiring).toContainText("keeps the client confidential");
  await expect(hiring).toContainText("on behalf of our client");

  await page.getByRole("form", { name: "Create application" }).getByRole("button", { name: "Create application" }).click();
  await page.waitForURL(/\/applications\/[0-9a-f-]{36}\?created=1/);
  const people = page.getByRole("form", { name: "Who's involved" });
  await expect(people).toContainText("Filled in from the posting: Agency posting, client not disclosed");
  await expect(people.getByLabel("How you applied")).toHaveValue("agency");
  await expect(people.getByLabel("Recruiting agency")).toHaveValue("Hire Partners");
  await expect(people.getByLabel("Not disclosed")).toBeChecked();

  // Suggested only: the application still records nothing.
  const { client } = await signedInClient(userA());
  const row = async () => (await client.from("applications").select("channel, agency_company_id, company_id, employer_disclosed").eq("job_id", jobId).single()).data;
  expect(await row()).toMatchObject({ channel: null, agency_company_id: null });

  await people.getByRole("button", { name: "Save who's involved" }).click();
  await expect(page.getByText("Saved who's involved").filter({ visible: true })).toBeVisible();
  const saved = await row();
  expect(saved).toMatchObject({ channel: "agency", company_id: null, employer_disclosed: false });
  expect(saved?.agency_company_id).toBeTruthy();
  expect(errors).toEqual([]);
});
