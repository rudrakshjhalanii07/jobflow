import { beforeEach, describe, expect, it } from "vitest";
import { classifyEligibility, type EligibilityProfile } from "@/lib/eligibility/classify";
import { normalizedJobSchema, prepareJob } from "@/lib/ingestion/schema";
import { canonicalizeJobUrl } from "@/lib/ingestion/normalize";
import { atsFromUrl, atsRefsInHtml, boardConfig, boardKey, boardUrl, parseBoardKey } from "@/lib/discovery/ats";
import { atsPostingFromUrl, checkHnJob, type LinkCheckContext } from "@/lib/discovery/link-check";
import { clearApiRobotsCache, newWebContext } from "@/lib/discovery/web";
import { boardKey as closingKey } from "./closing";
import { joinLocations } from "./http";
import { adapterFor } from "./index";
import { personio, personioBoardName, personioDefaultFeedUrl, personioEmployment, personioFeedUrl, readPersonioFeed } from "./personio";
import { readRecruiteeFeed, recruitee, recruiteeEmployment, recruiteeFeedUrl, recruiteeTime } from "./recruitee";
import { CollectorError } from "./types";
import { child, parseXml, textOf, toPlain, XmlError } from "./xml";

// Shapes as the feeds answered on 2026-12-11 (descriptions and lists shortened).
const RECRUITEE_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<offers>
  <offer>
    <id>2862974</id>
    <slug>sales-manager-account-executives-100-remote-north-america</slug>
    <title><![CDATA[Sales Manager (Account Executives) - 100% Remote - North America]]></title>
    <description><![CDATA[<p>NOTE: This is a FULLY remote role, but the candidate must be within North America.</p>]]></description>
    <requirements><![CDATA[<ul><li>5+ years in sales</li></ul>]]></requirements>
    <location>Remote job</location>
    <country>United States</country>
    <city>Atlanta</city>
    <country_code>US</country_code>
    <remote>true</remote>
    <hybrid>false</hybrid>
    <on_site>false</on_site>
    <department>Sales</department>
    <employment_type_code>fulltime_permanent</employment_type_code>
    <category>sales</category>
    <salary><min></min><max></max><currency></currency><period></period></salary>
    <tags>
    </tags>
    <company_name>Hostaway</company_name>
    <careers_url>https://careers.hostaway.com/o/sales-manager-account-executives-100-remote-north-america</careers_url>
    <apply_url>https://careers.hostaway.com/o/sales-manager-account-executives-100-remote-north-america/c/new</apply_url>
    <created_at>2026-12-09 18:38:16 UTC</created_at>
    <published_at>2026-12-10 12:42:17 UTC</published_at>
    <close_at></close_at>
    <locations>
      <location><id>1</id><country_code>US</country_code><country>United States</country><state>Georgia</state><name>Atlanta</name><city>Atlanta</city></location>
      <location><id>2</id><country_code>US</country_code><country>United States</country><state>Texas</state><name>Austin - US</name><city>Austin</city></location>
    </locations>
  </offer>
  <offer>
    <id>2859976</id>
    <slug>customer-success-manager-france-5</slug>
    <title><![CDATA[Customer Success Manager France]]></title>
    <description><![CDATA[<p>Your challenge &amp; more</p>]]></description>
    <requirements></requirements>
    <country>Netherlands</country>
    <city>Utrecht</city>
    <country_code>NL</country_code>
    <remote>false</remote>
    <hybrid>true</hybrid>
    <on_site>false</on_site>
    <department>Customer Success</department>
    <employment_type_code>fulltime_fixed_term</employment_type_code>
    <salary><min>3750</min><max>5250</max><currency>EUR</currency><period>month</period></salary>
    <tags><tag>SaaS</tag></tags>
    <company_name>Hostaway</company_name>
    <careers_url>https://jobs.example.com/o/customer-success-manager-france-5</careers_url>
    <apply_url>https://jobs.example.com/o/customer-success-manager-france-5/c/new</apply_url>
    <published_at>2026-12-08 09:00:31 UTC</published_at>
    <locations>
      <location><id>3</id><country_code>NL</country_code><country>Netherlands</country><state>Utrecht</state><name>Utrecht</name><city>Utrecht</city></location>
    </locations>
  </offer>
  <offer>
    <id>1</id>
    <title><![CDATA[No slug]]></title>
  </offer>
