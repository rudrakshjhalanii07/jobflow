import { beforeEach, describe, expect, it } from "vitest";
import { greenhouse } from "@/lib/collectors/greenhouse";
import { CollectorError } from "@/lib/collectors/types";
import { isShortLink } from "./ats";
import { parseWhoIsHiring, postToJob, postToLead, type HnPost } from "./hn";
import { checkHnJob, type LinkCheckContext } from "./link-check";
import { resolveLead } from "./resolve";
import type { Screening } from "./screen";
import type { CompanyLead } from "./types";
import { apiAllowedByRobots, clearApiRobotsCache, fetchRedirect, newWebContext, rulesFromResponse } from "./web";

// A fake web: routes by URL; unknown URLs answer 404.
type Route = { status?: number; body?: unknown; type?: string; location?: string };
function fakeWeb(routes: Record<string, Route>, seen: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    const r = routes[url];
    if (!r) return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
    const headers: Record<string, string> = { "content-type": r.type ?? "application/json" };
    if (r.location) headers.location = r.location;
    const body = r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    return new Response(r.status === 301 ? null : body, { status: r.status ?? 200, headers });
  }) as typeof fetch;
}

const post = (html: string): HnPost => ({ id: 50717667, author: "someone", createdAt: "2026-12-01T16:05:00.000Z", html, kind: "whoishiring" });

const strong: Screening = { keep: true, relevance: "relevant", eligibility: "eligible", reasons: [], strong: true };

beforeEach(() => clearApiRobotsCache());

describe("short links (grnh.se)", () => {
  it("recognises Greenhouse short links only", () => {
    expect(isShortLink("https://grnh.se/770pgzv17us")).toBe(true);
    expect(isShortLink("https://grnh.se/")).toBe(false);
    expect(isShortLink("https://grnh.se/embed/x")).toBe(false);
    expect(isShortLink("https://bit.ly/abc123")).toBe(false);
  });

  it("keeps them on the lead and as the apply link, never as the company's site", () => {
    const p = parseWhoIsHiring(
      post('Baton | San Francisco, CA (Hybrid) | Full-Time<p>Apply: <a href="https:&#x2F;&#x2F;grnh.se&#x2F;770pgzv17us">https:&#x2F;&#x2F;grnh.se&#x2F;770pgzv17us</a>'),
    )!;
    expect(p.website).toBeUndefined();
    expect(p.shortLinks).toEqual(["https://grnh.se/770pgzv17us"]);
    expect(postToJob(post(""), p).applyUrl).toBe("https://grnh.se/770pgzv17us");
    expect(postToLead(post(""), p).shortLinks).toEqual(["https://grnh.se/770pgzv17us"]);
  });
});

describe("robots.txt for API hosts", () => {
  it("reads a robots.txt response the RFC 9309 way", () => {
    expect(rulesFromResponse(null).disallow).toEqual(["/"]);
    expect(rulesFromResponse({ status: 503, type: "text/plain", text: "" }).disallow).toEqual(["/"]);
    expect(rulesFromResponse({ status: 404, type: "text/html", text: "" }).disallow).toEqual([]);
    expect(rulesFromResponse({ status: 401, type: "text/plain", text: "Unauthorized" }).disallow).toEqual([]);
  });

  it("refuses a host that allows only another bot (SmartRecruiters' rule)", async () => {
    const f = fakeWeb({
      "https://api.example-ats.com/robots.txt": { type: "text/plain", body: "User-agent: LinkedInBot\nAllow: /v1/companies/\nUser-agent: *\nDisallow: /\n" },
    });
    expect(await apiAllowedByRobots("https://api.example-ats.com/v1/companies/acme/postings", f)).toBe(false);
  });

  it("allows what the existing sources' hosts allow", async () => {
    const f = fakeWeb({
      "https://hacker-news.firebaseio.com/robots.txt": { type: "text/plain", body: "User-agent: *\nAllow: /*.json$\nAllow: /*.json?*$\nDisallow: /\n" },
      "https://boards-api.greenhouse.io/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /embed/\n" },
    });
    expect(await apiAllowedByRobots("https://hacker-news.firebaseio.com/v0/item/1.json", f)).toBe(true);
    expect(await apiAllowedByRobots("https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true", f)).toBe(true);
    expect(await apiAllowedByRobots("https://api.ashbyhq.com/posting-api/job-board/ramp", f)).toBe(true); // 404 -> no rules
  });

  it("stops a collector before it requests a disallowed board", async () => {
    const seen: string[] = [];
    const f = fakeWeb({ "https://boards-api.greenhouse.io/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /v1/\n" } }, seen);
    await expect(greenhouse.collect({ board: "acme" }, { fetch: f })).rejects.toThrow(CollectorError);
    expect(seen).toEqual(["https://boards-api.greenhouse.io/robots.txt"]);
  });
});

