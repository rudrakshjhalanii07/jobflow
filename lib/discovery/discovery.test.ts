import { describe, expect, it } from "vitest";
import { ashby, mapAshbyJob, type AshbyJob } from "@/lib/collectors/ashby";
import { nextCadence } from "@/lib/collectors/cadence";
import { boardKey as closingBoardKey, closingCutoff, SKEW_MARGIN_MS } from "@/lib/collectors/closing";
import { mapGreenhouseJob, type GreenhouseJob } from "@/lib/collectors/greenhouse";
import { mapLeverPosting, type LeverPosting } from "@/lib/collectors/lever";
import type { CollectContext } from "@/lib/collectors/types";
import { classifyEligibility, type EligibilityProfile } from "@/lib/eligibility/classify";
import { buildDictionary, classify, DEFAULT_MATCH_SETTINGS, type ProfileTech } from "@/lib/matching/classify";
import { detectTechnologies } from "@/lib/matching/extract";
import type { Matcher } from "@/lib/matching/service";
import { normalizedJobSchema, prepareJob } from "@/lib/ingestion/schema";
import { atsFromUrl, atsRefsInHtml, boardKey, namesMatch, parseBoardKey, slugGuesses } from "./ats";
import { careersLinks, sameSite } from "./careers";
import { cleanCompanyName, parseJobStory, parseWhoIsHiring, postToJob, postToLead, type HnPost } from "./hn";
import { mergeLeads } from "./resolve";
import { screenJob, screenKey } from "./screen";
import { decide, nameSignal, ownershipSignal } from "./verify";
import { parseRobots, robotsAllows } from "./web";

// ---------------------------------------------------------------------------
// ATS links
// ---------------------------------------------------------------------------

describe("atsFromUrl", () => {
  it("reads boards, postings, embeds and API URLs", () => {
    expect(atsFromUrl("https://job-boards.greenhouse.io/vercel/jobs/123")).toEqual({ type: "greenhouse", slug: "vercel" });
    expect(atsFromUrl("https://boards.greenhouse.io/embed/job_board?for=acme&b=x")).toEqual({ type: "greenhouse", slug: "acme" });
    expect(atsFromUrl("https://boards-api.greenhouse.io/v1/boards/acme/jobs")).toEqual({ type: "greenhouse", slug: "acme" });
    expect(atsFromUrl("https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply")).toEqual({ type: "lever", slug: "palantir" });
    expect(atsFromUrl("https://jobs.eu.lever.co/acme")).toEqual({ type: "lever", slug: "acme", region: "eu" });
    expect(atsFromUrl("https://jobs.ashbyhq.com/zeit-ai/92c655b7-3369-4a8d-8bff-07c53beda593")).toEqual({ type: "ashby", slug: "zeit-ai" });
    expect(atsFromUrl("https://api.ashbyhq.com/posting-api/job-board/ramp")).toEqual({ type: "ashby", slug: "ramp" });
  });

  it("ignores ATS pages that are not a company board, and other sites", () => {
    expect(atsFromUrl("https://boards.greenhouse.io/embed/job_board")).toBeNull();
    expect(atsFromUrl("https://jobs.ashbyhq.com/")).toBeNull();
    expect(atsFromUrl("https://www.greenhouse.io/careers")).toBeNull();
    expect(atsFromUrl("https://acme.com/careers")).toBeNull();
    expect(atsFromUrl("not a url")).toBeNull();
  });

  it("round-trips board keys", () => {
    for (const ref of [{ type: "greenhouse", slug: "vercel" }, { type: "lever", slug: "acme", region: "eu" }, { type: "ashby", slug: "ramp" }] as const) {
      expect(parseBoardKey(boardKey(ref))).toEqual(ref);
    }
    expect(boardKey({ type: "ashby", slug: "Pear-VC" })).toBe("ashby:pear-vc");
  });
});