</offers>`;

const PERSONIO_FEED = `<?xml version="1.0" encoding="UTF-8"?>

<workzag-jobs>

<position>
    <id>2919711</id>
    <subcompany>Personio SE &amp; Co. KG</subcompany>
    <office>Berlin</office>
    <additionalOffices>
        <office>Munich</office>
    </additionalOffices>
    <department>Go to Market</department>
    <name>(Associate) Account Manager - Medium Business DACH (d/f/m)</name>
    <jobDescriptions>
        <jobDescription>
            <name>The Role: How you&#039;ll make an impact</name>
            <value><![CDATA[<p>This role requires 3 days per week in the office.</p>]]></value>
        </jobDescription>
    </jobDescriptions>
    <jobDescriptionCombined><![CDATA[<h1>The Role</h1><p>This role requires 3 days per week in the office.</p>]]></jobDescriptionCombined>
    <employmentType>permanent</employmentType>
    <seniority>experienced</seniority>
    <schedule>full-time</schedule>
    <createdAt>2026-12-03T10:48:56+00:00</createdAt>
    <applyUrl>https://personio.jobs.personio.de/job/2919711</applyUrl>
</position>

<position>
    <id>2900001</id>
    <subcompany>Heartbeat AI GmbH</subcompany>
    <office>Remote</office>
    <department>Engineering</department>
    <name>Senior Backend Engineer (m/f/d)</name>
    <jobDescriptions>
        <jobDescription>
            <name>Your tasks</name>
            <value><![CDATA[<p>Build APIs in TypeScript.</p>]]></value>
        </jobDescription>
    </jobDescriptions>
    <employmentType>working_student</employmentType>
    <schedule>part-time</schedule>
    <keywords>TypeScript, Postgres</keywords>
    <createdAt>2026-12-01T09:00:00+00:00</createdAt>
</position>

</workzag-jobs>`;

const INDIA_OWNER: EligibilityProfile = {
  residenceCountry: "IN",
  authorizedCountries: ["IN"],
  relocation: "anywhere",
  needsSponsorshipElsewhere: true,
  acceptsContractor: true,
};

type Route = { status?: number; body?: string; type?: string };
function routes(map: Record<string, Route>, seen: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    const r = map[url];
    if (!r) return new Response("", { status: 404 });
    return new Response(r.body ?? "", { status: r.status ?? 200, headers: { "content-type": r.type ?? "text/xml; charset=utf-8" } });
  }) as typeof fetch;
}

beforeEach(() => clearApiRobotsCache());

describe("XML reader", () => {
  it("reads elements, CDATA and entities", () => {
    const root = parseXml(`<?xml version="1.0"?><!-- c --><a x="1 &amp; 2"><b>Tom &amp; Jerry&#039;s &#x2F;</b><c><![CDATA[<p>&amp;</p>]]></c><d/></a>`);
    expect(root.name).toBe("a");
    expect(root.attrs.x).toBe("1 & 2");
    expect(textOf(root, "b")).toBe("Tom & Jerry's /");
    expect(textOf(root, "c")).toBe("<p>&amp;</p>");
    expect(child(root, "d")).toBeDefined();
    expect(textOf(root, "d")).toBeUndefined();
    expect(toPlain(parseXml("<r><t>a</t><t>b</t><u>c</u></r>"))).toEqual({ t: ["a", "b"], u: "c" });
  });

  it("refuses a broken document", () => {
    expect(() => parseXml("<a><b></a>")).toThrow(XmlError);
    expect(() => parseXml("<a>")).toThrow(XmlError);
    expect(() => parseXml("<a><![CDATA[x</a>")).toThrow(XmlError);
    expect(() => parseXml("just text")).toThrow(XmlError);
  });
});

