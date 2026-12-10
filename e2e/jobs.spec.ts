import { expect, test, type Page } from "@playwright/test";
import { signedInClient, userA } from "./env";
import { addJob, signIn, watchErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/** Titles of the jobs on the current page, in order, from whichever view is showing. */
async function titles(page: Page) {
  const table = page.getByRole("table"); // role queries skip hidden (kept-alive) routes
  if (await table.count()) return table.locator("tbody tr td:nth-child(2) a").filter({ visible: true }).allInnerTexts();
  return page.locator("main ul li a.font-heading").filter({ visible: true }).allInnerTexts();
}

test("seed jobs through the real entry form", async ({ page }) => {
  await signIn(page, userA());
  await addJob(page, {
    title: "React Platform Engineer",
    company: "Filter Alpha",
    description: "We use React, TypeScript and Node.js with PostgreSQL.",
    employment: "full_time",
    workplace: "remote",
    experienceMin: 2,
    experienceMax: 5,
    salaryMin: 1_800_000,
    salaryMax: 2_600_000,
    currency: "INR",
    period: "year",
    postedOn: daysAgo(2),
  });
  await addJob(page, {
    title: "Python Data Contractor",
    company: "Filter Beta",
    description: "Python, Flask and PostgreSQL data pipelines.",
    employment: "contract",
    workplace: "onsite",
    experienceMin: 6,
    experienceMax: 10,
    salaryMin: 90_000,
    salaryMax: 120_000,
    currency: "USD",
    period: "year",
    postedOn: daysAgo(20),
  });
  await addJob(page, {
    title: "Junior Frontend Developer",
    company: "Filter Gamma",
    description: "React and JavaScript. Next.js is a plus.",
    employment: "internship",
    workplace: "hybrid",
    experienceMin: 0,
    experienceMax: 1,
    postedOn: daysAgo(1),
  });
});

test("every job filter narrows the list as described", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  // Every seeded company is "Filter …", so q=Filter scopes each check to these three jobs.
  const expectOnly = async (query: string, expected: string[]) => {
    await page.goto(`/jobs?${query}`);
    await expect.poll(async () => (await titles(page)).sort()).toEqual([...expected].sort());
  };
  const all = ["React Platform Engineer", "Python Data Contractor", "Junior Frontend Developer"];
  await expectOnly("q=filter", all); // search is case-insensitive

  await expectOnly("q=Filter&employment=contract", ["Python Data Contractor"]);
  await expectOnly("q=Filter&exp=3", ["React Platform Engineer"]);
  await expectOnly("q=Filter&exp=0.5", ["Junior Frontend Developer"]);
  await expectOnly("q=Filter&salary=2000000&currency=INR", ["React Platform Engineer"]);
  await expectOnly("q=Filter&salary=100000&currency=USD", ["Python Data Contractor"]);
  await expectOnly("q=Filter&tech=react", ["React Platform Engineer", "Junior Frontend Developer"]);
  await expectOnly("q=Filter&tech=react&tech=nodejs", ["React Platform Engineer"]);
  await expectOnly("q=Filter&tech=python&tech=react", []);
  await expectOnly("q=Filter&posted=7", ["React Platform Engineer", "Junior Frontend Developer"]);
  await expectOnly("q=Filter&posted=1", []);
  await expectOnly("q=Filter&posted=3", ["React Platform Engineer", "Junior Frontend Developer"]);

  // Company filter uses the company directory.
  await page.goto("/jobs?q=Filter");
  await page.getByText("More filters").filter({ visible: true }).click();
  await page.getByLabel("Company").filter({ visible: true }).selectOption({ label: "Filter Beta" });
  await page.getByRole("button", { name: "Apply" }).click();
  await expect.poll(() => titles(page)).toEqual(["Python Data Contractor"]);
  await expect(page.getByText("1 on").filter({ visible: true })).toBeVisible();

  // Filters through the form, and they survive switching views.
  await page.goto("/jobs");
  await page.getByText("More filters").filter({ visible: true }).click();
  await page.getByLabel("Employment").filter({ visible: true }).selectOption("internship");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/employment=internship/);
  await expect.poll(() => titles(page)).toEqual(["Junior Frontend Developer"]);
  await page.getByRole("link", { name: "Table" }).click();
  await expect(page).toHaveURL(/employment=internship/);
  await expect(page).toHaveURL(/view=table/);
  await expect.poll(() => titles(page)).toEqual(["Junior Frontend Developer"]);
  expect(errors).toEqual([]);
});

