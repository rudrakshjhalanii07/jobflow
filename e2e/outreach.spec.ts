// Phases 5D and 5E in the app: contacts, outreach from draft to sent and
// replied (never sent by JobFlow), email suggestions that wait for a click,
// the profile fields the prefill uses, and isolation between users.
// Emails are inserted as test user A through RLS (the Gmail endpoints act for
// the real owner only, so they're not called here).
import { expect, test } from "@playwright/test";
import { signedInClient, userA, userB } from "./env";
import { addJob, signIn, watchErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

let contactPath = "";
let outreachPath = "";
let appId = "";

test("a contact is added unverified, with its source", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto("/contacts");
  const form = page.getByRole("form", { name: "New contact" });
  await form.getByRole("textbox", { name: "Name" }).fill("Jane Rao");
  await form.getByLabel("Company").fill("Lumen Labs");
  await form.getByLabel("Title").fill("Engineering Manager");
  await form.getByRole("textbox", { name: "Email" }).fill("Jane.Rao@Lumen.example");
  await form.getByRole("button", { name: "Add contact" }).click();
  await page.waitForURL(/\/contacts\/[0-9a-f-]{36}$/);
  contactPath = new URL(page.url()).pathname;
  await expect(page.getByRole("heading", { name: "Jane Rao" })).toBeVisible();
  await expect(page.getByText("Email not verified").filter({ visible: true })).toBeVisible();

  await page.goto("/contacts");
  const row = page.getByRole("listitem").filter({ hasText: "Jane Rao" });
  await expect(row).toContainText("jane.rao@lumen.example · unverified · Added by you");
  expect(errors).toEqual([]);
});

test("outreach: drafted from a template, blocked until written, approved, Gmail draft requested, sent, replied", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto(contactPath);
  await page.getByRole("combobox", { name: "Kind of message" }).selectOption({ label: "Email to a founder or hiring manager" });
  await page.getByRole("button", { name: "Draft" }).click();
  await page.waitForURL(/\/outreach\/[0-9a-f-]{36}\?new=1/);
  outreachPath = new URL(page.url()).pathname;
  const body = page.getByRole("textbox", { name: "Message" });
  await expect(body).toHaveValue(/^Hi Jane,/);
  await expect(page.getByRole("textbox", { name: "To" })).toHaveValue("jane.rao@lumen.example");

  // The placeholder blocks approval.
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("Still to write").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve anyway" })).toBeVisible();

  // Written in your own words, saved, approved.
  const text = (await body.inputValue()).replace(/\[\[[^\]]*\]\]/g, "I like how the team ships small, careful changes.");
  await body.fill(text);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true }).filter({ visible: true })).toBeVisible();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("Approved", { exact: true }).filter({ visible: true }).first()).toBeVisible();

  // Gmail draft: requested, nothing sent.
  await page.getByRole("button", { name: "Create Gmail draft" }).click();
  await expect(page.getByText("Waiting for the Gmail script").filter({ visible: true })).toBeVisible();
  const { client } = await signedInClient(userA());
  const id = outreachPath.split("/").pop()!;
  const requested = await client.from("outreach").select("status, draft_requested_at, sent_at").eq("id", id).single();
  expect(requested.data).toMatchObject({ status: "approved", sent_at: null });
  expect(requested.data?.draft_requested_at).not.toBeNull();
  await page.getByRole("button", { name: "Cancel draft request" }).click();
  await expect(page.getByRole("button", { name: "Create Gmail draft" })).toBeVisible();

  // You send it yourself: a follow-up is scheduled; a reply dismisses it.
  await page.getByRole("button", { name: "I sent it" }).click();
  await expect(page.getByRole("button", { name: "They replied" })).toBeVisible();
  await page.goto("/follow-ups?kind=outreach_follow_up");
  await expect(page.getByRole("main")).toContainText("Outreach follow-up");
  await expect(page.getByRole("main")).toContainText("to Jane Rao");

  await page.goto(outreachPath);
  await page.getByRole("button", { name: "They replied" }).click();
  await expect(page.getByText("Marked replied; its follow-up is dismissed").filter({ visible: true })).toBeVisible();
  const { data: reminders } = await client.from("follow_up_reminders").select("status").eq("outreach_id", id);
  expect(reminders?.map((r) => r.status)).toEqual(["dismissed"]);

  await page.goto("/outreach");
  await expect(page.getByRole("region", { name: "Replied" })).toContainText("to Jane Rao");
  expect(errors).toEqual([]);
});

