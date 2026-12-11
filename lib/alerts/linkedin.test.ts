import { describe, expect, it } from "vitest";
import { classifyEligibility, type EligibilityProfile } from "@/lib/eligibility/classify";
import { canonicalizeJobUrl } from "@/lib/ingestion/normalize";
import { normalizedJobSchema, prepareJob } from "@/lib/ingestion/schema";
import { alertJobToNormalized, isLinkedInAlert, jobsFromHtml, jobsFromText, linkedinJobId, parseLinkedInAlert } from "./linkedin";

// Written to LinkedIn's alert layout (title, company, location, extras, "View job: <link>").
// Not real emails: the owner's preview() run checks the parser on real ones.
const TEXT = `Your job alert for software engineer in India
25 new jobs match your preferences.

Senior Software Engineer
Acme Labs
Bengaluru, Karnataka, India
Actively recruiting
₹30L - ₹45L/yr
View job: https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=abc%3D%3D&refId=xyz&otpToken=SECRET

---------------------------------------------------------

Backend Developer (Node.js)
Beta Payments
India (Remote)
Easy Apply
2 connections
View job: https://www.linkedin.com/comm/jobs/view/4087654321/?trackingId=def

---------------------------------------------------------

Account Executive
Gamma CRM
United States (Remote)
View job: https://www.linkedin.com/comm/jobs/view/4011111111/

---------------------------------------------------------

See all jobs: https://www.linkedin.com/comm/jobs/search/?keywords=software
Unsubscribe: https://www.linkedin.com/comm/psettings/email-unsubscribe?token=SECRET
This email was intended for Someone (Engineer)
© 2026 LinkedIn Corporation`;

const HTML = `<html><head><style>.x{}</style></head><body>
<h2>Your job alert for software engineer in India</h2>
<table><tr><td><a href="https://www.linkedin.com/comm/jobs/view/4099999999/?trk=logo"><img alt="Delta logo"></a></td>
<td><a href="https://www.linkedin.com/comm/jobs/view/4099999999/?trk=title&amp;otpToken=SECRET">Full Stack Engineer</a>
<p>Delta AI &middot; Pune, Maharashtra, India</p><p>Be an early applicant</p></td></tr>
<tr><td><a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trk=title">Senior Software Engineer</a>
<p>Acme Labs · Bengaluru, Karnataka, India</p><a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trk=cta">View job</a></td></tr></table>
<p><a href="https://www.linkedin.com/comm/psettings/email-unsubscribe">Unsubscribe</a></p>
</body></html>`;

const EMAIL = { id: "18c0ffee12345678", from: "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>", subject: "software engineer: Acme Labs and more", date: "2026-12-11T06:00:00.000Z" };

const INDIA_OWNER: EligibilityProfile = {
  residenceCountry: "IN",
  authorizedCountries: ["IN"],
  relocation: "anywhere",
  needsSponsorshipElsewhere: true,
  acceptsContractor: true,
};

