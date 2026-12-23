// A new application starts with the base résumé that fits the job's title,
// says why, and can be switched back with one click. Fictional data only.
import { expect, test, type Page } from "@playwright/test";
import { signedInClient, userA } from "./env";
import { addJob, signIn, watchErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

const ids: Record<string, string> = {};

async function createApplicationFromJob(page: Page, jobId: string) {
  await page.goto(`/jobs/${jobId}`);
  const form = page.getByRole("form", { name: "Create application" });
  await form.getByRole("button", { name: "Create application" }).click();
  await page.waitForURL(/\/applications\/[0-9a-f-]{36}\?created=1/);
  return new URL(page.url()).pathname.split("/").pop()!;
}

test.beforeAll(async () => {
  // Approved and newest, so they win over any base résumé other tests made.
  const { client, userId } = await signedInClient(userA());
  const now = new Date().toISOString();
  for (const [key, name, headline] of [
    ["backend", "Pick test · Backend Engineer", "Backend Engineer · Postgres and APIs"],
    ["product", "Pick test · Product Manager", "Product Manager · discovery to launch"],
  ] as const) {
    const { data, error } = await client
      .from("resumes")
      .insert({ user_id: userId, kind: "base", name, content: { headline, summary: null, entries: [], technologies: [] }, status: "approved", approved_at: now })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    ids[key] = data.id;
  }
});

test("a backend job starts with the backend résumé and says why", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  const jobId = await addJob(page, { title: "Senior Backend Developer", company: "Pickwick Labs", description: "Node.js and PostgreSQL services." });
  const applicationId = await createApplicationFromJob(page, jobId);

  await expect(page.getByLabel("Résumé for this application")).toHaveValue(ids.backend);
  await expect(page.getByText("Matched to this role. A backend role: the title says “Backend”.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Activity" })).toContainText("Started with the résumé “Pick test · Backend Engineer”");

  const { client } = await signedInClient(userA());
  const { data: app } = await client.from("applications").select("resume_id").eq("id", applicationId).single();
  expect(app?.resume_id).toBe(ids.backend);

  // Cleared by hand, the suggestion stays one click away.
  await page.getByLabel("Résumé for this application").selectOption("");
  await expect(page.getByText("Résumé saved").filter({ visible: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Suggested for this role: Pick test · Backend Engineer/)).toBeVisible();
  await page.getByRole("button", { name: "Use it" }).click();
  await expect(page.getByLabel("Résumé for this application")).toHaveValue(ids.backend);
  expect(errors).toEqual([]);
});

test("a product job starts with the product résumé", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  const jobId = await addJob(page, { title: "Associate Product Manager", company: "Pickwick Labs", description: "Own the onboarding roadmap." });
  await createApplicationFromJob(page, jobId);
  await expect(page.getByLabel("Résumé for this application")).toHaveValue(ids.product);
  await expect(page.getByText(/Matched to this role\. A product role/)).toBeVisible();
  expect(errors).toEqual([]);
});

test("a role no résumé is for starts with none", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  const jobId = await addJob(page, { title: "Category Manager", company: "Pickwick Labs", description: "Run the snacks category." });
  await createApplicationFromJob(page, jobId);
  await expect(page.getByLabel("Résumé for this application")).toHaveValue("");
  await expect(page.getByText(/Suggested for this role|Matched to this role/)).toHaveCount(0);
  expect(errors).toEqual([]);
});