test("an email suggests a move that happens only when you press Move", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  const jobId = await addJob(page, { title: "Mail Engineer", company: "Lumen Labs", description: "Backend role. TypeScript and PostgreSQL." });
  await page.getByRole("button", { name: "Create application" }).click();
  await page.waitForURL(/\/applications\/[0-9a-f-]{36}\?created=1/);
  appId = new URL(page.url()).pathname.split("/").pop()!;

  const { client, userId } = await signedInClient(userA());
  const { error } = await client.from("mail_messages").insert({
    user_id: userId,
    gmail_message_id: "e2eMsg1",
    gmail_thread_id: "e2eThread1",
    from_email: "talent@lumen.example",
    from_name: "Priya Shah",
    subject: "Interview for Mail Engineer",
    snippet: "We'd love to schedule a call with you.",
    received_at: new Date().toISOString(),
    kind: "interview",
    application_id: appId,
    match: { by: "domain", reasons: ["From the company's own domain (lumen.example)"], quote: "We'd love to schedule a call with you.", contact: { name: "Priya Shah", email: "talent@lumen.example", state: "pending" } },
    suggested_status_key: "interview",
    suggestion_state: "pending",
  });
  expect(error).toBeNull();

  // Nothing moved by itself.
  const before = await client.from("applications").select("status:application_statuses(system_key)").eq("id", appId).single();
  expect(JSON.stringify(before.data?.status)).not.toContain("interview");

  await page.goto("/");
  await expect(page.getByRole("link", { name: "1 email about your applications" })).toBeVisible();
  await page.goto("/inbox");
  const waiting = page.getByRole("region", { name: "Waiting for you" });
  await expect(waiting).toContainText("Interview for Mail Engineer");
  await expect(waiting).toContainText("Suggests moving to Interview");
  await waiting.getByRole("button", { name: "Move" }).click();
  await expect(page.getByText("Moved to Interview").filter({ visible: true }).first()).toBeVisible();

  const after = await client.from("applications").select("status:application_statuses(system_key)").eq("id", appId).single();
  expect(JSON.stringify(after.data?.status)).toContain("interview");
  const mail = await client.from("mail_messages").select("suggestion_state, decided_at").eq("gmail_message_id", "e2eMsg1").single();
  expect(mail.data?.suggestion_state).toBe("accepted");

  // The sender is offered as a contact; saving it makes a verified contact.
  await page.goto(`/applications/${appId}`);
  await page.getByRole("button", { name: "Save Priya Shah as a contact" }).click();
  await expect(page.getByText("Priya Shah saved as a contact").filter({ visible: true })).toBeVisible();
  const saved = await client.from("contacts").select("verification_status, source").eq("email", "talent@lumen.example").single();
  expect(saved.data).toEqual({ verification_status: "verified", source: "gmail" });
  await expect(page.getByRole("list", { name: "Activity" })).toContainText("Moved to Interview from an email");
  expect(jobId).toBeTruthy();
  expect(errors).toEqual([]);
});

test("the application shows the prefill command; Settings keeps phone and email for forms", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto(`/applications/${appId}`);
  await expect(page.getByText(`pnpm prefill ${appId}`).filter({ visible: true })).toBeVisible();

  await page.goto("/settings");
  await page.getByLabel("Phone").filter({ visible: true }).fill("+91 90000 00000");
  await page.getByLabel("Email for applications").filter({ visible: true }).fill("forms@example.test");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved").filter({ visible: true })).toBeVisible();
  const { client, userId } = await signedInClient(userA());
  const { data } = await client.from("profiles").select("phone, contact_email").eq("id", userId).single();
  expect(data).toEqual({ phone: "+91 90000 00000", contact_email: "forms@example.test" });
  expect(errors).toEqual([]);
});

test("another user sees none of it", async ({ page }) => {
  await signIn(page, userB());
  await page.goto(outreachPath);
  await expect(page.getByText("Hi Jane,")).toHaveCount(0);
  await page.goto(contactPath);
  await expect(page.getByRole("heading", { name: "Jane Rao" })).toHaveCount(0);
  await page.goto("/inbox");
  await expect(page.getByText("Interview for Mail Engineer")).toHaveCount(0);
  const { client } = await signedInClient(userB());
  for (const table of ["outreach", "mail_messages", "contacts", "application_submissions"] as const) {
    const { data } = await client.from(table).select("id");
    expect(data ?? []).toEqual([]);
  }
});