describe("LinkedIn alert emails", () => {
  it("accepts only LinkedIn's job-alert senders", () => {
    expect(isLinkedInAlert(EMAIL)).toBe(true);
    expect(isLinkedInAlert({ from: "jobs-noreply@linkedin.com" })).toBe(true);
    expect(isLinkedInAlert({ from: "LinkedIn <messages-noreply@linkedin.com>" })).toBe(false);
    expect(isLinkedInAlert({ from: "Fake <jobalerts-noreply@linkedin.com.evil.test>" })).toBe(false);
  });

  it("reads job ids from LinkedIn links only", () => {
    expect(linkedinJobId("https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=x")).toBe("4012345678");
    expect(linkedinJobId("https://in.linkedin.com/jobs/view/senior-engineer-at-acme-4012345678")).toBe("4012345678");
    expect(linkedinJobId("https://www.linkedin.com/jobs/search/?currentJobId=4012345678")).toBe("4012345678");
    expect(linkedinJobId("https://evil.test/jobs/view/4012345678")).toBeNull();
    expect(linkedinJobId("https://www.linkedin.com/comm/jobs/search/?keywords=x")).toBeNull();
  });

  it("reads the plain-text part: title, company, location, pay and notes per job", () => {
    const jobs = jobsFromText(TEXT);
    expect(jobs).toEqual([
      { linkedinId: "4012345678", title: "Senior Software Engineer", company: "Acme Labs", location: "Bengaluru, Karnataka, India", pay: "₹30L - ₹45L/yr", notes: ["Actively recruiting"] },
      { linkedinId: "4087654321", title: "Backend Developer (Node.js)", company: "Beta Payments", location: "India (Remote)", notes: ["Easy Apply", "2 connections"] },
      { linkedinId: "4011111111", title: "Account Executive", company: "Gamma CRM", location: "United States (Remote)", notes: [] },
    ]);
  });

  it("treats LinkedIn's company lines as notes, not as the location (seen in real alerts, 2026-12-12)", () => {
    const text = `Schneider Electric is hiring a Product Owner - Website
Jobs you may be interested in

Product Owner - Website
Schneider Electric
Mumbai
This company is actively hiring
View job: https://www.linkedin.com/comm/jobs/view/4100000001/?trk=x

Product Manager
Fluent Health
Mumbai Metropolitan Region
View job: https://www.linkedin.com/comm/jobs/view/4100000002/?trk=x

Software Engineer
Razorpay
Bengaluru
This company is actively hiring
High response rate
3 school alumni work here
View job: https://www.linkedin.com/comm/jobs/view/4100000003/?trk=x`;
    expect(jobsFromText(text).map((j) => [j.title, j.company, j.location])).toEqual([
      ["Product Owner - Website", "Schneider Electric", "Mumbai"],
      ["Product Manager", "Fluent Health", "Mumbai Metropolitan Region"],
      ["Software Engineer", "Razorpay", "Bengaluru"],
    ]);
    expect(jobsFromText(text)[2].notes).toEqual(["This company is actively hiring", "High response rate", "3 school alumni work here"]);
  });

  it("reads the HTML part when needed, card by card", () => {
    const jobs = jobsFromHtml(HTML);
    expect(jobs.map((j) => [j.linkedinId, j.title, j.company, j.location])).toEqual([
      ["4099999999", "Full Stack Engineer", "Delta AI", "Pune, Maharashtra, India"],
      ["4012345678", "Senior Software Engineer", "Acme Labs", "Bengaluru, Karnataka, India"],
    ]);
    expect(jobs[0].notes).toEqual(["Be an early applicant"]);
  });

  it("merges both parts by job id, text first", () => {
    const { jobs, problems } = parseLinkedInAlert({ text: TEXT, html: HTML });
    expect(problems).toEqual([]);
    expect(jobs.map((j) => j.linkedinId)).toEqual(["4012345678", "4087654321", "4011111111", "4099999999"]);
    expect(parseLinkedInAlert({ text: "Hello" }).problems).toEqual(["No job found in the email"]);
  });

  it("maps a job to a clean LinkedIn link (no tracking or sign-in tokens) that dedups with pasted URLs", () => {
    const [job] = jobsFromText(TEXT);
    const n = alertJobToNormalized(job, EMAIL);
    expect(n).toMatchObject({
      source: "linkedin_email",
      externalId: "4012345678",
      sourceUrl: "https://www.linkedin.com/jobs/view/4012345678",
      metadata: { gmailMessageId: EMAIL.id, pay: "₹30L - ₹45L/yr" },
    });
    expect(JSON.stringify(n)).not.toContain("SECRET");
    expect(normalizedJobSchema.safeParse(n).success).toBe(true);
    expect(canonicalizeJobUrl(n.sourceUrl as string)).toEqual(canonicalizeJobUrl("https://in.linkedin.com/jobs/view/senior-software-engineer-at-acme-labs-4012345678?trk=x"));
  });

  it("gets eligibility right from the alert's location", () => {
    const verdict = (i: number) => {
      const p = prepareJob(normalizedJobSchema.parse(alertJobToNormalized(jobsFromText(TEXT)[i], EMAIL)));
      return classifyEligibility({ title: p.title, location: p.location ?? null, workplace_type: p.workplaceType ?? null, description: p.description ?? null, source: p.source, raw: p.raw }, INDIA_OWNER)?.verdict;
    };
    expect(["eligible", "likely"]).toContain(verdict(0)); // Bengaluru
    expect(["eligible", "likely"]).toContain(verdict(1)); // India (Remote)
    expect(verdict(2)).toBe("not_eligible"); // United States (Remote)
  });
});
