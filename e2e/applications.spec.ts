import { expect, test, type Page } from "@playwright/test";
import { signedInClient, userA } from "./env";
import { addJob, signIn, watchErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

const DESCRIPTION = "Full-stack role. React, Next.js, TypeScript, Node.js and PostgreSQL.";

async function statusHistory(page: Page) {
  return page.getByRole("list", { name: "Status history" }).innerText();
}

test("discovering and shortlisting a job never creates an application", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  const jobId = await addJob(page, { title: "Pipeline Engineer", company: "Lifecycle Co", description: DESCRIPTION });
  await page.getByRole("button", { name: "Shortlist" }).click();
  await expect(page.getByRole("button", { name: "Shortlisted" })).toBeVisible();

  await page.goto("/applications");
  await expect(page.getByText("No applications yet").filter({ visible: true })).toBeVisible();

  const { client } = await signedInClient(userA());
  const { count } = await client.from("applications").select("id", { count: "exact", head: true }).eq("job_id", jobId);
  expect(count).toBe(0);
  expect(errors).toEqual([]);
});

test("full lifecycle: create, move, details, dates, history", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto("/shortlisted");
  await page.getByRole("link", { name: "Pipeline Engineer" }).click();

  // Intentional creation from the job page.
  const form = page.getByRole("form", { name: "Create application" });
  await expect(form).toBeVisible();
  await form.getByLabel("Start in").filter({ visible: true }).selectOption({ label: "Preparing" });
  await form.getByRole("button", { name: "Create application" }).click();
  await page.waitForURL(/\/applications\/[0-9a-f-]{36}\?created=1/);
  const appUrl = new URL(page.url()).pathname;
  await expect(page.getByText("Application created.").filter({ visible: true })).toBeVisible();
  expect(await statusHistory(page)).toContain("Created in Preparing");
  await expect(page.getByLabel("Date applied").filter({ visible: true })).toHaveValue("");

  // Moving to Applied logs the change and fills in today's date.
  await page.getByLabel("Application status").filter({ visible: true }).selectOption({ label: "Applied" });
  await expect(page.getByText("Moved to Applied").filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Status history" })).toContainText("Preparing → Applied");
  const today = new Date().toLocaleDateString("en-CA"); // local day, like the profile's time zone
  await expect(page.getByLabel("Date applied").filter({ visible: true })).toHaveValue(today);

  // Details persist.
  await page.getByLabel("Résumé version").filter({ visible: true }).fill("v4 backend");
  await page.getByLabel("Salary expectation").filter({ visible: true }).fill("24 LPA");
  await page.getByLabel("Cover letter").filter({ visible: true }).fill("Dear team, I build full-stack products.");
  await page.getByLabel("Notes").filter({ visible: true }).fill("Recruiter: Priya");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("Application saved").filter({ visible: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Résumé version").filter({ visible: true })).toHaveValue("v4 backend");
  await expect(page.getByLabel("Salary expectation").filter({ visible: true })).toHaveValue("24 LPA");
  await expect(page.getByLabel("Cover letter").filter({ visible: true })).toHaveValue("Dear team, I build full-stack products.");
  await expect(page.getByLabel("Notes").filter({ visible: true })).toHaveValue("Recruiter: Priya");
  await expect(page.getByRole("list", { name: "Activity" })).toContainText("Updated résumé version, salary expectation, cover letter, notes");

  // Interview and follow-up dates.
  await page.getByRole("radio", { name: "Interview" }).click();
  await page.getByLabel("Name", { exact: true }).filter({ visible: true }).fill("Technical round");
  await page.getByLabel("When").filter({ visible: true }).fill("2030-01-20T10:30");
  await page.getByRole("button", { name: "Add interview" }).click();
  await expect(page.getByText("Interview added").filter({ visible: true })).toBeVisible();
  await page.getByRole("radio", { name: "Follow-up" }).click();
  await page.getByLabel("Name", { exact: true }).filter({ visible: true }).fill("Email the recruiter");
  await page.getByLabel("When").filter({ visible: true }).fill("2030-01-10T09:00");
  await page.getByRole("button", { name: "Add follow-up" }).click();
  await expect(page.getByText("Follow-up added").filter({ visible: true })).toBeVisible();
  const dates = page.getByRole("list", { name: "Interviews and follow-ups" });
  await expect(dates).toContainText("Technical round");
  await expect(dates).toContainText("Email the recruiter");
  await page.getByRole("button", { name: "Mark done: Email the recruiter" }).click();
  await expect(page.getByText("Marked done").filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Activity" })).toContainText("Follow-up “Email the recruiter” done");

  // The job page now links to the application instead of offering a second one.
  await page.getByRole("link", { name: "View job" }).click();
  await expect(page.getByRole("link", { name: "Open application" })).toHaveAttribute("href", appUrl);
  await expect(page.getByRole("form", { name: "Create application" })).toHaveCount(0);

  // Every status change is in the activity log (written by the database).
  const { client } = await signedInClient(userA());
  const { data: log } = await client.from("activity_log").select("action, details").eq("application_id", appUrl.split("/").pop()!).order("created_at");
  expect(log?.map((l) => l.action)).toEqual(expect.arrayContaining(["application.created", "application.status_changed", "application.updated", "application.date_added"]));
  expect(errors).toEqual([]);
});

test("board drag and drop and the table stay in sync", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto("/applications");

  const applied = page.locator("[data-status-column='Applied']");
  // The next column: with 11 stages, columns further apart don't fit on one screen.
  const assessment = page.locator("[data-status-column='Assessment']");
  const card = applied.getByRole("listitem").filter({ hasText: "Pipeline Engineer" });
  await expect(card).toBeVisible();
  await expect(card).toContainText("Interview Jan 20, 2030");

  await assessment.scrollIntoViewIfNeeded(); // scroll first: a scroll mid-drag loses the drop
  await card.dragTo(assessment);
  await expect(page.getByText("Moved to Assessment").filter({ visible: true })).toBeVisible();
  await page.reload();
  await expect(page.locator("[data-status-column='Assessment']").getByText("Pipeline Engineer").filter({ visible: true })).toBeVisible();

  // Keyboard/touch alternative on the card.
  await page.getByLabel("Move Pipeline Engineer at Lifecycle Co").filter({ visible: true }).selectOption({ label: "Offer" });
  await expect(page.getByText("Moved to Offer").filter({ visible: true })).toBeVisible();
  await page.reload();
  await expect(page.locator("[data-status-column='Offer']").getByText("Pipeline Engineer").filter({ visible: true })).toBeVisible();

  // Same row in the table, same filters carried over.
  await page.getByRole("link", { name: "Table" }).click();
  await expect(page).toHaveURL(/view=table/);
  await expect(page.getByLabel("Status of Pipeline Engineer").filter({ visible: true }).locator("option:checked")).toHaveText("Offer");
  await page.getByLabel("Status of Pipeline Engineer").filter({ visible: true }).selectOption({ label: "Interview" });
  await expect(page.getByText("Moved to Interview").filter({ visible: true })).toBeVisible();

  // Filters apply to both views identically.
  await page.goto("/applications?q=nothing-matches-this");
  await expect(page.getByText("No applications match").filter({ visible: true })).toBeVisible();
  await page.goto("/applications?q=lifecycle&stage=open&view=table");
  await expect(page.getByRole("link", { name: "Pipeline Engineer" })).toBeVisible();
  await page.getByRole("link", { name: "Board" }).click();
  await expect(page).toHaveURL(/q=lifecycle/);
  await expect(page).toHaveURL(/stage=open/);
  await expect(page.locator("[data-status-column='Interview']").getByText("Pipeline Engineer").filter({ visible: true })).toBeVisible();
  await expect(page.locator("[data-status-column='Rejected']")).toHaveCount(0); // closed columns hidden for "In progress"
  await page.goto("/applications?stage=closed");
  await expect(page.getByText("No applications match").filter({ visible: true })).toBeVisible();

  // History records each move.
  await page.goto("/applications?view=table");
  await page.getByRole("link", { name: "Pipeline Engineer" }).click();
  const history = page.getByRole("list", { name: "Status history" });
  await expect(history).toContainText("Applied → Assessment");
  await expect(history).toContainText("Assessment → Offer");
  await expect(history).toContainText("Offer → Interview");
  expect(errors).toEqual([]);
});

test("custom statuses persist across sessions and drive the board", async ({ page, context }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto("/settings#pipeline");
  const editor = page.getByRole("list", { name: "Pipeline statuses" });

  await page.getByLabel("New status").filter({ visible: true }).fill("Take-home task");
  await page.getByRole("button", { name: "Add status" }).click();
  await expect(page.getByText("Added “Take-home task”").filter({ visible: true })).toBeVisible();
  await expect(editor.getByRole("textbox").nth(8)).toHaveValue("Take-home task"); // after Offer, before closed ones

  // Duplicate names are refused, case-insensitively.
  await page.getByLabel("New status").filter({ visible: true }).fill("take-home TASK");
  await page.getByRole("button", { name: "Add status" }).click();
  await expect(page.getByText("You already have a status called").filter({ visible: true })).toBeVisible();

  // Rename a default and reorder.
  const offer = editor.getByRole("textbox", { name: "Name of status 8" });
  await offer.fill("Offer received");
  await offer.press("Enter");
  await expect(page.getByText("Renamed to “Offer received”").filter({ visible: true })).toBeVisible();
  await page.getByRole("button", { name: "Move Take-home task up" }).click();
  await expect(page.getByText("Order saved").filter({ visible: true })).toBeVisible();

  // New session: sign out with the real button, clear cookies, sign back in.
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await page.waitForURL(/\/login/);
  await context.clearCookies();
  await signIn(page, userA());
  await page.goto("/settings#pipeline");
  await expect(editor.getByRole("textbox", { name: "Name of status 8" })).toHaveValue("Take-home task");
  await expect(editor.getByRole("textbox", { name: "Name of status 9" })).toHaveValue("Offer received");

  // The board shows it as a column; moving an application into it blocks deletion.
  await page.goto("/applications");
  await expect(page.locator("[data-status-column='Take-home task']")).toBeVisible();
  await page.getByLabel("Move Pipeline Engineer at Lifecycle Co").filter({ visible: true }).selectOption({ label: "Take-home task" });
  await expect(page.getByText("Moved to Take-home task").filter({ visible: true })).toBeVisible();
  await page.goto("/settings#pipeline");
  await expect(page.getByRole("button", { name: "Delete Take-home task" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Delete Preparing" })).toBeDisabled();

  await page.goto("/applications?view=table");
  await page.getByLabel("Status of Pipeline Engineer").filter({ visible: true }).selectOption({ label: "Interview" });
  await expect(page.getByText("Moved to Interview").filter({ visible: true })).toBeVisible();
  await page.goto("/settings#pipeline");
  await page.getByRole("button", { name: "Delete Take-home task" }).click();
  await expect(page.getByText("Deleted “Take-home task”").filter({ visible: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Delete Take-home task" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("deleting an application keeps the job", async ({ page }) => {
  await signIn(page, userA());
  await page.goto("/applications?view=table");
  await page.getByRole("link", { name: "Pipeline Engineer" }).click();
  await page.getByRole("button", { name: "Delete application" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await page.waitForURL(/\/jobs\/[0-9a-f-]{36}\?application=deleted/);
  await expect(page.getByText("Application deleted. The job is still here.").filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pipeline Engineer" })).toBeVisible();
  await expect(page.getByRole("form", { name: "Create application" })).toBeVisible();
  await page.goto("/applications");
  await expect(page.getByText("No applications yet").filter({ visible: true })).toBeVisible();
});
