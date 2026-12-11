import { beforeEach, describe, expect, it } from "vitest";
import { classifyEligibility, type EligibilityProfile } from "@/lib/eligibility/classify";
import { normalizedJobSchema, prepareJob } from "@/lib/ingestion/schema";
import { canonicalizeJobUrl } from "@/lib/ingestion/normalize";
import { atsFromUrl, boardConfig, boardKey, boardUrl, parseBoardKey } from "@/lib/discovery/ats";
import { atsPostingFromUrl, checkHnJob, type LinkCheckContext } from "@/lib/discovery/link-check";
import { clearApiRobotsCache, newWebContext } from "@/lib/discovery/web";
import { boardKey as closingKey } from "./closing";
import { getJson } from "./http";
import { adapterFor } from "./index";
import { CollectorError } from "./types";
import { mapWorkableJob, mergeByShortcode, workable, workableBoardUrl, type WorkableJob } from "./workable";

// Shapes as apply.workable.com answered on 2026-12-11 (descriptions shortened).
const BDR_US: WorkableJob = {
  title: "Business Development Representative",
  shortcode: "3D95DBE961",
  employment_type: "Full-time",
  telecommuting: true,
  department: "Sales",
  url: "https://apply.workable.com/j/3D95DBE961",
  shortlink: "https://apply.workable.com/j/3D95DBE961",
  application_url: "https://apply.workable.com/j/3D95DBE961/apply",
  published_on: "2025-09-02",
  created_at: "2025-09-02",
  country: "United States",
  city: "",
  state: "",
  locations: [{ country: "United States", countryCode: "US", city: "", region: null }],
  description: "<p>Sell.</p>",
};
const BDR_CA: WorkableJob = { ...BDR_US, country: "Canada", locations: [{ country: "Canada", countryCode: "CA", city: "", region: null }] };
const ENGINEER_LONDON: WorkableJob = {
  title: "Senior Software Engineer",
  shortcode: "8A6C9F2B1E",
  employment_type: "",
  telecommuting: false,
  department: "Engineering",
  url: "https://apply.workable.com/j/8A6C9F2B1E",
  application_url: "https://apply.workable.com/j/8A6C9F2B1E/apply",
  published_on: "2026-11-20",
  country: "United Kingdom",
  city: "London",
  state: "England",
  locations: [{ country: "United Kingdom", countryCode: "GB", city: "London", region: "England" }],
  description: "<p>We build with Python and TypeScript.</p>",
};
const REMOTE_WORLDWIDE: WorkableJob = {
  ...ENGINEER_LONDON,
  title: "Backend Engineer (Remote)",
  shortcode: "C0FFEE1234",
  telecommuting: true,
  country: "",
  city: "",
  locations: [],
  description: "<p>Fully remote, work from anywhere in the world. We hire globally as contractors via Deel.</p>",
};

const INDIA_OWNER: EligibilityProfile = {
  residenceCountry: "IN",
  authorizedCountries: ["IN"],
  relocation: "anywhere",
  needsSponsorshipElsewhere: true,
  acceptsContractor: true,
};

function routes(map: Record<string, { status?: number; body?: unknown; headers?: Record<string, string> }>, seen: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    const r = map[url];
    if (!r) return new Response("", { status: 404 });
    return new Response(r.body === undefined ? "" : JSON.stringify(r.body), {
      status: r.status ?? 200,
      headers: { "content-type": "application/json", ...(r.headers ?? {}) },
    });
  }) as typeof fetch;
}

beforeEach(() => clearApiRobotsCache());

