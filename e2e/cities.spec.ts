// Discover's City filter: a metro takes in its satellite towns and its
// other names, matches whole words only, and lists only cities your jobs
// name. Fictional data only.
import { expect, test, type Page } from "@playwright/test";
import { userA } from "./env";
import { addJob, signIn, watchErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

async function titles(page: Page) {
  return page.locator("main ul li a.font-heading").filter({ visible: true }).allInnerTexts();
}

test("filters jobs by city, aliases included", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  for (const [title, location] of [
    ["Metroprobe Harbour Engineer", "Navi Mumbai, Maharashtra"],
    ["Metroprobe Island Engineer", "Mumbai Metropolitan Region"],
    ["Metroprobe Garden Engineer", "Bangalore, India, ONSITE"],
    ["Metroprobe Lake Engineer", "Chicago, IL"],
  ] as const) {
    await addJob(page, { title, company: "Metroprobe Works", location, description: "TypeScript and React." });
  }

  // Through the form: Mumbai keeps Navi Mumbai and the metro region, nothing else.
  await page.goto("/jobs?q=Metroprobe");
  const city = page.getByLabel("City").filter({ visible: true });
  await expect(city.locator("optgroup[label='India'] option")).toContainText(["Mumbai", "Bengaluru"]);
  await expect(city.locator("optgroup[label='Elsewhere'] option")).toContainText(["Chicago"]);
  await expect(city.locator("option", { hasText: "Goa" })).toHaveCount(0); // only cities your jobs name
  await city.selectOption({ label: "Mumbai" });
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/city=mumbai/);
  await expect.poll(async () => (await titles(page)).sort()).toEqual(["Metroprobe Harbour Engineer", "Metroprobe Island Engineer"]);

  // The other name of a city, and the table view keeps the filter.
  await page.goto("/jobs?q=Metroprobe&city=bengaluru&view=table");
  await expect
    .poll(() => page.getByRole("table").locator("tbody tr td:nth-child(2) a").filter({ visible: true }).allInnerTexts())
    .toEqual(["Metroprobe Garden Engineer"]);

  // Whole words: Goa never matches Chicago; an unknown city is ignored.
  await page.goto("/jobs?q=Metroprobe&city=goa");
  await expect.poll(() => titles(page)).toEqual([]);
  await page.goto("/jobs?q=Metroprobe&city=atlantis");
  await expect.poll(async () => (await titles(page)).length).toBe(4);
  expect(errors).toEqual([]);
});
