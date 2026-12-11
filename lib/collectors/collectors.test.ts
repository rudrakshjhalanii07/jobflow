import { describe, expect, it } from "vitest";
import { normalizedJobSchema, prepareJob } from "@/lib/ingestion/schema";
import { greenhouse, greenhouseBoardUrl, mapGreenhouseJob } from "./greenhouse";
import { unescapeHtml } from "./http";
import { adapterFor } from "./index";
import { lever, leverEmploymentType, leverPostingsUrl, mapLeverPosting } from "./lever";
import { CollectorError, type CollectContext } from "./types";

// Shapes taken from the live APIs (trimmed).
const GH_JOB = {
  absolute_url: "https://job-boards.greenhouse.io/acme/jobs/6231864004",
  internal_job_id: 5231382004,
  location: { name: "Hybrid - London" },
  metadata: [],
  id: 6231864004,
  updated_at: "2026-12-02T13:26:25-05:00",
  requisition_id: "R-00010",
  title: "Senior Software Engineer, Platform",
  company_name: "Acme",
  first_published: "2026-10-22T11:22:01-04:00",
  content:
    "&lt;div class=&quot;content-intro&quot;&gt;&lt;h2&gt;About Acme&lt;/h2&gt;&lt;/div&gt;&lt;p&gt;We use TypeScript, React &amp;amp; PostgreSQL.&lt;/p&gt;&lt;h3&gt;Nice to have&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;Go&lt;/li&gt;&lt;/ul&gt;",
  departments: [{ id: 1, name: "Engineering", child_ids: [], parent_id: null }],
  offices: [{ id: 2, name: "London", location: "London, UK" }],
};

const LEVER_POSTING = {
  id: "6ed76ce8-4156-4b60-b120-403538bd66cd",
  text: "Full Stack Engineer",
  hostedUrl: "https://jobs.lever.co/acme/6ed76ce8-4156-4b60-b120-403538bd66cd",
  applyUrl: "https://jobs.lever.co/acme/6ed76ce8-4156-4b60-b120-403538bd66cd/apply",
  createdAt: 1786469891368,
  country: "SG",
  workplaceType: "hybrid",
  categories: {
    commitment: "Full-time",
    location: "Singapore, Singapore",
    team: "Engineering",
    allLocations: ["Singapore, Singapore", "London, United Kingdom"],
  },
  description: "<div>We build with Next.js and Node.js.</div>",
  descriptionPlain: "We build with Next.js and Node.js.",
  lists: [
    { text: "What We Require", content: "\n<li>3+ years of TypeScript</li><li>PostgreSQL</li>" },
    { text: "Nice to have", content: "<li>Kubernetes</li>" },
  ],
  additional: "<div>Equal opportunity employer.</div>",
  additionalPlain: "Equal opportunity employer.",
  salaryRange: { currency: "USD", interval: "per-year-salary", min: 196000, max: 242000 },
};

