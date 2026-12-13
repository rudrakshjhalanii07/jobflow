import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildDigest, type DigestData } from "./build";

const base: DigestData = {
  since: "2026-12-12T02:30:00.000Z",
  appUrl: "https://jobflow.example/",
  timeZone: "Asia/Kolkata",
  jobs: { total: 0, items: [] },
  followUps: [],
  interviews: [],
  mail: [],
  offers: [],
  linkCheck: null,
};

describe("buildDigest", () => {
  it("says so when nothing changed", () => {
    const d = buildDigest(base);
    expect(d.empty).toBe(true);
    expect(d.subject).toBe("JobFlow: nothing new today");
  });
  it("a link check that changed nothing doesn't make a digest", () => {
    expect(buildDigest({ ...base, linkCheck: { closed: 0, reopened: 0, flagged: 2 } }).empty).toBe(true);
  });
  it("puts what needs you first and links every line", () => {
    const d = buildDigest({
      ...base,
      jobs: { total: 17, items: [{ id: "j1", title: "Backend Engineer", company: "Acme", location: "Remote", relevance: "highly_relevant" }] },
      followUps: [{ id: "f1", kind: "application_follow_up", title: "Follow up", dueAt: "2026-12-13T03:30:00Z", overdue: true, context: "Engineer at Acme", href: "/applications/a1" }],
      interviews: [{ id: "i1", kind: "interview", title: "Technical round", dueAt: "2026-12-14T05:30:00Z", overdue: false, context: "Engineer at Beta", href: "/applications/a2#prep" }],
      mail: [{ id: "m1", subject: "Your application", from: "Beta Talent", decision: "suggests Interview" }],
      offers: [{ applicationId: "a3", employer: "Gamma", deadline: "2026-12-14", days: 1 }],
      linkCheck: { closed: 2, reopened: 0, flagged: 1 },
    });
    expect(d.empty).toBe(false);
    expect(d.subject).toBe("JobFlow: 1 interview, 1 offer to answer, 1 follow-up due, 1 email to decide, 17 new jobs");
    const order = ["INTERVIEWS", "OFFERS", "FOLLOW-UPS", "EMAILS", "NEW JOBS", "HACKER NEWS"].map((h) => d.text.indexOf(h));
    expect(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1]))).toBe(true);
    expect(d.text).toContain("https://jobflow.example/applications/a2#prep");
    expect(d.text).toContain("16 more in Discover: https://jobflow.example/jobs");
    expect(d.text).toContain("Mon 14 Dec, 11:00");
    expect(d.text).toContain("2 jobs closed");
    expect(d.counts).toMatchObject({ jobs: 17, followUps: 1, closed: 2 });
  });
  it("escapes HTML from job titles and subjects", () => {
    const d = buildDigest({ ...base, mail: [{ id: "m", subject: "<script>x</script>", from: "a&b", decision: "?" }] });
    expect(d.html).not.toContain("<script>");
    expect(d.html).toContain("&lt;script&gt;");
    expect(d.html).toContain("a&amp;b");
  });
});

describe("the digest script", () => {
  const source = readFileSync(new URL("../../integrations/daily-digest/Digest.gs", import.meta.url), "utf8");
  it("sends exactly one kind of email, to the account it runs as", () => {
    expect(source.match(/sendEmail\(/g)).toHaveLength(1);
    expect(source).toMatch(/MailApp\.sendEmail\(\{ to: me,/);
    expect(source).toMatch(/var me = Session\.getEffectiveUser\(\)\.getEmail\(\);/);
  });
  it("never touches drafts, replies or forwards, and never reads a recipient from JobFlow", () => {
    expect(source).not.toMatch(/GmailApp|createDraft|\.reply\(|\.forward\(|cc:|bcc:|d\.to\b/);
  });
});
