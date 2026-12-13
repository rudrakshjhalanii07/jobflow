// Phase 5F and the Companies page: a prep sheet beside facts from the
// posting, round notes on an interview date, an offer compared on Offers,
// Analytics from the status history, the company's page, and user B seeing
// none of it. Runs as test users A and B.
import { expect, test } from "@playwright/test";
import { signedInClient, userA, userB } from "./env";
import { addJob, signIn, watchErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

let appPath = "";
let companyPath = "";

test("prep sheet: the posting's stack and gaps, notes saved, round notes on the interview", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  const jobId = await addJob(page, { title: "Platform Engineer", company: "Orbit Works", description: "We use TypeScript, PostgreSQL and Kubernetes. Go is required." });
  await page.getByRole("button", { name: "Shortlist" }).click();
  await page.goto("/shortlisted");
  await page.getByRole("listitem").filter({ hasText: "Platform Engineer" }).getByRole("button", { name: "Start application" }).click();
  await expect(page.getByText("1 application started").filter({ visible: true })).toBeVisible();
  const { client } = await signedInClient(userA());
  const { data } = await client.from("applications").select("id").eq("job_id", jobId).single();
  appPath = `/applications/${data!.id}`;

  await page.goto(appPath);
  await expect(page.getByRole("heading", { name: "Interview prep" })).toBeVisible();
  const stack = page.getByRole("list", { name: "Technologies in the posting" });
  await expect(stack).toContainText("TypeScript");
  await expect(stack).toContainText("Kubernetes");
  await expect(page.getByText("Required, and in none of your library entries").filter({ visible: true })).toBeVisible();

  const prep = page.getByRole("form", { name: "Interview prep" });
  await prep.getByLabel("Questions to ask them").fill("How do you deploy?\nWho is on call?");
  await prep.getByRole("button", { name: "Save prep" }).click();
  await expect(page.getByText("Prep sheet saved").filter({ visible: true })).toBeVisible();

  // An interview date, then notes on that round.
  await page.getByLabel("Name", { exact: true }).filter({ visible: true }).fill("System design round");
  await page.getByLabel("When").filter({ visible: true }).fill("2030-01-15T10:00");
  await page.getByRole("button", { name: "Add interview" }).click();
  await expect(page.getByRole("list", { name: "Interviews and follow-ups" })).toContainText("System design round");
  await page.getByRole("button", { name: "Add notes" }).click();
  await page.getByRole("textbox", { name: "Notes for System design round" }).fill("Panel of two. Ask about the queue design.");
  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(page.getByText("Notes saved").filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Interviews and follow-ups" })).toContainText("Panel of two.");

  await page.goto("/interviews");
  const item = page.getByRole("listitem").filter({ hasText: "System design round" });
  await expect(item).toContainText("Platform Engineer at Orbit Works");
  await expect(item).toContainText("Prep started");
  expect(errors).toEqual([]);
});

test("an offer is recorded without moving the application, and compared on Offers", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto(appPath);
  await page.getByText("Record an offer").filter({ visible: true }).click();
  const form = page.getByRole("form", { name: "Offer" });
  await form.getByLabel("Currency").fill("usd");
  await form.getByLabel("Base pay").fill("6,000");
  await form.getByLabel("Per", { exact: true }).selectOption("month");
  await form.getByLabel("Yearly bonus (target)").fill("5000");
  await form.getByRole("button", { name: "Record offer" }).click();
  await expect(page.getByText("Offer saved").filter({ visible: true })).toBeVisible();
  await expect(page.getByLabel("Application status").filter({ visible: true })).toHaveValue(/.+/);
  await expect(page.getByLabel("Application status").filter({ visible: true }).locator("option:checked")).toHaveText("Interested");

  await page.goto("/offers");
  const row = page.getByRole("row").filter({ hasText: "Orbit Works" });
  await expect(row).toContainText("$72,000");
  await expect(row).toContainText("$77,000");
  await expect(row).toContainText("Deciding");
  expect(errors).toEqual([]);
});

test("analytics counts from the status history; the company page lists the application", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto(appPath);
  await page.getByLabel("Application status").filter({ visible: true }).selectOption({ label: "Applied" });
  await expect(page.getByText("Moved to Applied").filter({ visible: true })).toBeVisible();
  await page.getByLabel("Application status").filter({ visible: true }).selectOption({ label: "Interview" });
  await expect(page.getByText("Moved to Interview").filter({ visible: true })).toBeVisible();

  await page.goto("/analytics");
  await expect(page.getByText("Applications sent").filter({ visible: true })).toBeVisible();
  const funnel = page.getByRole("region", { name: "How far they got" }).or(page.locator("section", { has: page.getByRole("heading", { name: "How far they got" }) }));
  await expect(funnel.first()).toContainText("Interview");
  await expect(page.getByRole("link", { name: "1 open offer" })).toBeVisible();

  await page.goto("/companies");
  await page.getByRole("link", { name: /Orbit Works/ }).click();
  await page.waitForURL(/\/companies\/[0-9a-f-]{36}$/);
  companyPath = new URL(page.url()).pathname;
  await expect(page.getByRole("heading", { name: "Orbit Works", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Platform Engineer" }).first()).toBeVisible();
  const about = page.getByRole("form", { name: "Company details" });
  await about.getByLabel("Website").fill("https://www.orbit.example/about");
  await about.getByLabel("Notes").fill("Infra-heavy team.");
  await about.getByRole("button", { name: "Save company" }).click();
  await expect(page.getByText("Company saved").filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /orbit\.example/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("user B sees none of A's offers, prep or company", async ({ page }) => {
  await signIn(page, userB());
  await page.goto("/offers");
  await expect(page.getByText("No offers yet").filter({ visible: true })).toBeVisible();
  await page.goto(companyPath);
  await expect(page.getByRole("heading", { name: "Orbit Works" })).toHaveCount(0);
  const { client } = await signedInClient(userB());
  const [offers, prep] = await Promise.all([client.from("offers").select("id"), client.from("interview_prep").select("application_id")]);
  expect(offers.data).toEqual([]);
  expect(prep.data).toEqual([]);
});