describe("Recruitee adapter", () => {
  it("is registered", () => {
    expect(adapterFor("recruitee")).toBe(recruitee);
  });

  it("maps offers: remote by country, workplace flags, salary, employment, Recruitee's own URL", () => {
    const { jobs, problems, boardName } = readRecruiteeFeed(RECRUITEE_FEED, { company: "hostaway" });
    expect(boardName).toBe("Hostaway");
    expect(problems).toEqual([expect.stringContaining("Unreadable offer 1")]);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      source: "recruitee",
      externalId: "2862974",
      companyName: "Hostaway",
      sourceUrl: "https://hostaway.recruitee.com/o/sales-manager-account-executives-100-remote-north-america",
      applyUrl: "https://careers.hostaway.com/o/sales-manager-account-executives-100-remote-north-america/c/new",
      location: "Remote (United States)",
      workplaceType: "remote",
      employmentType: "full_time",
      salaryMin: undefined,
      publishedAt: "2026-12-10T12:42:17Z",
      expiresAt: undefined,
      metadata: { company: "hostaway", department: "Sales", countries: ["US"] },
    });
    expect(jobs[0].descriptionHtml).toContain("5+ years in sales");
    expect((jobs[0].raw as Record<string, unknown>).description).toBeUndefined();
    expect(jobs[1]).toMatchObject({
      location: "Utrecht, Utrecht, Netherlands",
      workplaceType: "hybrid",
      employmentType: "contract",
      salaryMin: 3750,
      salaryMax: 5250,
      salaryCurrency: "EUR",
      salaryPeriod: "month",
      metadata: { tags: ["SaaS"] },
    });
    for (const j of jobs) expect(normalizedJobSchema.safeParse(j).success).toBe(true);
  });

  it("reads Recruitee's codes and times", () => {
    expect(recruiteeEmployment("parttime_permanent")).toBe("part_time");
    expect(recruiteeEmployment("internship")).toBe("internship");
    expect(recruiteeEmployment("freelance")).toBe("freelance");
    expect(recruiteeEmployment("other")).toBeUndefined();
    expect(recruiteeTime("2026-12-10 12:42:17 UTC")).toBe("2026-12-10T12:42:17Z");
  });

  it("gets eligibility right for someone in India", () => {
    const [northAmerica] = readRecruiteeFeed(RECRUITEE_FEED, { company: "hostaway" }).jobs;
    const prepared = prepareJob(normalizedJobSchema.parse(northAmerica));
    const verdict = classifyEligibility(
      { source: "recruitee", title: prepared.title, location: prepared.location ?? null, workplace_type: prepared.workplaceType ?? null, description: prepared.description ?? null, raw: prepared.raw } as never,
      INDIA_OWNER,
    );
    expect(verdict?.verdict).toBe("not_eligible");
  });

  it("fetches the public XML feed only, never the token-gated JSON API", async () => {
    const seen: string[] = [];
    const batch = await recruitee.collect({ company: "hostaway" }, { fetch: routes({ [recruiteeFeedUrl("hostaway")]: { body: RECRUITEE_FEED } }, seen) });
    expect(seen.filter((u) => !u.endsWith("/robots.txt"))).toEqual(["https://hostaway.recruitee.com/api/feeds/offers.xml"]);
    expect(seen.some((u) => u.includes("/api/offers"))).toBe(false);
    expect(batch.jobs).toHaveLength(2);
  });

  it("explains a missing company, a web page instead of the feed, and robots.txt", async () => {
    await expect(recruitee.collect({ company: "nope" }, { fetch: routes({}) })).rejects.toThrow(/Recruitee company "nope" was not found/);
    const page = routes({ [recruiteeFeedUrl("moved")]: { body: "<html></html>", type: "text/html" } });
    await expect(recruitee.collect({ company: "moved" }, { fetch: page })).rejects.toThrow(/web page, not an XML feed/);
    const blocked = routes({ "https://shut.recruitee.com/robots.txt": { body: "User-agent: *\nDisallow: /api/", type: "text/plain" } });
    await expect(recruitee.collect({ company: "shut" }, { fetch: blocked })).rejects.toThrow(/robots\.txt does not allow/);
    await expect(recruitee.collect({}, { fetch: routes({}) })).rejects.toBeInstanceOf(CollectorError);
  });
});

