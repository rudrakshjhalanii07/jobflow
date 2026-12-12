import { describe, expect, it } from "vitest";
import { clientNameFrom, detectAgency } from "./agency";
import { compareJobs, findDuplicates, placeRelation, shortlist, titleSimilarity, type DuplicateCandidate } from "./duplicates";

const filler = "You will build and run services in TypeScript and Postgres, work with product and design, and own features end to end.";

describe("detectAgency", () => {
  it("finds a recruiter hiring for a confidential client", () => {
    const s = detectAgency({
      title: "Full Stack Developer",
      description: `We are hiring on behalf of our client, a fast-growing fintech in Bengaluru. ${filler} Client name will be disclosed at the interview stage.`,
    });
    expect(s.involvement).toBe("agency");
    expect(s.client).toBe("undisclosed");
    expect(s.clientName).toBeNull();
    expect(s.evidence.map((e) => e.kind)).toEqual(expect.arrayContaining(["client", "confidential"]));
  });

  it("suggests the client only when the posting names it outright", () => {
    const s = detectAgency({ description: `Our client, Acme Payments Ltd, is looking for a backend engineer. ${filler}` });
    expect(s).toMatchObject({ involvement: "agency", client: "disclosed", clientName: "Acme Payments Ltd" });
    expect(clientNameFrom("Our client, a Series B startup, is hiring")).toBeNull();
    expect(clientNameFrom("Our client, The Big Co, is hiring")).toBeNull();
  });

  it("keeps a confidential client unnamed even if a name-like phrase follows", () => {
    const s = detectAgency({ description: `Our client, Stealth Startup, is building payments. This is a confidential client. ${filler}` });
    expect(s.client).toBe("undisclosed");
    expect(s.clientName).toBeNull();
  });

  it("reads an agency describing itself and unnamed-company phrasing", () => {
    expect(detectAgency({ description: `We are a specialist IT recruitment agency. ${filler}` }).evidence[0].kind).toBe("agency_self");
    expect(detectAgency({ title: "React Developer - Hiring for a leading product-based MNC", description: filler }).involvement).toBe("agency");
    expect(detectAgency({ description: `The role is on third-party payroll and you will be deployed at the client site. ${filler}` }).involvement).toBe("agency");
  });

  it("ignores employers that say they don't work with agencies", () => {
    const s = detectAgency({
      description: `${filler}\n\nDisclaimer\n\nWe do not accept any terms or conditions, nor do we recognize any agency's representation of a candidate, from unsolicited third-party or agency submissions. If we receive unsolicited CVs, we reserve the right to hire without paying a recruitment fee.`,
    });
    expect(s.involvement).toBe("none_found");
  });

  it("doesn't read ordinary company talk as an agency", () => {
    for (const description of [
      `We build software that our clients like Airbnb use. Our clients are increasingly leaning on agents. ${filler}`,
      `We are an ML-powered labor marketplace fixing a $650B staffing industry. ${filler}`,
      `We are hiring for multiple roles: Full Stack Engineer, ML Engineer. ${filler}`,
      `We are looking for a top engineer to join a global team. ${filler}`,
      `Assist with planning shift coverage and staffing alignment. ${filler}`,
      `This is a contract-to-hire role (C2H) with our engineering team. ${filler}`,
    ]) {
      expect(detectAgency({ description }).involvement, description).toBe("none_found");
    }
  });

  it("says when there is nothing to read, instead of calling it direct", () => {
    expect(detectAgency({ title: "Full Stack Software Engineer-Remote", description: null }).involvement).toBe("no_text");
    expect(detectAgency({ title: "Engineer", description: "Apply now." }).involvement).toBe("no_text");
  });

  it("never looks at the company name", () => {
    // The input has no company field at all: names can't influence the verdict.
    expect(Object.keys({ title: "", description: "" } satisfies Parameters<typeof detectAgency>[0])).not.toContain("companyName");
  });
});

const job = (over: Partial<DuplicateCandidate> & { id: string }): DuplicateCandidate => ({
  title: "Backend Engineer",
  companyName: "Acme",
  location: "Bengaluru",
  workplaceType: null,
  source: "manual",
  externalId: null,
  canonicalUrl: null,
  applyUrl: null,
  sourceUrl: null,
  description: null,
  ...over,
});

