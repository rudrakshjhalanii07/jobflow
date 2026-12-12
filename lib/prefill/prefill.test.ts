import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { answerFor, atsOf, formUrl, optionFor, planFill, resumeFileName, snapshotFields, splitName, type FormField, type PrefillPackage } from "./plan";

// A fictional applicant.

const pkg: PrefillPackage = {
  firstName: "Asha",
  lastName: "Verma",
  fullName: "Asha Verma",
  email: "asha@example.test",
  phone: "+91 90000 00000",
  location: "Bengaluru, India",
  linkedin: "https://www.linkedin.com/in/asha-example",
  github: "https://github.com/asha-example",
  portfolio: null,
  resume: { id: "r1", path: "/tmp/Asha-Verma-Resume.pdf", fileName: "Asha-Verma-Resume.pdf" },
  coverLetter: { id: "c1", text: "Dear Lumen Labs team, …" },
  answers: [
    { id: "a1", question: "Are you authorized to work in India?", body: "Yes, I'm authorized to work in India." },
    { id: "a2", question: "What is your notice period?", body: "30 days" },
  ],
};
let n = 0;
const field = (over: Partial<FormField>): FormField => ({ key: String(n++), kind: "text", label: "", name: "", required: false, options: [], ...over });

describe("planFill", () => {
  it("fills identity, links, résumé and cover letter", () => {
    const fields = [
      field({ label: "First Name", name: "first_name", required: true }),
      field({ label: "Last Name", name: "last_name", required: true }),
      field({ label: "Email", kind: "email", required: true }),
      field({ label: "Phone", kind: "tel" }),
      field({ label: "LinkedIn Profile" }),
      field({ label: "GitHub" }),
      field({ label: "Resume/CV", kind: "file", name: "resume", required: true }),
      field({ label: "Cover Letter", kind: "textarea", name: "cover_letter" }),
    ];
    const plan = planFill(fields, pkg);
    expect(plan.steps.map((s) => [s.label, s.value])).toEqual([
      ["First Name", "Asha"],
      ["Last Name", "Verma"],
      ["Email", "asha@example.test"],
      ["Phone", "+91 90000 00000"],
      ["LinkedIn Profile", pkg.linkedin],
      ["GitHub", pkg.github],
      ["Resume/CV", "/tmp/Asha-Verma-Resume.pdf"],
      ["Cover Letter", "Dear Lumen Labs team, …"],
    ]);
    expect(plan.left).toEqual([]);
  });
  it("fills Lever's single name field", () => {
    expect(planFill([field({ label: "Full name", name: "name" })], pkg).steps[0].value).toBe("Asha Verma");
  });
  it("never answers demographic or consent questions", () => {
    const plan = planFill(
      [
        field({ label: "Gender", kind: "select", options: [{ label: "Female", value: "f" }] }),
        field({ label: "Are you a protected veteran?", kind: "radio" }),
        field({ label: "I agree to the privacy policy", kind: "checkbox", required: true }),
        field({ label: "Voluntary Self-Identification of Disability" }),
      ],
      pkg,
    );
    expect(plan.steps).toEqual([]);
    expect(plan.left).toHaveLength(4);
    expect(plan.left[0].required).toBe(true);
  });
  it("uses approved answers only for clearly matching questions, and picks options", () => {
    const plan = planFill(
      [
        field({ label: "Are you legally authorized to work in India?", kind: "radio", options: [{ key: "y", label: "Yes", value: "1" }, { key: "n", label: "No", value: "0" }] }),
        field({ label: "Notice period", required: true }),
        field({ label: "Why do you want to work here?", kind: "textarea", required: true }),
      ],
      pkg,
    );
    expect(plan.steps).toEqual([expect.objectContaining({ value: "Yes", optionKey: "y", source: "answer:a1" }), expect.objectContaining({ value: "30 days", source: "answer:a2" })]);
    expect(plan.left).toEqual([expect.objectContaining({ label: "Why do you want to work here?", required: true })]);
  });
  it("says what's missing instead of inventing", () => {
    const plan = planFill([field({ label: "Resume", kind: "file" }), field({ label: "Phone", kind: "tel", required: true })], { ...pkg, resume: null, phone: null });
    expect(plan.steps).toEqual([]);
    // Required ones first.
    expect(plan.left.map((l) => l.reason)).toEqual(["Not in your profile (Settings)", "No approved résumé with a PDF"]);
  });
});

describe("helpers", () => {
  it("matches answers and options conservatively", () => {
    expect(answerFor("Name", pkg.answers)).toBeNull();
    expect(answerFor("What is your notice period?", pkg.answers)?.id).toBe("a2");
    expect(optionFor("Yes, I'm authorized", [{ label: "Yes", value: "1" }, { label: "No", value: "0" }])?.label).toBe("Yes");
    expect(optionFor("Maybe", [{ label: "Yes", value: "1" }])).toBeNull();
  });
  it("knows the ATS form addresses", () => {
    expect(atsOf("https://job-boards.greenhouse.io/lumen/jobs/123")).toBe("greenhouse");
    expect(formUrl("https://jobs.lever.co/lumen/0b6f7c1e-1111-4111-8111-111111111111")).toBe("https://jobs.lever.co/lumen/0b6f7c1e-1111-4111-8111-111111111111/apply");
    expect(formUrl("https://jobs.ashbyhq.com/lumen/0b6f7c1e-1111-4111-8111-111111111111")).toBe("https://jobs.ashbyhq.com/lumen/0b6f7c1e-1111-4111-8111-111111111111/application");
    expect(formUrl("https://lumen.example/careers?gh_jid=1")).toBe("https://lumen.example/careers?gh_jid=1");
  });
  it("splits names and names the file", () => {
    expect(splitName("Asha Rani Verma")).toEqual({ first: "Asha Rani", last: "Verma" });
    expect(splitName("Asha")).toEqual({ first: "Asha", last: null });
    expect(resumeFileName("Asha Verma")).toBe("Asha-Verma-Resume.pdf");
  });
  it("records where each submitted value came from", () => {
    const plan = planFill([field({ label: "Email", kind: "email" }), field({ label: "Notice period" })], pkg);
    const snap = snapshotFields(
      [
        { label: "Email", name: "email", type: "email", value: "asha@example.test" },
        { label: "Notice period", name: "q1", type: "text", value: "Immediate" },
        { label: "Why us?", name: "q2", type: "textarea", value: "Because…" },
      ],
      plan,
    );
    expect(snap.map((s) => s.source)).toEqual(["profile", "answer:a2 (edited by you)", "you"]);
  });
});

describe("prefill never submits", () => {
  const sources = ["../../scripts/prefill.ts", "./dom.ts", "./plan.ts", "./fill.ts"].map((p) => readFileSync(new URL(p, import.meta.url), "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, ""));
  it("has no click, key press, form submit or navigation away from the form", () => {
    for (const s of sources) {
      expect(s).not.toMatch(/\.click\(|\.dblclick\(|\.tap\(|\.press\(|\.pressSequentially\(|\.submit\(|requestSubmit|dispatchEvent|keyboard\.|mouse\./);
    }
  });
});