function fakeFetch(status: number, body: unknown, seen: string[] = []): CollectContext {
  return {
    fetch: (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch,
  };
}

describe("unescapeHtml", () => {
  it("undoes one level of escaping and leaves inner entities", () => {
    expect(unescapeHtml("&lt;p class=&quot;x&quot;&gt;R&amp;amp;D &amp;nbsp;&lt;/p&gt;")).toBe('<p class="x">R&amp;D &nbsp;</p>');
  });
});

describe("Greenhouse", () => {
  it("maps a posting to a valid normalized job", () => {
    const job = mapGreenhouseJob(GH_JOB, { board: "acme" });
    expect(job).toMatchObject({
      source: "greenhouse",
      externalId: "6231864004",
      title: "Senior Software Engineer, Platform",
      companyName: "Acme",
      sourceUrl: GH_JOB.absolute_url,
      location: "Hybrid - London",
      publishedAt: "2026-10-22T11:22:01-04:00",
      metadata: { board: "acme", departments: ["Engineering"] },
    });
    expect(job.descriptionHtml).toContain("<h2>About Acme</h2>");
    expect(job.raw).not.toHaveProperty("content");

    const prepared = prepareJob(normalizedJobSchema.parse(job));
    expect(prepared.description).toContain("We use TypeScript, React & PostgreSQL.");
    expect(prepared.description).toMatch(/Nice to have\n+- Go/);
    expect(prepared.workplaceType).toBe("hybrid");
    expect(prepared.canonicalUrl).toBe("https://boards.greenhouse.io/acme/jobs/6231864004");
    expect(prepared.publishedAt?.toISOString()).toBe("2026-10-22T15:22:01.000Z");
  });

  it("prefers the configured company name", () => {
    expect(mapGreenhouseJob(GH_JOB, { board: "acme", companyName: "Acme Corp" }).companyName).toBe("Acme Corp");
  });

  it("fetches the board with content and reports unreadable postings", async () => {
    const seen: string[] = [];
    const batch = await greenhouse.collect(
      { board: "acme" },
      fakeFetch(200, { jobs: [GH_JOB, { id: 7, title: null }], meta: { total: 2 } }, seen),
    );
    // robots.txt first (once per host per process), then the board.
    expect(seen.filter((u) => !u.endsWith("/robots.txt"))).toEqual([greenhouseBoardUrl("acme")]);
    expect(greenhouseBoardUrl("acme")).toContain("content=true");
    expect(batch.jobs).toHaveLength(1);
    expect(batch.problems).toEqual([expect.stringContaining("Unreadable posting 7")]);
  });

  it("explains a missing board, HTTP errors and bad shapes", async () => {
    await expect(greenhouse.collect({ board: "nope" }, fakeFetch(404, { error: "Job not found" }))).rejects.toThrow(
      /Greenhouse board "nope" was not found/,
    );
    await expect(greenhouse.collect({ board: "acme" }, fakeFetch(503, {}))).rejects.toThrow(/HTTP 503/);
    await expect(greenhouse.collect({ board: "acme" }, fakeFetch(200, "<html>"))).rejects.toThrow(/did not answer with JSON/);
    await expect(greenhouse.collect({ board: "acme" }, fakeFetch(200, [1, 2]))).rejects.toThrow(/unexpected shape/);
  });

  it("rejects bad config before any request", async () => {
    const seen: string[] = [];
    await expect(greenhouse.collect({}, fakeFetch(200, { jobs: [] }, seen))).rejects.toBeInstanceOf(CollectorError);
    await expect(greenhouse.collect({ board: "../admin" }, fakeFetch(200, { jobs: [] }, seen))).rejects.toThrow(
      /Invalid Greenhouse config: board/,
    );
    expect(seen).toEqual([]);
  });

  it("turns network failures and timeouts into readable errors", async () => {
    const timeout: CollectContext = {
      fetch: (async () => {
        throw new DOMException("The operation timed out.", "TimeoutError");
      }) as typeof fetch,
    };
    await expect(greenhouse.collect({ board: "acme" }, timeout)).rejects.toThrow("Request to boards-api.greenhouse.io timed out");
  });
});

describe("Lever", () => {
  const config = { site: "acme", companyName: "Acme", region: "global" as const };

  it("maps a posting, joining description, lists and closing text", () => {
    const job = mapLeverPosting(LEVER_POSTING, config);
    expect(job).toMatchObject({
      source: "lever",
      externalId: LEVER_POSTING.id,
      title: "Full Stack Engineer",
      companyName: "Acme",
      sourceUrl: LEVER_POSTING.hostedUrl,
      applyUrl: LEVER_POSTING.applyUrl,
      location: "Singapore, Singapore / London, United Kingdom",
      workplaceType: "hybrid",
      employmentType: "full_time",
      salaryMin: 196000,
      salaryMax: 242000,
      salaryCurrency: "USD",
      salaryPeriod: "year",
      metadata: { site: "acme", team: "Engineering", country: "SG" },
    });
    expect(job.raw).not.toHaveProperty("descriptionPlain");
    expect(job.raw).toHaveProperty("salaryRange");

    const prepared = prepareJob(normalizedJobSchema.parse(job));
    expect(prepared.description).toContain("We build with Next.js and Node.js.");
    expect(prepared.description).toMatch(/What We Require\n+- 3\+ years of TypeScript\n- PostgreSQL/);
    expect(prepared.description).toMatch(/Nice to have\n+- Kubernetes/);
    expect(prepared.description).toContain("Equal opportunity employer.");
    expect(prepared.publishedAt?.getTime()).toBe(1786469891368);
    expect(prepared.canonicalUrl).toBe(LEVER_POSTING.hostedUrl);
  });

  it("leaves pay off when the interval has no matching period", () => {
    const job = mapLeverPosting({ ...LEVER_POSTING, salaryRange: { currency: "USD", interval: "bi-week-salary", min: 4000, max: 5000 } }, config);
    expect(job.salaryMin).toBeUndefined();
    expect(job.salaryPeriod).toBeUndefined();
  });

  it("maps unspecified workplace and missing categories to inference", () => {
    const job = mapLeverPosting({ ...LEVER_POSTING, workplaceType: "unspecified", categories: null, salaryRange: null }, config);
    expect(job.workplaceType).toBeUndefined();
    expect(job.employmentType).toBeUndefined();
    expect(job.location).toBeUndefined();
    expect(normalizedJobSchema.safeParse(job).success).toBe(true);
  });

  it("reads Lever's commitment labels", () => {
    expect(leverEmploymentType("Full-time")).toBe("full_time");
    expect(leverEmploymentType("Internship/Co-op")).toBe("internship");
    expect(leverEmploymentType("Fixed-Term")).toBe("temporary");
    expect(leverEmploymentType("Contract")).toBe("contract");
    expect(leverEmploymentType("Contractor")).toBe("contractor");
    expect(leverEmploymentType("Part Time")).toBe("part_time");
    expect(leverEmploymentType("Scholarship")).toBeUndefined();
    expect(leverEmploymentType(null)).toBeUndefined();
  });

  it("uses the EU instance when asked", () => {
    expect(leverPostingsUrl({ site: "acme", region: "global" })).toBe("https://api.lever.co/v0/postings/acme?mode=json");
    expect(leverPostingsUrl({ site: "acme", region: "eu" })).toBe("https://api.eu.lever.co/v0/postings/acme?mode=json");
  });

  it("requires a company name and explains a missing site", async () => {
    await expect(lever.collect({ site: "acme" }, fakeFetch(200, []))).rejects.toThrow(/companyName/);
    await expect(lever.collect({ site: "nope", companyName: "Nope" }, fakeFetch(404, { ok: false }))).rejects.toThrow(
      /Lever site "nope" was not found.*region/,
    );
    await expect(lever.collect(config, fakeFetch(200, { ok: true }))).rejects.toThrow(/unexpected shape/);
  });

  it("collects every posting and reports unreadable ones", async () => {
    const batch = await lever.collect(config, fakeFetch(200, [LEVER_POSTING, { id: "x" }]));
    expect(batch.jobs.map((j) => j.externalId)).toEqual([LEVER_POSTING.id]);
    expect(batch.problems).toEqual([expect.stringContaining("Unreadable posting x")]);
  });
});

describe("adapterFor", () => {
  it("knows Greenhouse, Lever, Ashby and HN only", () => {
    expect(adapterFor("greenhouse")?.type).toBe("greenhouse");
    expect(adapterFor("lever")?.type).toBe("lever");
    expect(adapterFor("ashby")?.type).toBe("ashby");
    expect(adapterFor("hn")?.type).toBe("hn");
    expect(adapterFor("remotive")).toBeNull();
    expect(adapterFor("toString")).toBeNull();
  });
});