describe("following a short link", () => {
  it("reads the redirect without following it, and respects robots.txt", async () => {
    const ok = newWebContext(fakeWeb({ "https://grnh.se/770pgzv17us": { status: 301, location: "https://job-boards.greenhouse.io/baton/jobs/5200002007?gh_src=770pgzv17us" } }));
    expect(await fetchRedirect("https://grnh.se/770pgzv17us", ok)).toBe("https://job-boards.greenhouse.io/baton/jobs/5200002007?gh_src=770pgzv17us");
    const blocked = newWebContext(fakeWeb({ "https://grnh.se/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /\n" } }));
    expect(await fetchRedirect("https://grnh.se/770pgzv17us", blocked)).toBeNull();
  });

  const GH_JOB = { id: 5200002007, title: "Senior Software Engineer", absolute_url: "https://job-boards.greenhouse.io/baton/jobs/5200002007", location: { name: "Remote" }, content: "&lt;p&gt;TypeScript&lt;/p&gt;" };

  it("resolves a lead to the Greenhouse board its short link points at, as the company's own link", async () => {
    const seen: string[] = [];
    const web = newWebContext(
      fakeWeb(
        {
          "https://grnh.se/770pgzv17us": { status: 301, location: "https://job-boards.greenhouse.io/baton/jobs/5200002007?gh_src=770pgzv17us" },
          "https://boards-api.greenhouse.io/v1/boards/baton/jobs?content=true": { body: { jobs: [GH_JOB] } },
          "https://boards-api.greenhouse.io/v1/boards/baton": { body: { name: "Baton" } },
        },
        seen,
      ),
    );
    const lead: CompanyLead = {
      name: "Baton",
      website: "https://grnh.se", // what an older parse stored
      ats: [],
      shortLinks: ["https://grnh.se/770pgzv17us"],
      evidenceUrl: "https://news.ycombinator.com/item?id=50717667",
      source: "hn",
      postedByCompany: true,
      contacts: { emails: [] },
    };
    const r = await resolveLead(lead, web, () => strong);
    expect(r.boards.map((b) => [b.key, b.decision])).toEqual([["greenhouse:baton", "active"]]);
    expect(r.boards[0].signals.ownership).toContain("company's own hiring post");
    expect(r.lead.website).toBeUndefined();
    expect(seen.some((u) => u.startsWith("https://grnh.se/") && !u.endsWith("robots.txt") && u !== "https://grnh.se/770pgzv17us")).toBe(false);
    expect(seen.filter((u) => /ashbyhq|lever\.co/.test(u))).toEqual([]); // no slug guesses
  });

  it("scans the company's own site when the short link lands there", async () => {
    const web = newWebContext(
      fakeWeb({
        "https://grnh.se/288mdz8m2us": { status: 301, location: "https://www.coveo.com/fr/compagnie/carrieres/postes-ouverts?gh_jid=8877145002" },
        "https://www.coveo.com/": { type: "text/html", body: "<html><a href='/careers'>Careers</a></html>" },
        "https://www.coveo.com/careers": { type: "text/html", body: "<html>Open positions</html>" },
      }),
    );
    const lead: CompanyLead = { name: "Coveo", ats: [], shortLinks: ["https://grnh.se/288mdz8m2us"], evidenceUrl: "x", source: "hn", postedByCompany: true, contacts: { emails: [] } };
    const r = await resolveLead(lead, web, () => strong, { guess: false });
    expect(r.lead.website).toBe("https://www.coveo.com");
    expect(r.steps.join("\n")).toMatch(/company's own site \(www\.coveo\.com\)[\s\S]*site www\.coveo\.com: read 2 page/);
  });
});

describe("link check through a short link", () => {
  it("closes an HN job whose short link points at a Greenhouse posting that is gone", async () => {
    const f = fakeWeb({
      "https://hacker-news.firebaseio.com/v0/item/50717667.json": { body: { id: 50717667, text: "Baton | Engineer" } },
      "https://grnh.se/770pgzv17us": { status: 301, location: "https://job-boards.greenhouse.io/baton/jobs/5200002007" },
    });
    const ctx: LinkCheckContext = { fetch: f, web: newWebContext(f), timeoutMs: 5_000, ashbyBoards: new Map() };
    const r = await checkHnJob({ external_id: "50717667", apply_url: "https://grnh.se/770pgzv17us" }, ctx);
    expect(r.result).toMatchObject({ verdict: "closed", evidence: "https://job-boards.greenhouse.io/baton/jobs/5200002007" });
  });
});