describe("Workable adapter", () => {
  it("is registered", () => {
    expect(adapterFor("workable")).toBe(workable);
  });

  it("merges a job listed once per location into one job", () => {
    const merged = mergeByShortcode([BDR_US, BDR_CA, ENGINEER_LONDON]);
    expect(merged).toHaveLength(2);
    expect(merged[0].locations?.map((l) => l.countryCode)).toEqual(["US", "CA"]);
  });

  it("maps a posting to the normalized job, keeping Workable's own links", () => {
    const job = mapWorkableJob(mergeByShortcode([BDR_US, BDR_CA])[0], { account: "sumble-inc" }, "Sumble Inc");
    expect(job).toMatchObject({
      source: "workable",
      externalId: "3D95DBE961",
      companyName: "Sumble Inc",
      sourceUrl: "https://apply.workable.com/j/3D95DBE961",
      applyUrl: "https://apply.workable.com/j/3D95DBE961/apply",
      location: "Remote (United States) / Remote (Canada)",
      workplaceType: "remote",
      employmentType: "full_time",
      publishedAt: "2025-09-02T00:00:00Z",
      metadata: { account: "sumble-inc", department: "Sales", countries: ["US", "CA"] },
    });
    expect((job.raw as Record<string, unknown>).description).toBeUndefined();
    expect(normalizedJobSchema.safeParse(job).success).toBe(true);
    const onsite = mapWorkableJob(ENGINEER_LONDON, { account: "polaron", companyName: "Polaron" });
    expect(onsite).toMatchObject({ location: "London, England, United Kingdom", workplaceType: undefined, employmentType: undefined, companyName: "Polaron" });
  });

  it("gets eligibility right for someone in India", () => {
    const verdict = (j: WorkableJob) => {
      const prepared = prepareJob(normalizedJobSchema.parse(mapWorkableJob(j, { account: "x", companyName: "X" })));
      return classifyEligibility(
        { source: "workable", title: prepared.title, location: prepared.location ?? null, workplace_type: prepared.workplaceType ?? null, description: prepared.description ?? null, raw: prepared.raw } as never,
        INDIA_OWNER,
      );
    };
    // US/Canada-only remote: not open to someone in India.
    expect(verdict(mergeByShortcode([BDR_US, BDR_CA])[0])?.verdict).toBe("not_eligible");
    // On-site London, nothing about visas: the abroad route at best, never the default view.
    expect(verdict(ENGINEER_LONDON)?.route).not.toBe("remote");
    // Remote anywhere, contractors worldwide: open.
    expect(["eligible", "likely"]).toContain(verdict(REMOTE_WORLDWIDE)?.verdict);
  });

  it("fetches one account with descriptions and reports unreadable postings", async () => {
    const seen: string[] = [];
    const f = routes({ [workableBoardUrl("sumble-inc")]: { body: { name: "Sumble Inc", jobs: [BDR_US, BDR_CA, { title: "No code" }] } } }, seen);
    const batch = await workable.collect({ account: "sumble-inc" }, { fetch: f });
    expect(seen.filter((u) => !u.endsWith("/robots.txt"))).toEqual(["https://apply.workable.com/api/v1/widget/accounts/sumble-inc?details=true"]);
    expect(batch.jobs).toHaveLength(1);
    expect(batch.boardName).toBe("Sumble Inc");
    expect(batch.problems).toEqual([expect.stringContaining("Unreadable posting (no shortcode)")]);
  });

  it("explains a missing account and a bad config", async () => {
    await expect(workable.collect({ account: "nope" }, { fetch: routes({}) })).rejects.toThrow(/Workable account "nope" was not found/);
    await expect(workable.collect({}, { fetch: routes({}) })).rejects.toBeInstanceOf(CollectorError);
    await expect(workable.collect({ account: "../x" }, { fetch: routes({}) })).rejects.toThrow(/Invalid Workable config/);
  });
});

describe("retries (every adapter)", () => {
  it("retries 429 and 503 twice, then reports the last failure", async () => {
    const seen: string[] = [];
    let calls = 0;
    const f = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      if (String(input).endsWith("/robots.txt")) return new Response("", { status: 404 });
      calls++;
      return calls < 3 ? new Response("", { status: calls === 1 ? 429 : 503 }) : new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
    await expect(getJson("https://api.example.test/x", { fetch: f, retryDelaysMs: [0, 0] }, "nf")).resolves.toEqual({ ok: true });
    expect(calls).toBe(3);

    let failing = 0;
    const down = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/robots.txt")) return new Response("", { status: 404 });
      failing++;
      return new Response("", { status: 503 });
    }) as typeof fetch;
    await expect(getJson("https://api.example2.test/x", { fetch: down, retryDelaysMs: [0, 0] }, "nf")).rejects.toThrow(/HTTP 503/);
    expect(failing).toBe(3);
  });

  it("does not retry a 404 or wait out a long Retry-After", async () => {
    let n = 0;
    const f = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/robots.txt")) return new Response("", { status: 404 });
      n++;
      return new Response("", { status: n === 1 ? 429 : 404, headers: { "retry-after": "3600" } });
    }) as typeof fetch;
    await expect(getJson("https://api.example3.test/x", { fetch: f, retryDelaysMs: [0, 0] }, "gone")).rejects.toThrow(/HTTP 429/);
    expect(n).toBe(1);
  });
});