describe("atsRefsInHtml", () => {
  it("finds escaped links (HN) and script embeds (careers pages)", () => {
    const hn = 'Apply: <a href="https:&#x2F;&#x2F;jobs.ashbyhq.com&#x2F;mastra&#x2F;abc-123" rel="nofollow">https:&#x2F;&#x2F;jobs.ashbyhq.com&#x2F;mastra&#x2F;abc...</a>';
    expect(atsRefsInHtml(hn)).toEqual([{ type: "ashby", slug: "mastra" }]);
    const page = `<div id="grnhse_app"></div><script src="https://boards.greenhouse.io/embed/job_board/js?for=acmeco"></script>
      <a href="/careers">Careers</a><a href="https://jobs.lever.co/acme">All jobs</a>`;
    expect(atsRefsInHtml(page, "https://acme.com/").map(boardKey).sort()).toEqual(["greenhouse:acmeco", "lever:acme"]);
  });
});

describe("namesMatch", () => {
  it("matches names and slugs after removing legal suffixes and punctuation", () => {
    expect(namesMatch("Oscilar.com", "oscilar")).toBe(true);
    expect(namesMatch("N26 SE", "n26")).toBe(true);
    expect(namesMatch("Acme, Inc.", "acmehq")).toBe(true);
    expect(namesMatch("Zeit AI", "zeit-ai")).toBe(true);
  });
  it("does not match unrelated names or very short fragments", () => {
    expect(namesMatch("Phaselaw", "Pear-VC")).toBe(false);
    expect(namesMatch("Box", "dropbox")).toBe(false);
  });
  it("guesses a few slugs from name and domain", () => {
    expect(slugGuesses("We The Flywheel", "theflywheel.com")).toEqual(["wetheflywheel", "we-the-flywheel", "theflywheel"]);
  });
});

// ---------------------------------------------------------------------------
// HN posts
// ---------------------------------------------------------------------------

const post = (html: string, extra: Partial<HnPost> = {}): HnPost => ({
  id: 50716700,
  author: "someone",
  createdAt: "2026-12-01T16:05:00.000Z",
  html,
  kind: "whoishiring",
  ...extra,
});

describe("parseWhoIsHiring", () => {
  it("reads company, role, location and links from the header convention", () => {
    const p = parseWhoIsHiring(
      post(
        'Mastra YC&#x27;25| AI Engineer | REMOTE (AMER or EMEA time zones) | Full-time Mastra is the open-source TypeScript framework, <a href="https:&#x2F;&#x2F;github.com&#x2F;mastra-ai&#x2F;mastra" rel="nofollow">gh</a><p>Apply at <a href="https:&#x2F;&#x2F;jobs.ashbyhq.com&#x2F;mastra" rel="nofollow">x</a> or jobs@mastra.ai',
      ),
    )!;
    expect(p.company).toBe("Mastra");
    expect(p.title).toBe("AI Engineer");
    expect(p.location).toBe("REMOTE (AMER or EMEA time zones)");
    expect(p.workplaceType).toBe("remote");
    expect(p.ats).toEqual([{ type: "ashby", slug: "mastra" }]);
    expect(p.website).toBeUndefined(); // GitHub is not the company's site
    expect(p.emails).toEqual(["jobs@mastra.ai"]);
  });

  it("handles location before role, and a company site", () => {
    const p = parseWhoIsHiring(
      post('Enthought | Tokyo, Japan | Senior Infrastructure Engineer | Salary: ¥10M | Full-time | HYBRID | <a href="https:&#x2F;&#x2F;careers.enthought.com&#x2F;jobs&#x2F;x?utm_source=hn">link</a><p>About'),
    )!;
    expect(p.company).toBe("Enthought");
    expect(p.title).toBe("Senior Infrastructure Engineer");
    expect(p.location).toContain("Tokyo, Japan");
    expect(p.website).toBe("https://careers.enthought.com/jobs/x?utm_source=hn");
  });

  it("strips 'is hiring' and markdown from the company name", () => {
    expect(cleanCompanyName("*Thinkwell Is Hiring: AI Engineers, Full-Stack Developers")).toBe("Thinkwell");
    expect(cleanCompanyName("Shepherd (Series B)")).toBe("Shepherd");
  });

  it("skips posts outside the format", () => {
    expect(parseWhoIsHiring(post("Great thread, thanks!<p>More text"))).toBeNull();
  });

  it("makes a job pointing at the HN post and a lead vouched for by the company", () => {
    const p = parseWhoIsHiring(post('Acme | Backend Engineer | Remote (India) | <a href="https:&#x2F;&#x2F;acme.dev&#x2F;careers">c</a><p>We use Go.'))!;
    const job = postToJob(post(""), p);
    expect(job).toMatchObject({ source: "hn", externalId: "50716700", sourceUrl: "https://news.ycombinator.com/item?id=50716700", applyUrl: "https://acme.dev/careers", companyWebsite: "https://acme.dev" });
    expect(normalizedJobSchema.safeParse(job).success).toBe(true);
    expect(postToLead(post(""), p)).toMatchObject({ name: "Acme", website: "https://acme.dev", postedByCompany: true, contacts: { author: "someone" } });
  });
});