describe("Personio adapter", () => {
  it("is registered", () => {
    expect(adapterFor("personio")).toBe(personio);
  });

  it("maps positions: offices, combined description or sections, employment", () => {
    const { jobs, problems, boardName } = readPersonioFeed(PERSONIO_FEED, { company: "personio" });
    expect(problems).toEqual([]);
    expect(boardName).toBe("Personio SE & Co. KG");
    expect(jobs[0]).toMatchObject({
      source: "personio",
      externalId: "2919711",
      sourceUrl: "https://personio.jobs.personio.de/job/2919711",
      applyUrl: "https://personio.jobs.personio.de/job/2919711",
      location: "Berlin / Munich",
      workplaceType: undefined,
      employmentType: "full_time",
      publishedAt: "2026-12-03T10:48:56+00:00",
      metadata: { company: "personio", subcompany: "Personio SE & Co. KG", department: "Go to Market", seniority: "experienced" },
    });
    expect(jobs[0].descriptionHtml).toBe("<h1>The Role</h1><p>This role requires 3 days per week in the office.</p>");
    expect(jobs[1]).toMatchObject({
      location: "Remote",
      workplaceType: "remote",
      employmentType: "part_time",
      applyUrl: "https://personio.jobs.personio.de/job/2900001",
      metadata: { keywords: ["TypeScript", "Postgres"] },
    });
    expect(jobs[1].descriptionHtml).toBe("<h3>Your tasks</h3><p>Build APIs in TypeScript.</p>");
    for (const j of jobs) expect(normalizedJobSchema.safeParse(j).success).toBe(true);
    expect(readPersonioFeed(PERSONIO_FEED, { company: "personio", companyName: "Personio" }).jobs[0].companyName).toBe("Personio");
  });

  it("names the board after the entity that matches the company", () => {
    expect(personioBoardName(["Heartbeat AI GmbH", "Heartbeat AI GmbH", "1KOMMA5° GmbH"], "1komma5grad")).toBe("1KOMMA5° GmbH");
    expect(personioBoardName(["Heartbeat AI GmbH", "Acme Berlin GmbH", "Acme Berlin GmbH", "Heartbeat AI GmbH", "Heartbeat AI GmbH"], "acme")).toBe("Acme Berlin GmbH");
    expect(personioBoardName([], "acme")).toBeNull();
    expect(personioEmployment("intern", "full-time")).toBe("internship");
    expect(personioEmployment("fixed_term", "full-time")).toBe("contract");
    expect(personioEmployment("permanent", "full-or-part-time")).toBeUndefined();
  });

  it("fills German-only positions from the default-language feed, with one extra request only when needed", async () => {
    const position = (id: string, text: string) =>
      `<position><id>${id}</id><name>Softwareentwickler (m/w/d)</name><office>Hamburg</office>${text ? `<jobDescriptionCombined><![CDATA[${text}]]></jobDescriptionCombined>` : "<jobDescriptions></jobDescriptions>"}</position>`;
    const english = `<workzag-jobs>${position("1", "<p>English text with TypeScript.</p>")}${position("2", "")}</workzag-jobs>`;
    const german = `<workzag-jobs>${position("1", "")}${position("2", "<p>Wir entwickeln mit TypeScript.</p>")}</workzag-jobs>`;
    const seen: string[] = [];
    const f = routes({ [personioFeedUrl("acme")]: { body: english }, [personioDefaultFeedUrl("acme")]: { body: german } }, seen);
    const batch = await personio.collect({ company: "acme" }, { fetch: f });
    expect(batch.jobs.map((j) => j.descriptionHtml)).toEqual(["<p>English text with TypeScript.</p>", "<p>Wir entwickeln mit TypeScript.</p>"]);
    expect(seen.filter((u) => !u.endsWith("/robots.txt"))).toEqual([personioFeedUrl("acme"), personioDefaultFeedUrl("acme")]);

    const allEnglish = routes({ [personioFeedUrl("en")]: { body: `<workzag-jobs>${position("1", "<p>x</p>")}</workzag-jobs>` } }, (seen.length = 0, seen));
    await personio.collect({ company: "en" }, { fetch: allEnglish });
    expect(seen.filter((u) => !u.endsWith("/robots.txt"))).toEqual([personioFeedUrl("en")]);

    // The second feed failing doesn't fail the board: the English result stands, with a note.
    const half = routes({ [personioFeedUrl("half")]: { body: english } });
    const partial = await personio.collect({ company: "half" }, { fetch: half, retryDelaysMs: [] });
    expect(partial.jobs).toHaveLength(2);
    expect(partial.problems).toEqual([expect.stringMatching(/^1 positions have no English text/)]);
  });

  it("reads an empty board and refuses a page that isn't the feed", async () => {
    const empty = routes({ [personioFeedUrl("tado")]: { body: `<?xml version="1.0"?>\n<workzag-jobs>\n\n</workzag-jobs>` } });
    await expect(personio.collect({ company: "tado" }, { fetch: empty })).resolves.toMatchObject({ jobs: [], problems: [] });
    await expect(personio.collect({ company: "nope" }, { fetch: routes({}) })).rejects.toThrow(/Personio company "nope" was not found/);
    const wrong = routes({ [personioFeedUrl("x")]: { body: "<offers></offers>" } });
    await expect(personio.collect({ company: "x" }, { fetch: wrong })).rejects.toThrow(/unexpected shape/);
  });
});

