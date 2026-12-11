// Phase 5A-1: start from the shortlist, automatic follow-ups (scheduled,
// shown, dismissed), and who's involved (agency, undisclosed client,
// recruiter). Runs as test user A only.
import { expect, test } from "@playwright/test";
import { signedInClient, userA } from "./env";
import { addJob, signIn, watchErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

const DESCRIPTION = "Backend role. TypeScript, Node.js and PostgreSQL.";
let appPath = "";

test("a shortlisted job starts an application in Interested with one click", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  const jobId = await addJob(page, { title: "Follow-up Engineer", company: "Chase Co", description: DESCRIPTION });
  await page.getByRole("button", { name: "Shortlist" }).click();
  await expect(page.getByRole("button", { name: "Shortlisted" })).toBeVisible();

  await page.goto("/shortlisted");
  const row = page.getByRole("listitem").filter({ hasText: "Follow-up Engineer" });
  await row.getByRole("button", { name: "Start application" }).click();
  await expect(page.getByText("1 application started in Interested").filter({ visible: true })).toBeVisible();
  await expect(row.getByRole("link", { name: "Interested" })).toBeVisible();
  await expect(row.getByRole("button", { name: "Start application" })).toHaveCount(0);

  // Exactly one application, and starting again is a no-op.
  const { client } = await signedInClient(userA());
  const { data } = await client.from("applications").select("id, status:application_statuses(system_key)").eq("job_id", jobId);
  expect(data).toHaveLength(1);
  expect(JSON.stringify(data?.[0].status)).toContain("interested");
  appPath = `/applications/${data![0].id}`;
  expect(errors).toEqual([]);
});

test("moving to Applied schedules a follow-up; Overview and Follow-ups show it; closing dismisses it", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto(appPath);

  // Applied a while ago: the follow-up (7 days later) is already overdue.
  await page.getByLabel("Date applied").filter({ visible: true }).fill("2026-01-05");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("Application saved").filter({ visible: true })).toBeVisible();
  await page.getByLabel("Application status").filter({ visible: true }).selectOption({ label: "Applied" });
  await expect(page.getByText("Moved to Applied").filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Activity" })).toContainText("Follow-up scheduled for");
  await expect(page.getByRole("list", { name: "Interviews and follow-ups" })).toContainText("Follow up on your application");

  await page.goto("/follow-ups");
  const overdue = page.getByRole("region", { name: "Overdue" });
  await expect(overdue).toContainText("Follow up on your application");
  await expect(overdue).toContainText("Follow-up Engineer · Chase Co · Applied");

  await page.goto("/");
  await expect(page.getByText("1 overdue.").filter({ visible: true })).toBeVisible();

  // Moving again within open stages doesn't add a second one.
  await page.goto(appPath);
  await page.getByLabel("Application status").filter({ visible: true }).selectOption({ label: "Assessment" });
  await expect(page.getByText("Moved to Assessment").filter({ visible: true })).toBeVisible();
  await page.getByLabel("Application status").filter({ visible: true }).selectOption({ label: "Applied" });
  await expect(page.getByText("Moved to Applied").filter({ visible: true })).toBeVisible();
  const { client } = await signedInClient(userA());
  const id = appPath.split("/").pop()!;
  const pending = () => client.from("follow_up_reminders").select("id", { count: "exact", head: true }).eq("application_id", id).eq("status", "pending");
  expect((await pending()).count).toBe(1);

  // Rejected: nothing left to chase.
  await page.getByLabel("Application status").filter({ visible: true }).selectOption({ label: "Rejected" });
  await expect(page.getByText("Moved to Rejected").filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Activity" })).toContainText("1 pending follow-up dismissed on moving to Rejected");
  expect((await pending()).count).toBe(0);
  await page.goto("/follow-ups");
  await expect(page.getByRole("heading", { name: "Follow-ups", level: 1 })).toBeVisible();
  await expect(page.getByText("Follow-up Engineer · Chase Co").filter({ visible: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("follow-ups can be turned off in Settings", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto("/settings#pipeline");
  await page.getByLabel("Follow up after applying (days)").filter({ visible: true }).fill("0");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Follow-up timing saved").filter({ visible: true })).toBeVisible();

  await page.goto(appPath);
  await page.getByLabel("Application status").filter({ visible: true }).selectOption({ label: "Applied" });
  await expect(page.getByText("Moved to Applied").filter({ visible: true })).toBeVisible();
  const { client } = await signedInClient(userA());
  const { count } = await client
    .from("follow_up_reminders")
    .select("id", { count: "exact", head: true })
    .eq("application_id", appPath.split("/").pop()!)
    .eq("status", "pending");
  expect(count).toBe(0);

  await page.goto("/settings#pipeline");
  await page.getByLabel("Follow up after applying (days)").filter({ visible: true }).fill("7");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Follow-up timing saved").filter({ visible: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("agency, undisclosed client and recruiter are kept apart", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto(appPath);
  const form = page.getByRole("form", { name: "Who's involved" });

  // The posting's company can't also be the agency.
  await form.getByLabel("Recruiting agency").fill("Chase Co");
  await form.getByRole("button", { name: "Save who's involved" }).click();
  await expect(page.getByText("The agency can't also be the employer.").filter({ visible: true })).toBeVisible();

  // Agency with an undisclosed client, and a recruiter.
  await form.getByLabel("How you applied").selectOption({ label: "Through a recruiting agency" });
  await form.getByLabel("Recruiting agency").fill("TalentCo");
  await form.getByRole("radio", { name: "Not disclosed" }).check();
  await form.getByLabel("Recruiter name").fill("Riya Sen");
  await form.getByLabel("Recruiter email").fill("riya@talentco.example.test");
  await form.getByRole("button", { name: "Save who's involved" }).click();
  await expect(page.getByText("Saved who's involved").filter({ visible: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Follow-up Engineer");
  await expect(page.getByText("Client not disclosed").filter({ visible: true })).toBeVisible();
  await expect(page.getByText("· via TalentCo").filter({ visible: true })).toBeVisible();
  await expect(form.getByLabel("Recruiter name")).toHaveValue("Riya Sen");

  const { client } = await signedInClient(userA());
  const { data } = await client
    .from("applications")
    .select("company_id, employer_disclosed, channel, agency:companies!applications_agency_owner_fk(name), recruiter:contacts!applications_recruiter_owner_fk(name, email)")
    .eq("id", appPath.split("/").pop()!)
    .single();
  expect(data).toMatchObject({ company_id: null, employer_disclosed: false, channel: "agency" });
  expect(JSON.stringify(data?.agency)).toContain("TalentCo");
  expect(JSON.stringify(data?.recruiter)).toContain("riya@talentco.example.test");

  // Client named later: the employer is recorded, the agency stays.
  await form.getByRole("radio", { name: "Another company" }).check();
  await form.getByLabel("Employer name").fill("Hidden Client Ltd");
  await form.getByRole("button", { name: "Save who's involved" }).click();
  await expect(page.getByText("Saved who's involved").filter({ visible: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Hidden Client Ltd").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("· via TalentCo").filter({ visible: true })).toBeVisible();
  expect(errors).toEqual([]);
});