describe("parseJobStory", () => {
  it("reads YC job stories", () => {
    const p = parseJobStory(
      post("", { kind: "job_story", title: "Zeit AI (YC S24) is hiring a product engineer (London)", url: "https://jobs.ashbyhq.com/zeit-ai/92c655b7-3369-4a8d-8bff-07c53beda593" }),
    )!;
    expect(p).toMatchObject({ company: "Zeit AI", title: "product engineer", location: "London" });
    expect(p.ats).toEqual([{ type: "ashby", slug: "zeit-ai" }]);
  });
});

describe("mergeLeads", () => {
  it("merges two posts by the same company", () => {
    const a = { name: "Acme Inc", ats: [{ type: "ashby" as const, slug: "acme" }], evidenceUrl: "u1", source: "hn" as const, postedByCompany: true, contacts: { emails: ["a@acme.com"] } };
    const b = { ...a, name: "Acme", website: "https://acme.com", ats: [{ type: "lever" as const, slug: "acme" }], contacts: { emails: ["b@acme.com"] } };
    const [m] = mergeLeads([a, b]);
    expect(m.ats.map(boardKey)).toEqual(["ashby:acme", "lever:acme"]);
    expect(m.website).toBe("https://acme.com");
    expect(m.contacts.emails).toEqual(["a@acme.com", "b@acme.com"]);
  });
});

// ---------------------------------------------------------------------------
// Careers pages and robots.txt
// ---------------------------------------------------------------------------

describe("robots.txt", () => {
  const rules = parseRobots("User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /admin\nDisallow: /*.pdf$\nAllow: /admin/careers\n");
  it("uses the * group and longest-match precedence", () => {
    expect(robotsAllows(rules, "/")).toBe(true);
    expect(robotsAllows(rules, "/careers")).toBe(true);
    expect(robotsAllows(rules, "/admin/settings")).toBe(false);
    expect(robotsAllows(rules, "/admin/careers")).toBe(true);
    expect(robotsAllows(rules, "/files/a.pdf")).toBe(false);
  });
  it("honours a group naming JobFlow", () => {
    expect(robotsAllows(parseRobots("User-agent: JobFlow\nDisallow: /\n"), "/careers")).toBe(false);
    expect(robotsAllows(parseRobots("User-agent: *\nDisallow:\n"), "/careers")).toBe(true);
  });
});