describe("Workable URLs", () => {
  it("recognises boards, postings, the widget and documented APIs, and legacy subdomains", () => {
    expect(atsFromUrl("https://apply.workable.com/polaron/")).toEqual({ type: "workable", slug: "polaron" });
    expect(atsFromUrl("https://apply.workable.com/stride-health-1/j/1A2B3C4D5E/")).toEqual({ type: "workable", slug: "stride-health-1" });
    expect(atsFromUrl("https://apply.workable.com/api/v1/widget/accounts/sumble-inc?details=true")).toEqual({ type: "workable", slug: "sumble-inc" });
    expect(atsFromUrl("https://www.workable.com/api/accounts/sumble-inc?details=true")).toEqual({ type: "workable", slug: "sumble-inc" });
    expect(atsFromUrl("https://sumble-inc.workable.com/")).toEqual({ type: "workable", slug: "sumble-inc" });
  });

  it("ignores Workable's own pages and account-less posting links", () => {
    expect(atsFromUrl("https://apply.workable.com/j/3D95DBE961")).toBeNull();
    expect(atsFromUrl("https://jobs.workable.com/view/abc")).toBeNull();
    expect(atsFromUrl("https://www.workable.com/pricing")).toBeNull();
    expect(atsFromUrl("https://help.workable.com/hc/en-us")).toBeNull();
  });

  it("builds keys, board pages and configs", () => {
    const ref = { type: "workable" as const, slug: "sumble-inc" };
    expect(boardKey(ref)).toBe("workable:sumble-inc");
    expect(parseBoardKey("workable:sumble-inc")).toEqual(ref);
    expect(boardUrl(ref)).toBe("https://apply.workable.com/sumble-inc/");
    expect(boardConfig(ref, "Sumble")).toEqual({ account: "sumble-inc", companyName: "Sumble" });
    expect(closingKey("workable", { account: "sumble-inc" })).toEqual({ field: "account", value: "sumble-inc" });
  });

  it("gives postings one canonical URL for dedup across sources", () => {
    const a = canonicalizeJobUrl("https://apply.workable.com/sumble-inc/j/3d95dbe961/apply?utm_source=hn");
    const b = canonicalizeJobUrl("https://apply.workable.com/j/3D95DBE961");
    expect(a).toEqual({ canonicalUrl: "https://apply.workable.com/j/3D95DBE961", platform: "workable", platformId: "3D95DBE961" });
    expect(b).toEqual(a);
  });
});

describe("Workable in the HN link check", () => {
  it("reads a posting link and closes a job whose posting left the board", async () => {
    expect(atsPostingFromUrl("https://apply.workable.com/polaron/j/8A6C9F2B1E/")).toEqual({ type: "workable", slug: "polaron", id: "8A6C9F2B1E" });
    const f = routes({
      "https://hacker-news.firebaseio.com/v0/item/1.json": { body: { id: 1, text: "Polaron | Engineer" } },
      "https://apply.workable.com/api/v1/widget/accounts/polaron": { body: { name: "Polaron", jobs: [{ shortcode: "OTHER12345" }] } },
    });
    const ctx: LinkCheckContext = { fetch: f, web: newWebContext(f), timeoutMs: 5_000, ashbyBoards: new Map() };
    const r = await checkHnJob({ external_id: "1", apply_url: "https://apply.workable.com/polaron/j/8A6C9F2B1E/" }, ctx);
    expect(r.result.verdict).toBe("closed");
  });
});
