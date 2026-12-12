// Phase 5A-3: the experience library, résumés (with a private PDF), grounded
// cover letters and answers, the answer library, tailoring, and isolation.
// Fictional data only: this repository is public.
import { expect, test, type Page } from "@playwright/test";
import { signedInClient, userA, userB } from "./env";
import { addJob, signIn, watchErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
let baseId = "";
let applicationId = "";

async function addEntry(page: Page, e: { kind?: string; title: string; org?: string; from?: string; current?: boolean; highlights: string[]; technologies: string }) {
  const form = page.getByRole("form", { name: "Add an entry" });
  if (e.kind) await form.getByLabel("Kind").selectOption({ label: e.kind });
  await form.getByLabel(/Job title|^Title/).fill(e.title);
  if (e.org) await form.getByLabel(/Company|For \(optional\)/).fill(e.org);
  if (e.from) await form.getByLabel("From").fill(e.from);
  if (e.current) await form.getByLabel("Current").check();
  await form.getByLabel("Highlights").fill(e.highlights.join("\n"));
  await form.getByLabel("Technologies").fill(e.technologies);
  await form.getByRole("button", { name: "Add entry" }).click();
  await expect(page.getByRole("button", { name: `Edit ${e.title}` })).toBeVisible();
}

test("the experience library holds entries, grouped by kind", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto("/experience");
  await expect(page.getByText("Nothing here yet").filter({ visible: true })).toBeVisible();
  await addEntry(page, {
    title: "Backend Engineer",
    org: "Example Co",
    from: "2022-01",
    current: true,
    highlights: ["Cut API latency by 40% by moving hot paths to Redis", "Mentored 3 junior engineers"],
    technologies: "Node.js, PostgreSQL, Redis",
  });
  await addEntry(page, { kind: "Project", title: "Trail Planner", highlights: ["Built a React Native app with 1,200 users"], technologies: "React Native, TypeScript" });
  await expect(page.getByRole("heading", { name: "Work" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await expect(page.getByText("Jan 2022 – Present").filter({ visible: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a base résumé quotes the library, approves when grounded, and keeps its PDF private", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto("/resumes");
  await page.getByRole("textbox", { name: "New base résumé" }).fill("Backend");
  await page.getByRole("button", { name: "Create from your library" }).click();
  await page.waitForURL(/\/resumes\/[0-9a-f-]{36}$/);
  baseId = page.url().split("/").at(-1)!;

  // Untick one highlight: what's saved is a quote of the rest.
  await page.getByLabel("Mentored 3 junior engineers").uncheck();
  await page.getByRole("button", { name: "Save résumé" }).click();
  await expect(page.getByText("Résumé saved").filter({ visible: true })).toBeVisible();
  await expect(page.getByText("Everything traces to your experience library or profile.").filter({ visible: true })).toBeVisible();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("Résumé approved").filter({ visible: true })).toBeVisible();

  const { client } = await signedInClient(userA());
  const row = async () => (await client.from("resumes").select("status, content, file_path").eq("id", baseId).single()).data!;
  expect((await row()).status).toBe("approved");
  expect(JSON.stringify((await row()).content)).not.toContain("Mentored");

  // A PDF: only PDFs, stored under the owner's folder, opened by a signed link.
  await page.getByLabel("Attach the PDF you send").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not a pdf") });
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.getByText("That isn't a PDF.").filter({ visible: true })).toBeVisible();
  await page.getByLabel("Attach the PDF you send").setInputFiles({ name: "Asha Example CV.pdf", mimeType: "application/pdf", buffer: PDF });
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.getByText("PDF uploaded").filter({ visible: true })).toBeVisible();
  const { file_path, status } = await row();
  expect(file_path).toMatch(new RegExp(`^${(await signedInClient(userA())).userId}/${baseId}/`));
  // A new file is a change to an approved résumé: back to draft.
  expect(status).toBe("draft");
  const res = await page.request.get(`/resumes/${baseId}/file`, { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  const signed = await page.request.get(res.headers().location!);
  expect((await signed.body()).subarray(0, 5).toString()).toBe("%PDF-");

  // The print view shows the quoted lines and nothing unticked.
  await page.goto(`/resume-print/${baseId}`);
  await expect(page.getByText("Cut API latency by 40% by moving hot paths to Redis")).toBeVisible();
  await expect(page.getByText("Mentored 3 junior engineers")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a cover letter is drafted from the library, blocks until grounded, and approval follows the text", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  const jobId = await addJob(page, {
    title: "Platform Engineer",
    company: "Acme Materials",
    location: "Pune",
    description: "You will build Node.js services with Redis and PostgreSQL, and run them on Kubernetes.",
  });
  await page.goto(`/jobs/${jobId}`);
  await page.getByRole("form", { name: "Create application" }).getByRole("button", { name: "Create application" }).click();
  await page.waitForURL(/\/applications\/[0-9a-f-]{36}\?created=1/);
  applicationId = new URL(page.url()).pathname.split("/").at(-1)!;

  await page.getByRole("button", { name: "Draft from your library" }).click();
  const letter = page.getByRole("article", { name: "Cover letter" });
  const body = letter.getByLabel("Cover letter", { exact: true });
  await expect(body).toHaveValue(/Cut API latency by 40% by moving hot paths to Redis \(Backend Engineer, Example Co\)/);
  await expect(body).not.toHaveValue(/Kubernetes/);
  await expect(letter).toContainText("Still to write: why Acme Materials and this role, in your own words");

  // Approve is refused while the placeholder is there.
  await letter.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(letter.getByRole("alert")).toContainText("can't trace");

  // Write the why: the check passes and it approves.
  const text = (await body.inputValue()).replace(/\[\[Write: why Acme Materials[^\]]*\]\]/, "I like how Acme Materials runs its platform team.");
  await body.fill(text);
  await letter.getByRole("button", { name: "Save", exact: true }).click();
  await expect(letter).toContainText("Everything traces to your experience library or profile.");
  await letter.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(letter).toContainText("Approved");

  // Editing approved text makes it a draft again (the database enforces it).
  const { client } = await signedInClient(userA());
  await body.fill(`${text}\nI cut costs by 95%.`);
  await letter.getByRole("button", { name: "Save", exact: true }).click();
  await expect(letter).toContainText("95 isn't in your experience library or profile");
  const { data: m } = await client.from("application_materials").select("status").eq("application_id", applicationId).single();
  expect(m?.status).toBe("draft");

  // Approve anyway: allowed, and logged with what was overridden.
  await letter.getByRole("button", { name: "Approve", exact: true }).click();
  await letter.getByRole("button", { name: "Approve anyway" }).click();
  await expect(letter.getByRole("button", { name: "Back to draft" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("list", { name: "Activity" })).toContainText("Approved the cover letter despite 1 unchecked claim");
  expect(errors).toEqual([]);
});

test("answers come from the library, are checked against it, and can be saved back", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());

  // A library answer with a number of your own: approved explicitly.
  await page.goto("/answers");
  await page.getByLabel("Or start from a common question").filter({ visible: true }).selectOption({ label: "What is your notice period?" });
  const lib = page.getByRole("article", { name: "What is your notice period?" });
  await lib.getByLabel("Answer").fill("30 days.");
  await lib.getByRole("button", { name: "Save", exact: true }).click();
  await expect(lib).toContainText("30 isn't in your experience library or profile");
  await lib.getByRole("button", { name: "Approve", exact: true }).click();
  await lib.getByRole("button", { name: "Approve anyway" }).click();
  await expect(lib).toContainText("Approved");

  // An application asks something similar: the library answer is offered and now passes.
  await page.goto(`/applications/${applicationId}`);
  await page.getByLabel("Add a question from the application form").fill("Notice period (in days)?");
  await page.getByRole("button", { name: /Use your answer to “What is your notice period\?”/ }).click();
  const answer = page.getByRole("article", { name: "Notice period (in days)?" });
  await expect(answer.getByLabel("Answer")).toHaveValue("30 days.");
  await expect(answer).toContainText("From your answer library");
  await expect(answer).toContainText("Everything traces to your experience library or profile.");

  // A new question, saved to the library from the application.
  await page.getByLabel("Add a question from the application form").fill("Which databases have you used?");
  await page.getByRole("region", { name: "Application questions" }).getByRole("button", { name: "Add", exact: true }).click();
  const db = page.getByRole("article", { name: "Which databases have you used?" });
  await db.getByLabel("Answer").fill("PostgreSQL and Redis, in production at Example Co.");
  await db.getByRole("button", { name: "Save", exact: true }).click();
  await expect(db).toContainText("Everything traces");
  await db.getByRole("button", { name: "Save to library" }).click();
  await expect(page.getByText("Saved to your answer library").filter({ visible: true })).toBeVisible();
  await page.goto("/answers");
  await expect(page.getByRole("article", { name: "Which databases have you used?" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("tailoring copies the base for the application, reorders only, and names the gaps", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, userA());
  await page.goto(`/applications/${applicationId}`);
  await page.getByRole("button", { name: "Tailor for this job" }).click();
  await page.waitForURL(/\/resumes\/[0-9a-f-]{36}$/);
  const tailoredId = page.url().split("/").at(-1)!;
  expect(tailoredId).not.toBe(baseId);
  await expect(page.getByRole("note")).toContainText("This job also asks for Kubernetes");
  await expect(page.getByText("For Platform Engineer at Acme Materials").filter({ visible: true })).toBeVisible();

  const { client } = await signedInClient(userA());
  const { data: app } = await client.from("applications").select("resume_id").eq("id", applicationId).single();
  expect(app?.resume_id).toBe(tailoredId);
  const { data: rows } = await client.from("resumes").select("id, kind, content").in("id", [baseId, tailoredId]);
  const text = (id: string) => JSON.stringify(rows?.find((r) => r.id === id)?.content);
  expect(text(tailoredId)).not.toContain("Kubernetes");
  expect(text(tailoredId)).toContain("Cut API latency by 40%");

  await page.goto(`/applications/${applicationId}`);
  await expect(page.getByRole("list", { name: "Activity" })).toContainText("Tailored “Backend” for this job");
  expect(errors).toEqual([]);
});

test("another user can't read, open or download any of it", async ({ page }) => {
  const a = await signedInClient(userA());
  const b = await signedInClient(userB());
  expect((await b.client.from("experience_entries").select("id").eq("user_id", a.userId)).data).toEqual([]);
  expect((await b.client.from("resumes").select("id").eq("id", baseId)).data).toEqual([]);
  expect((await b.client.from("application_materials").select("id").eq("user_id", a.userId)).data).toEqual([]);
  const { data: file } = await a.client.from("resumes").select("file_path").eq("id", baseId).single();
  const signed = await b.client.storage.from("resumes").createSignedUrl(file!.file_path!, 60);
  expect(signed.data).toBeNull();
  const upload = await b.client.storage.from("resumes").upload(`${a.userId}/x.pdf`, PDF, { contentType: "application/pdf" });
  expect(upload.error).not.toBeNull();
  const steal = await b.client.from("resumes").insert({ user_id: b.userId, kind: "base", name: "x", file_path: file!.file_path, file_name: "x.pdf", file_size: 10 });
  expect(steal.error?.message).toMatch(/resumes_file_in_own_folder/);

  await signIn(page, userB());
  const res = await page.request.get(`/resumes/${baseId}/file`, { maxRedirects: 0 });
  expect(res.status()).toBe(404);
});
