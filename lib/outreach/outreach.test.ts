import { describe, expect, it } from "vitest";
import { buildCorpus, checkText } from "@/lib/materials/grounding";
import type { ExperienceEntry } from "@/lib/materials/experience";
import { postingEmails } from "./extract";
import { contactSchema, LINKEDIN_NOTE_MAX, outreachActions, outreachEditSchema, outreachFollowUpDays } from "./schema";
import { outreachDraft } from "./templates";

// A fictional person and fictional companies.

const entry = (over: Partial<ExperienceEntry>): ExperienceEntry => ({
  id: "e1",
  kind: "role",
  title: "Software Engineer",
  organization: "Fernbrook Analytics",
  location: null,
  start_date: "2023-01-01",
  end_date: null,
  is_current: true,
  summary: null,
  highlights: ["Built a Node.js billing service handling 40k invoices a month"],
  technologies: ["Node.js", "PostgreSQL"],
  url: null,
  position: 0,
  ...over,
});
const profile = { full_name: "Asha Verma", headline: "Full-stack engineer", years_experience: 3, linkedin_url: "https://www.linkedin.com/in/asha-example" };
const job = { title: "Backend Engineer", companyName: "Lumen Labs", employerName: null, employerDisclosed: true, agencyName: null, technologies: ["nodejs", "postgresql", "go"] };

describe("outreach templates", () => {
  const entries = [entry({})];
  const corpus = buildCorpus(entries, profile, { title: job.title, companyName: job.companyName });

  it("writes a recruiter email that quotes the library and passes the check once the placeholder is filled", () => {
    const d = outreachDraft({ kind: "recruiter_email", entries, profile, job, contact: { name: "Jane Rao", companyName: "Lumen Labs" } });
    expect(d.subject).toBe("Backend Engineer at Lumen Labs – Asha Verma");
    expect(d.body).toContain("Hi Jane,");
    expect(d.body).toContain("Built a Node.js billing service handling 40k invoices a month");
    expect(d.body).not.toMatch(/\bGo\b/); // asked for, not in the library
    const g = checkText(d.body, corpus);
    expect(g.ok).toBe(true);
  });
  it("leaves a placeholder that blocks approval in founder emails", () => {
    const d = outreachDraft({ kind: "founder_email", entries, profile, job, contact: null });
    expect(checkText(d.body, corpus).ok).toBe(false);
  });
  it("keeps LinkedIn notes within 300 characters", () => {
    const long = { ...profile, headline: "x".repeat(250) };
    const d = outreachDraft({ kind: "linkedin_connection", entries, profile: long, job, contact: { name: "Jane Rao", companyName: null } });
    expect(d.body.length).toBeLessThanOrEqual(LINKEDIN_NOTE_MAX);
    expect(d.subject).toBeNull();
  });
  it("never names an undisclosed client", () => {
    const d = outreachDraft({ kind: "application_follow_up", entries, profile, job: { ...job, employerDisclosed: false, companyName: "Talentbridge Staffing" }, contact: null });
    expect(d.body).not.toContain("Talentbridge");
    expect(d.notes.join(" ")).toContain("isn't disclosed");
  });
  it("mentions the applied date in follow-ups", () => {
    const d = outreachDraft({ kind: "application_follow_up", entries, profile, job, contact: null, appliedOn: "3 December" });
    expect(d.body).toContain("on 3 December");
  });
});

describe("outreach rules", () => {
  const base = { status: "draft", channel: "email", to_email: "jane@lumen.example", gmail_thread_id: null, draft_requested_at: null, gmail_draft_id: null };
  it("asks for a Gmail draft only once approved, with a recipient", () => {
    expect(outreachActions(base).requestDraft).toBe(false);
    expect(outreachActions({ ...base, status: "approved" }).requestDraft).toBe(true);
    expect(outreachActions({ ...base, status: "approved", to_email: null }).requestDraft).toBe(false);
    expect(outreachActions({ ...base, status: "approved", channel: "linkedin" }).requestDraft).toBe(false);
    expect(outreachActions({ ...base, status: "approved", draft_requested_at: "x" })).toMatchObject({ requestDraft: false, cancelDraftRequest: true });
  });
  it("marks sent only after approval and replied only after sent", () => {
    expect(outreachActions(base).markSent).toBe(false);
    expect(outreachActions({ ...base, status: "approved" }).markSent).toBe(true);
    expect(outreachActions({ ...base, status: "sent" })).toMatchObject({ markReplied: true, edit: false, cancel: false });
  });
  it("validates LinkedIn note length", () => {
    const r = outreachEditSchema.safeParse({ outreachId: "11111111-1111-4111-8111-111111111111", kind: "linkedin_connection", body: "x".repeat(301) });
    expect(r.success).toBe(false);
  });
  it("reads the outreach follow-up delay with a default", () => {
    expect(outreachFollowUpDays({})).toBe(5);
    expect(outreachFollowUpDays({ afterOutreachDays: 0 })).toBe(0);
    expect(outreachFollowUpDays({ afterOutreachDays: -1 })).toBe(5);
  });
  it("accepts only linkedin.com profile links on contacts", () => {
    expect(contactSchema.safeParse({ name: "Jane", linkedinUrl: "https://evil.example/in/jane", verified: false }).success).toBe(false);
    expect(contactSchema.safeParse({ name: "Jane", linkedinUrl: "https://www.linkedin.com/in/jane", email: " Jane@Lumen.Example ", verified: false }).data?.email).toBe("jane@lumen.example");
  });
});

describe("postingEmails", () => {
  it("finds people and careers inboxes, not privacy or legal ones", () => {
    const text = "Send your CV to jane.rao@lumen.example or careers@lumen.example. Privacy questions: privacy@lumen.example.";
    const found = postingEmails(text);
    expect(found.map((f) => f.email)).toEqual(["jane.rao@lumen.example", "careers@lumen.example"]);
    expect(found[1].generic).toBe(true);
    expect(found[0].context).toContain("Send your CV");
  });
});
