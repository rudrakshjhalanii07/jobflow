import { describe, expect, it } from "vitest";
import {
  canonicalizeJobUrl,
  jobFingerprint,
  locationKey,
  normalizeCompanyName,
  normalizeTitle,
} from "./normalize";
import { htmlToText, inferEmploymentType, inferExperience, inferWorkplaceType } from "./infer";
import { normalizedJobSchema, prepareJob } from "./schema";

describe("canonicalizeJobUrl", () => {
  it("reduces LinkedIn URLs to the job id", () => {
    const a = canonicalizeJobUrl("https://www.linkedin.com/jobs/view/senior-react-developer-at-acme-3912345678/?refId=abc&trackingId=xyz");
    const b = canonicalizeJobUrl("https://in.linkedin.com/jobs/view/3912345678");
    const c = canonicalizeJobUrl("https://www.linkedin.com/jobs/search/?currentJobId=3912345678&keywords=react");
    expect(a?.canonicalUrl).toBe("https://linkedin.com/jobs/view/3912345678");
    expect(b?.canonicalUrl).toBe(a?.canonicalUrl);
    expect(c?.canonicalUrl).toBe(a?.canonicalUrl);
    expect(a?.platformId).toBe("3912345678");
  });

  it("reduces Greenhouse, Lever and Ashby URLs", () => {
    expect(canonicalizeJobUrl("https://job-boards.greenhouse.io/Acme/jobs/4012345?gh_src=x")?.canonicalUrl).toBe(
      "https://boards.greenhouse.io/acme/jobs/4012345",
    );
    expect(
      canonicalizeJobUrl("https://jobs.lever.co/acme/0f6a1b2c-3d4e-5f60-7182-93a4b5c6d7e8/apply?lever-source=LinkedIn")
        ?.canonicalUrl,
    ).toBe("https://jobs.lever.co/acme/0f6a1b2c-3d4e-5f60-7182-93a4b5c6d7e8");
    expect(
      canonicalizeJobUrl("https://jobs.ashbyhq.com/Acme/0f6a1b2c-3d4e-5f60-7182-93a4b5c6d7e8/application")?.platform,
    ).toBe("ashby");
  });

  it("strips tracking params, fragments, www and trailing slashes", () => {
    expect(canonicalizeJobUrl("http://www.acme.com/careers/123/?utm_source=x&b=2&a=1#apply")?.canonicalUrl).toBe(
      "https://acme.com/careers/123?a=1&b=2",
    );
  });

  it("recognises gh_jid on company career sites", () => {
    expect(canonicalizeJobUrl("https://acme.com/careers?gh_jid=555")).toMatchObject({ platform: "greenhouse", platformId: "555" });
  });

  it("rejects non-http input", () => {
    expect(canonicalizeJobUrl("javascript:alert(1)")).toBeNull();
    expect(canonicalizeJobUrl("not a url")).toBeNull();
  });
});

describe("fingerprints", () => {
  it("normalises company names", () => {
    expect(normalizeCompanyName("Acme Technologies Pvt. Ltd.")).toBe(normalizeCompanyName("ACME Technologies"));
    expect(normalizeCompanyName("Stripe, Inc.")).toBe("stripe");
  });

  it("normalises titles", () => {
    expect(normalizeTitle("Sr. Full-Stack Developer (Remote)")).toBe(normalizeTitle("Senior Fullstack Developer"));
    expect(normalizeTitle("Front End Engineer - Remote")).toBe("frontend engineer");
  });

  it("normalises locations", () => {
    expect(locationKey("Bangalore")).toBe("bengaluru");
    expect(locationKey("Bengaluru, Karnataka, India")).toBe("bengaluru");
    expect(locationKey("Remote - India")).toBe("remote");
    expect(locationKey("Pune", "remote")).toBe("remote");
  });

  it("matches the same job across sources", () => {
    const a = jobFingerprint({ companyName: "Acme Inc.", title: "Sr. Backend Engineer", location: "Bangalore, India" });
    const b = jobFingerprint({ companyName: "ACME", title: "Senior Back-end Engineer", location: "Bengaluru" });
    expect(a).toBe(b);
  });

  it("separates different roles", () => {
    const a = jobFingerprint({ companyName: "Acme", title: "Backend Engineer", location: "Remote" });
    const b = jobFingerprint({ companyName: "Acme", title: "Frontend Engineer", location: "Remote" });
    expect(a).not.toBe(b);
  });
});