test("table view shows the same rows as the list, sorted by its headers", async ({ page }) => {
  await signIn(page, userA());
  await page.goto("/jobs?q=Filter&sort=salary");
  await expect(page.getByText("3 jobs").filter({ visible: true })).toBeVisible(); // results stream in
  const list = await titles(page);
  expect(list).toHaveLength(3);
  await page.getByRole("link", { name: "Table" }).click();
  await expect(page.getByRole("table")).toBeVisible();
  expect(await titles(page)).toEqual(list);
  for (const column of ["Relevance", "Role", "Company", "Location", "Type", "Experience", "Salary", "Stack", "Posted"]) {
    await expect(page.getByRole("columnheader", { name: column })).toBeVisible();
  }
  await expect(page.getByRole("row", { name: /React Platform Engineer/ })).toContainText("2–5 yrs");

  await page.getByRole("columnheader", { name: "Company" }).getByRole("link").click();
  await expect(page).toHaveURL(/sort=company/);
  await expect.poll(() => titles(page)).toEqual(["React Platform Engineer", "Python Data Contractor", "Junior Frontend Developer"]);
  await expect(page.getByRole("columnheader", { name: "Company" })).toHaveAttribute("aria-sort", "ascending");
});

test("server-side pagination is consistent across views and sorts", async ({ page }) => {
  const { client, userId } = await signedInClient(userA());
  const rows = Array.from({ length: 23 }, (_, i) => ({
    user_id: userId,
    source: "manual" as const,
    title: `Paged role ${String(i + 1).padStart(2, "0")}`,
    company_name: "Pager Ltd",
    fingerprint: `e2e-paged-${i}`,
    triage_status: "new",
  }));
  const { error } = await client.from("jobs").insert(rows);
  expect(error).toBeNull();

  await signIn(page, userA());
  // Inserted directly (no provenance, not matched): only "Everything" shows them.
  await page.goto("/jobs?show=all&q=Pager&sort=title&per=10");
  await expect(page.getByText("23 jobs, showing 1–10").filter({ visible: true })).toBeVisible();
  await expect(page.getByText("Page 1 of 3").filter({ visible: true })).toBeVisible();
  expect(await titles(page)).toEqual(Array.from({ length: 10 }, (_, i) => `Paged role ${String(i + 1).padStart(2, "0")}`));

  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByText("showing 11–20").filter({ visible: true })).toBeVisible();
  const page2 = await titles(page);
  expect(page2[0]).toBe("Paged role 11");

  // Same page in the table view.
  await page.getByRole("link", { name: "Table" }).click();
  await expect(page).toHaveURL(/page=2/);
  expect(await titles(page)).toEqual(page2);

  await page.getByRole("link", { name: "Next" }).click();
  await expect(page.getByText("showing 21–23").filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Next" })).toBeDisabled();

  // Changing a filter resets to page 1.
  await page.goto("/jobs?show=all&q=Pager&sort=title&per=10&page=3");
  await page.getByLabel("Search").filter({ visible: true }).fill("Paged role 2");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page).not.toHaveURL(/page=/);
  await expect(page.getByText("4 jobs").filter({ visible: true })).toBeVisible(); // "Paged role 2" matches roles 20–23
  // Past the last page: an honest message, not an empty list.
  await page.goto("/jobs?show=all&q=Pager&per=10&page=9");
  await expect(page.getByText("There are only 3 pages").filter({ visible: true })).toBeVisible();
  await page.getByRole("link", { name: "Go to page 3" }).click();
  await expect(page.getByText("showing 21–23").filter({ visible: true })).toBeVisible();

  // Page size.
  await page.goto("/jobs?show=all&q=Pager");
  await page.getByLabel("Per page").filter({ visible: true }).selectOption("50");
  await expect(page).toHaveURL(/per=50/);
  await expect(page.getByText("23 jobs").filter({ visible: true })).toBeVisible();
  await expect(page.getByText("Page 1 of 1").filter({ visible: true })).toBeVisible();
});