describe("location text", () => {
  it("fits many locations into the field's limit", () => {
    expect(joinLocations(["Berlin", "Munich", "Berlin", " "])).toBe("Berlin / Munich");
    expect(joinLocations([])).toBeUndefined();
    const countries = Array.from({ length: 40 }, (_, i) => `Remote (Country number ${i})`);
    const text = joinLocations(countries)!;
    expect(text.length).toBeLessThanOrEqual(300);
    expect(text).toMatch(/^Remote \(Country number 0\) \/ .* \/ \+\d+ more$/);
    expect(joinLocations(["x".repeat(400), "y"])!.length).toBeLessThanOrEqual(300);
  });
});

describe("Recruitee and Personio URLs", () => {
  it("recognises boards, postings and feeds", () => {
    expect(atsFromUrl("https://bunq.recruitee.com/")).toEqual({ type: "recruitee", slug: "bunq" });
    expect(atsFromUrl("https://hostaway.recruitee.com/o/sales-manager/c/new")).toEqual({ type: "recruitee", slug: "hostaway" });
    expect(atsFromUrl("https://hostaway.recruitee.com/api/feeds/offers.xml")).toEqual({ type: "recruitee", slug: "hostaway" });
    expect(atsFromUrl("https://personio.jobs.personio.de/job/2919711?language=en")).toEqual({ type: "personio", slug: "personio" });
    expect(atsFromUrl("https://acme-gmbh.jobs.personio.com/")).toEqual({ type: "personio", slug: "acme-gmbh" });
    expect(atsRefsInHtml(`<a href="https://channable.recruitee.com/">Jobs</a>`)).toEqual([{ type: "recruitee", slug: "channable" }]);
  });

  it("ignores the ATSs' own sites", () => {
    expect(atsFromUrl("https://recruitee.com/pricing")).toBeNull();
    expect(atsFromUrl("https://careers.recruitee.com/")).toBeNull();
    expect(atsFromUrl("https://support.recruitee.com/en/articles/1")).toBeNull();
    expect(atsFromUrl("https://www.personio.de/")).toBeNull();
    expect(atsFromUrl("https://jobs.personio.de/")).toBeNull();
    expect(atsFromUrl("https://developer.personio.de/docs")).toBeNull();
  });

  it("builds keys, board pages and configs", () => {
    const r = { type: "recruitee" as const, slug: "bunq" };
    expect(boardKey(r)).toBe("recruitee:bunq");
    expect(parseBoardKey("recruitee:bunq")).toEqual(r);
    expect(boardUrl(r)).toBe("https://bunq.recruitee.com/");
    expect(boardConfig(r, "bunq")).toEqual({ company: "bunq", companyName: "bunq" });
    const p = { type: "personio" as const, slug: "personio" };
    expect(parseBoardKey("personio:personio")).toEqual(p);
    expect(boardUrl(p)).toBe("https://personio.jobs.personio.de/");
    expect(closingKey("recruitee", { company: "bunq" })).toEqual({ field: "company", value: "bunq" });
    expect(closingKey("personio", { company: "personio" })).toEqual({ field: "company", value: "personio" });
    expect(parseBoardKey("smartrecruiters:x")).toBeNull();
  });

  it("gives postings one canonical URL for dedup across sources", () => {
    expect(canonicalizeJobUrl("https://Hostaway.recruitee.com/o/Sales-Manager/c/new?utm_source=hn")).toEqual({
      canonicalUrl: "https://hostaway.recruitee.com/o/sales-manager",
      platform: "recruitee",
      platformId: "hostaway/sales-manager",
    });
    expect(canonicalizeJobUrl("https://personio.jobs.personio.com/job/2919711?language=en")).toEqual({
      canonicalUrl: "https://personio.jobs.personio.de/job/2919711",
      platform: "personio",
      platformId: "2919711",
    });
  });
});

