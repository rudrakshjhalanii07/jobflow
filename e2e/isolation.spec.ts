import { expect, test } from "@playwright/test";
import { signedInClient, userA, userB } from "./env";
import { signIn } from "./helpers";

// A second user must never see or change the first user's pipeline, through
// the UI or straight through the API with their own session.
test("another user cannot reach someone else's applications or statuses", async ({ page }) => {
  const a = await signedInClient(userA());
  const b = await signedInClient(userB());

  const { data: aStatuses } = await a.client.from("application_statuses").select("id, system_key").order("position");
  const aPreparing = aStatuses!.find((s) => s.system_key === "preparing")!.id;
  const { data: job, error: jobError } = await a.client
    .from("jobs")
    .insert({ user_id: a.userId, source: "manual", title: "Isolation check", company_name: "Private Co", fingerprint: "e2e-isolation" })
    .select("id")
    .single();
  expect(jobError).toBeNull();
  const { data: app, error: appError } = await a.client
    .from("applications")
    .insert({ user_id: a.userId, job_id: job!.id, status_id: aPreparing })
    .select("id")
    .single();
  expect(appError).toBeNull();

  // Through the API, as B.
  expect((await b.client.from("applications").select("id").eq("id", app!.id)).data).toEqual([]);
  expect((await b.client.from("application_statuses").select("id").eq("user_id", a.userId)).data).toEqual([]);
  expect((await b.client.from("activity_log").select("id").eq("application_id", app!.id)).data).toEqual([]);
  const { data: bStatuses } = await b.client.from("application_statuses").select("id, system_key");
  const bApplied = bStatuses!.find((s) => s.system_key === "applied")!.id;
  expect((await b.client.from("applications").update({ status_id: bApplied }).eq("id", app!.id).select()).data).toEqual([]);
  expect((await b.client.from("application_statuses").update({ label: "pwned" }).eq("id", aPreparing).select()).data).toEqual([]);
  const attach = await b.client.from("applications").insert({ user_id: b.userId, job_id: job!.id, status_id: bApplied });
  expect(attach.error?.message).toMatch(/applications_job_owner_fk|duplicate key/);
  const { data: bJob } = await b.client
    .from("jobs")
    .insert({ user_id: b.userId, source: "manual", title: "B job", company_name: "B Co", fingerprint: "e2e-isolation-b" })
    .select("id")
    .single();
  const borrow = await b.client.from("applications").insert({ user_id: b.userId, job_id: bJob!.id, status_id: aPreparing });
  expect(borrow.error?.message).toMatch(/applications_status_fk/);
  const reminder = await b.client
    .from("follow_up_reminders")
    .insert({ user_id: b.userId, application_id: app!.id, kind: "interview", title: "x", due_at: new Date().toISOString() });
  expect(reminder.error?.message).toMatch(/follow_up_reminders_application_owner_fk/);
  const definer = await b.client.rpc("seed_application_statuses", { uid: a.userId });
  expect(definer.error?.message).toMatch(/permission denied/);

  // A's data is unchanged.
  const { data: still } = await a.client.from("applications").select("status_id").eq("id", app!.id).single();
  expect(still!.status_id).toBe(aPreparing);

  // Through the UI, as B.
  await signIn(page, userB());
  // notFound() runs inside a Suspense boundary after the shell has streamed, so
  // the HTTP status is 200; what matters is that none of A's data renders.
  await page.goto(`/applications/${app!.id}`);
  await expect(page.getByText(/could not be found/i).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("Isolation check").filter({ visible: true })).toHaveCount(0);
  await expect(page.getByText("Private Co").filter({ visible: true })).toHaveCount(0);
  await page.goto("/applications");
  await expect(page.getByText("No applications yet").filter({ visible: true })).toBeVisible();
  await page.goto(`/jobs/${job!.id}`);
  await expect(page.getByText(/could not be found/i).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("Isolation check").filter({ visible: true })).toHaveCount(0);
});