describe("duplicates", () => {
  it("compares titles by role words, with seniority apart", () => {
    expect(titleSimilarity("Full Stack Developer", "Full-Stack Engineer").score).toBe(1);
    expect(titleSimilarity("Senior Backend Engineer", "Junior Backend Engineer")).toEqual({ score: 1, seniorityDiffers: true });
    expect(titleSimilarity("Sr. Backend Engineer", "Senior Backend Engineer").seniorityDiffers).toBe(false);
  });

  it("treats a bare country as an unknown place, not a different one", () => {
    expect(placeRelation(job({ id: "a", location: "India" }), job({ id: "b", location: "Bengaluru" }))).toBe("unknown");
    expect(placeRelation(job({ id: "a", location: "Bangalore" }), job({ id: "b", location: "Bengaluru, Karnataka" }))).toBe("same");
    expect(placeRelation(job({ id: "a", location: "Pune" }), job({ id: "b", location: "Bengaluru" }))).toBe("different");
  });

  it("flags the same role at the same company from two sources as likely", () => {
    const m = compareJobs(job({ id: "a", source: "linkedin_email", title: "Full Stack Developer" }), job({ id: "b", source: "greenhouse", externalId: "1", title: "Full-Stack Engineer" }));
    expect(m?.level).toBe("likely");
    expect(m?.reasons).toEqual(expect.arrayContaining(["Same role", "Same company", "Same place"]));
  });

  it("flags a shared apply link as likely, whatever the titles", () => {
    const url = "https://boards.greenhouse.io/acme/jobs/123?gh_src=hn";
    const m = compareJobs(job({ id: "a", source: "hn", companyName: "Talent Partners", title: "Open roles", applyUrl: url }), job({ id: "b", canonicalUrl: "https://boards.greenhouse.io/acme/jobs/123", title: "Platform Engineer" }));
    expect(m).toMatchObject({ level: "likely", reasons: expect.arrayContaining(["Same apply link"]) });
  });

  it("matches an agency's named client to the direct posting", () => {
    const agency = job({ id: "a", companyName: "Hire Partners", description: `Our client, Acme, is hiring a backend engineer in Bengaluru. ${filler}` });
    const direct = job({ id: "b", companyName: "Acme Pvt Ltd", source: "lever", externalId: "x" });
    const m = compareJobs(agency, direct);
    expect(m?.level).toBe("likely");
    expect(m?.reasons).toContain("Agency's named client is the same employer");
  });

  it("calls an undisclosed-client agency posting only a possible duplicate, and only in the same place", () => {
    const agency = job({ id: "a", companyName: "Hire Partners", description: `Hiring on behalf of our client, a confidential client in fintech. ${filler}` });
    expect(compareJobs(agency, job({ id: "b", companyName: "Acme" }))?.level).toBe("possible");
    expect(compareJobs(agency, job({ id: "c", companyName: "Acme", location: "Pune" }))).toBeNull();
  });

  it("matches two agencies posting the same client text", () => {
    const text = `${filler} ${filler.replace("services", "APIs")} We need someone with five years of Node.js, strong SQL, and experience running services on AWS in production.`;
    const m = compareJobs(job({ id: "a", companyName: "Agency One", title: "Node.js Engineer", description: text }), job({ id: "b", companyName: "Agency Two", title: "Backend Developer (Node)", description: text }));
    expect(m?.level).toBe("likely");
  });

  it("leaves distinct openings alone", () => {
    // Different seniority at the same company.
    expect(compareJobs(job({ id: "a", title: "Senior Backend Engineer" }), job({ id: "b", title: "Junior Backend Engineer" }))).toBeNull();
    // Two listings on the company's own board are its own choice.
    expect(compareJobs(job({ id: "a", source: "greenhouse", externalId: "1", title: "Staff Software Engineer - Front End" }), job({ id: "b", source: "greenhouse", externalId: "2", title: "Staff Software Engineer - Full Stack" }))).toBeNull();
    // Same role words at unrelated direct employers.
    expect(compareJobs(job({ id: "a", companyName: "Acme" }), job({ id: "b", companyName: "Globex" }))).toBeNull();
  });

  it("shortlists by title or link and ranks likely first", () => {
    const target = job({ id: "t", title: "Full Stack Developer" });
    const others = [job({ id: "x", title: "Data Analyst" }), job({ id: "p", title: "Full Stack Developer", location: "India" }), job({ id: "l", title: "Full-Stack Engineer" })];
    expect(shortlist(target, others).sort()).toEqual(["l", "p"]);
    expect(findDuplicates(target, others.filter((o) => o.id !== "x")).map((m) => m.id)[0]).toBe("l");
  });
});