describe("Recruitee and Personio in the HN link check", () => {
  it("reads posting links", () => {
    expect(atsPostingFromUrl("https://hostaway.recruitee.com/o/sales-manager/c/new")).toEqual({ type: "recruitee", slug: "hostaway", id: "sales-manager" });
    expect(atsPostingFromUrl("https://hostaway.recruitee.com/")).toBeNull();
    expect(atsPostingFromUrl("https://personio.jobs.personio.de/job/2919711")).toEqual({ type: "personio", slug: "personio", id: "2919711" });
  });

  it("closes a job whose posting left the feed and keeps one still listed", async () => {
    const f = routes({
      "https://hacker-news.firebaseio.com/v0/item/1.json": { body: JSON.stringify({ id: 1, text: "Hostaway | Sales" }), type: "application/json" },
      "https://hacker-news.firebaseio.com/v0/item/2.json": { body: JSON.stringify({ id: 2, text: "Personio | AM" }), type: "application/json" },
      [recruiteeFeedUrl("hostaway")]: { body: RECRUITEE_FEED },
      [personioFeedUrl("personio")]: { body: PERSONIO_FEED },
    });
    const ctx: LinkCheckContext = { fetch: f, web: newWebContext(f), timeoutMs: 5_000, ashbyBoards: new Map() };
    const gone = await checkHnJob({ external_id: "1", apply_url: "https://hostaway.recruitee.com/o/filled-role" }, ctx);
    expect(gone.result.verdict).toBe("closed");
    const open = await checkHnJob({ external_id: "2", apply_url: "https://personio.jobs.personio.de/job/2919711" }, ctx);
    expect(open.result.verdict).toBe("open");
  });
});