describe("inference", () => {
  it("reads experience ranges", () => {
    expect(inferExperience("We need 3-5 years of experience")).toEqual({ min: 3, max: 5 });
    expect(inferExperience("2+ yrs in React")).toEqual({ min: 2, max: null });
    expect(inferExperience("Minimum of 4 years")).toEqual({ min: 4, max: null });
    expect(inferExperience("Founded 25 years ago")).toBeNull();
  });

  it("reads workplace type", () => {
    expect(inferWorkplaceType("Remote, India")).toBe("remote");
    expect(inferWorkplaceType("Bengaluru", "We have remote teammates in Europe")).toBeNull();
    expect(inferWorkplaceType("Pune", "This is a hybrid role, 3 days a week in office")).toBe("hybrid");
    expect(inferWorkplaceType("Pune", "Fully on-site, 5 days a week in the office")).toBe("onsite");
  });

  it("reads employment type", () => {
    expect(inferEmploymentType("Contract React Developer")).toBe("contract");
    expect(inferEmploymentType("React Developer", "This is an independent contractor role.")).toBe("contractor");
    expect(inferEmploymentType("React Developer", "Paid monthly on a contractor basis.")).toBe("contractor");
    expect(inferEmploymentType("Software Engineering Intern")).toBe("internship");
  });

  it("turns HTML into structured text", () => {
    expect(htmlToText("<p>Requirements:</p><ul><li>React</li><li>Node &amp; SQL</li></ul>")).toBe(
      "Requirements:\n\n- React\n- Node & SQL",
    );
  });
});

describe("prepareJob", () => {
  it("validates and derives fields", () => {
    const job = normalizedJobSchema.parse({
      source: "manual",
      title: "Full Stack Developer",
      companyName: "Acme",
      sourceUrl: "https://www.linkedin.com/jobs/view/123456789/",
      location: "Remote",
      description: "Full-time role. 2-4 years of experience with React and Node.js.",
      salaryCurrency: "inr",
    });
    const p = prepareJob(job);
    expect(p.canonicalUrl).toBe("https://linkedin.com/jobs/view/123456789");
    expect(p.workplaceType).toBe("remote");
    expect(p.employmentType).toBe("full_time");
    expect(p).toMatchObject({ experienceMin: 2, experienceMax: 4, salaryCurrency: "INR" });
    expect(p.inferred.sort()).toEqual(["employmentType", "experience", "workplaceType"]);
  });

  it("keeps explicit values over inferred ones", () => {
    const p = prepareJob(
      normalizedJobSchema.parse({
        source: "manual",
        title: "Developer",
        companyName: "Acme",
        workplaceType: "onsite",
        description: "fully remote",
      }),
    );
    expect(p.workplaceType).toBe("onsite");
  });

  it("rejects malformed input", () => {
    expect(normalizedJobSchema.safeParse({ source: "manual", title: "", companyName: "Acme" }).success).toBe(false);
    expect(
      normalizedJobSchema.safeParse({ source: "manual", title: "X", companyName: "Y", sourceUrl: "javascript:alert(1)" })
        .success,
    ).toBe(false);
    expect(
      normalizedJobSchema.safeParse({ source: "manual", title: "X", companyName: "Y", salaryMin: 10, salaryMax: 5 }).success,
    ).toBe(false);
  });

  it("treats a missing description as empty, not an error", () => {
    const p = prepareJob(normalizedJobSchema.parse({ source: "manual", title: "Dev", companyName: "Acme" }));
    expect(p.description).toBeUndefined();
  });
});