describe("careersLinks", () => {
  it("ranks careers links on the same site and ignores others", () => {
    const html = `<a href="/about">About</a><a href="/company/careers">Careers</a><a href="https://careers.acme.com/">Join us</a>
      <a href="https://other.com/jobs">Jobs elsewhere</a><a href="https://jobs.ashbyhq.com/acme">Open roles</a>`;
    const links = careersLinks(html, "https://www.acme.com/");
    expect(links).toContain("https://www.acme.com/company/careers");
    expect(links).toContain("https://careers.acme.com/");
    expect(links).toContain("https://jobs.ashbyhq.com/acme");
    expect(links).not.toContain("https://other.com/jobs");
    expect(links).not.toContain("https://www.acme.com/about");
    expect(sameSite("https://careers.acme.com/x", "https://www.acme.com/")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Activation policy
// ---------------------------------------------------------------------------

describe("decide (activation policy)", () => {
  const own = "Linked from the company's own site";
  const name = "Board matches";
  it("activates only with two identity signals and one relevant, open posting", () => {
    expect(decide({ live: true, ownership: own, name, strong: 1 }).decision).toBe("active");
  });
  it("keeps a confirmed board with nothing relevant and open dormant", () => {
    expect(decide({ live: true, ownership: own, name, strong: 0 }).decision).toBe("dormant");
  });
  it("sends single-signal boards with a good posting to review, and drops the rest", () => {
    expect(decide({ live: true, ownership: null, name, strong: 3 }).decision).toBe("review");
    expect(decide({ live: true, ownership: own, name: null, strong: 3 }).decision).toBe("review");
    expect(decide({ live: true, ownership: null, name, strong: 0 }).decision).toBe("discard");
  });
  it("never keeps a board without live postings", () => {
    expect(decide({ live: false, ownership: own, name, strong: 0 }).decision).toBe("discard");
  });
  it("derives the signals from how the board was found", () => {
    expect(ownershipSignal({ method: "slug_guess", url: null })).toBeNull();
    expect(ownershipSignal({ method: "hn_post", url: "u", postedByCompany: true })).toMatch(/own hiring post/);
    expect(nameSignal("Phaselaw", { type: "ashby", slug: "Pear-VC" }, null)).toBeNull();
    expect(nameSignal("Acme", { type: "greenhouse", slug: "acmeco" }, "Acme")).toMatch(/Board name/);
    expect(nameSignal("Distru", { type: "lever", slug: "distru" }, null)).toMatch(/matches/);
  });
});

// ---------------------------------------------------------------------------
// Ashby
// ---------------------------------------------------------------------------

// Shape from the live API (Ramp, trimmed).
const ASHBY_JOB: AshbyJob = {
  id: "34413f8d-26bf-4bbc-8ade-eb309a0e2245",
  title: " Software Engineer, Security, Cloud",
  department: "Engineering",
  team: "Backend",
  employmentType: "FullTime",
  location: "New York, NY (HQ)",
  secondaryLocations: [
    { location: "Remote (Canada)", address: { postalAddress: { addressCountry: "Canada" } } },
    { location: "Remote (US)", address: { postalAddress: { addressCountry: "United States" } } },
  ],
  publishedAt: "2026-04-07T17:12:35.753+00:00",
  isListed: true,
  isRemote: true,
  workplaceType: "Hybrid",
  address: { postalAddress: { addressRegion: "NY", addressCountry: "USA", addressLocality: "New York City" } },
  jobUrl: "https://jobs.ashbyhq.com/ramp/34413f8d-26bf-4bbc-8ade-eb309a0e2245",
  applyUrl: "https://jobs.ashbyhq.com/ramp/34413f8d-26bf-4bbc-8ade-eb309a0e2245/application",
  descriptionHtml: "<p>We use TypeScript, React and PostgreSQL.</p>",
  descriptionPlain: "We use TypeScript, React and PostgreSQL.",
  compensation: { summaryComponents: [{ compensationType: "Salary", interval: "1 YEAR", currencyCode: "USD", minValue: 211400, maxValue: 290600 }] },
};

describe("Ashby adapter", () => {
  it("maps a posting", () => {
    const job = mapAshbyJob(ASHBY_JOB, { org: "ramp", companyName: "Ramp" });
    expect(job).toMatchObject({
      source: "ashby",
      externalId: ASHBY_JOB.id,
      title: "Software Engineer, Security, Cloud",
      companyName: "Ramp",
      location: "New York, NY (HQ) / Remote (Canada) / Remote (US)",
      workplaceType: "hybrid",
      employmentType: "full_time",
      salaryMin: 211400,
      salaryMax: 290600,
      salaryCurrency: "USD",
      salaryPeriod: "year",
      applyUrl: ASHBY_JOB.applyUrl,
    });
    expect(job.raw).not.toHaveProperty("descriptionHtml");
    expect(normalizedJobSchema.safeParse(job).success).toBe(true);
  });

  it("is not open to someone in Brazil who needs sponsorship (US/Canada remote, NY office, silent on visas)", () => {
    const p = prepareJob(normalizedJobSchema.parse(mapAshbyJob(ASHBY_JOB, { org: "ramp", companyName: "Ramp" })));
    const r = classifyEligibility(
      { title: p.title, location: p.location ?? null, workplace_type: p.workplaceType ?? null, description: p.description ?? null, source: p.source, raw: p.raw },
      BRAZIL,
    );
    expect(r?.verdict).not.toBe("eligible");
  });

  it("collects listed postings only and reports unreadable ones", async () => {
    const ctx: CollectContext = {
      fetch: (async () =>
        new Response(JSON.stringify({ apiVersion: "1", jobs: [ASHBY_JOB, { ...ASHBY_JOB, id: "hidden", isListed: false }, { id: "bad" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as typeof fetch,
    };
    const batch = await ashby.collect({ org: "ramp", companyName: "Ramp" }, ctx);
    expect(batch.jobs.map((j) => j.externalId)).toEqual([ASHBY_JOB.id]);
    expect(batch.problems).toEqual([expect.stringContaining("Unreadable posting bad")]);
  });

  it("requires the company name in its config", async () => {
    await expect(ashby.collect({ org: "ramp" }, { fetch })).rejects.toThrow(/companyName/);
  });
});

// ---------------------------------------------------------------------------
// Screening and cadence
// ---------------------------------------------------------------------------

const BRAZIL: EligibilityProfile = { residenceCountry: "BR", authorizedCountries: ["BR"], needsSponsorshipElsewhere: true, relocation: "anywhere" };
const TECH: ProfileTech[] = ["typescript", "react", "nextjs", "nodejs", "postgresql"].map((slug) => ({ slug, category: "core" as const }));
const dictionary = buildDictionary(TECH);
const MATCHER: Matcher = {
  profile: TECH,
  settings: DEFAULT_MATCH_SETTINGS,
  families: ["engineering"],
  dictionary,
  match: (job) => classify(job, detectTechnologies(job, dictionary), TECH, DEFAULT_MATCH_SETTINGS),
};
const LONG = " We are a small team building developer tools and care about craft, testing and shipping.".repeat(4);
const job = (title: string, location: string, extra = "") => ({
  source: "ashby" as const,
  externalId: title,
  title,
  companyName: "Acme",
  description: `We use TypeScript, React and PostgreSQL.${extra}${LONG}`,
  location,
});

describe("screenJob", () => {
  it("keeps relevant postings open to the owner and marks them strong", () => {
    expect(screenJob(job("Full Stack Engineer", "Remote - Brazil"), MATCHER, BRAZIL)).toMatchObject({ keep: true, strong: true, relevance: "highly_relevant", eligibility: "eligible" });
  });
  it("screens out postings not open to the owner, saying why", () => {
    const s = screenJob(job("Full Stack Engineer", "Remote - US"), MATCHER, BRAZIL)!;
    expect(s).toMatchObject({ keep: false, strong: false, eligibility: "not_eligible" });
    expect(s.reasons[0]).toMatch(/^Not open to you/);
  });
  it("screens out non-engineering roles even at a matching stack", () => {
    const s = screenJob(job("Enterprise Account Executive", "Remote - Brazil"), MATCHER, BRAZIL)!;
    expect(s).toMatchObject({ keep: false, relevance: "irrelevant", eligibility: "eligible" });
  });
  it("keeps unclear eligibility for the Review tab", () => {
    expect(screenJob(job("Backend Engineer", "Berlin"), MATCHER, BRAZIL)).toMatchObject({ keep: true, strong: false, eligibility: "unclear" });
  });
  it("changes its key when the profile changes", () => {
    expect(screenKey(MATCHER, BRAZIL)).not.toBe(screenKey(MATCHER, { ...BRAZIL, relocation: "none" }));
    expect(screenKey(MATCHER, BRAZIL)).toBe(screenKey(MATCHER, { ...BRAZIL }));
  });
});

describe("nextCadence", () => {
  const now = Date.parse("2026-12-10T00:00:00Z");
  const base = { now, lastYieldAt: null, verifiedAt: "2026-12-09T00:00:00Z", createdAt: "2026-12-09T00:00:00Z", sourceType: "ashby" };
  it("collects productive boards every two hours and quiet ones daily", () => {
    expect(nextCadence({ ...base, strongNow: 2 }).nextRunAt).toBe("2026-12-10T02:00:00.000Z");
    expect(nextCadence({ ...base, strongNow: 0 }).nextRunAt).toBe("2026-12-11T00:00:00.000Z");
    expect(nextCadence({ ...base, strongNow: 0, lastYieldAt: "2026-12-08T00:00:00Z" }).nextRunAt).toBe("2026-12-10T06:00:00.000Z");
  });
  it("makes a discovered board dormant after 30 days without a relevant, open posting", () => {
    expect(nextCadence({ ...base, strongNow: 0, lastYieldAt: "2026-11-01T00:00:00Z" }).dormant).toBe(true);
    expect(nextCadence({ ...base, strongNow: 0, lastYieldAt: "2026-11-20T00:00:00Z" }).dormant).toBe(false);
  });
  it("never makes hand-added boards or HN dormant", () => {
    expect(nextCadence({ ...base, verifiedAt: null, createdAt: "2026-01-01T00:00:00Z", strongNow: 0 }).dormant).toBe(false);
    expect(nextCadence({ ...base, sourceType: "hn", verifiedAt: "2026-01-01T00:00:00Z", strongNow: 0 }).dormant).toBe(false);
  });
});

const GH_FOR_CLOSING = { id: 1, title: "Engineer", absolute_url: "https://job-boards.greenhouse.io/acme/jobs/1" } as GreenhouseJob;
const LEVER_FOR_CLOSING = { id: "abc", text: "Engineer", hostedUrl: "https://jobs.lever.co/acme/abc" } as LeverPosting;

describe("closing postings missing from their board", () => {
  it("keys a board by the metadata field its mapper writes", () => {
    const gh = mapGreenhouseJob(GH_FOR_CLOSING, { board: "acme" });
    const lv = mapLeverPosting(LEVER_FOR_CLOSING, { site: "acme", companyName: "Acme", region: "global" });
    const ab = mapAshbyJob(ASHBY_JOB, { org: "ramp", companyName: "Ramp" });
    for (const [type, config, job] of [
      ["greenhouse", { board: "acme" }, gh],
      ["lever", { site: "acme", companyName: "Acme" }, lv],
      ["ashby", { org: "ramp", companyName: "Ramp" }, ab],
    ] as const) {
      const key = closingBoardKey(type, config);
      expect(key).not.toBeNull();
      expect((job.metadata as Record<string, unknown>)[key!.field]).toBe(key!.value);
    }
  });

  it("never closes jobs from HN or a config without its key", () => {
    expect(closingBoardKey("hn", { month: "2026-12" })).toBeNull();
    expect(closingBoardKey("greenhouse", {})).toBeNull();
    expect(closingBoardKey("greenhouse", null)).toBeNull();
    expect(closingBoardKey("career_page", { url: "https://acme.com/careers" })).toBeNull();
  });

  it("needs a previous complete run: one miss is not enough", () => {
    expect(closingCutoff(null)).toBeNull();
    expect(closingCutoff(undefined)).toBeNull();
    expect(closingCutoff("not a date")).toBeNull();
  });

  it("cuts off just before the previous run started, allowing for clock skew", () => {
    const cutoff = closingCutoff("2026-12-10T08:00:00.000Z")!;
    expect(Date.parse("2026-12-10T08:00:00.000Z") - Date.parse(cutoff)).toBe(SKEW_MARGIN_MS);
    // Seen by the previous run (stamped after it started): kept open.
    expect("2026-12-10T08:00:03.000Z" < cutoff).toBe(false);
    // Last seen on the run before that: missing twice, closed.
    expect("2026-12-10T06:00:03.000Z" < cutoff).toBe(true);
  });
});
