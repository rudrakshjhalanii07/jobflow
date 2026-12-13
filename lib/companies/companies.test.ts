import { describe, expect, it } from "vitest";
import { companyDetailsSchema, companyDirectory, domainOf, embeddedCount, hasActivity, parseCompanyListState, type CompanyCounts } from "./schema";

const counts = (c: Partial<CompanyCounts> = {}): CompanyCounts => ({ openJobs: 0, jobs: 0, applications: 0, asAgency: 0, contacts: 0, outreach: 0, ...c });
const row = (id: string, name: string, c: Partial<CompanyCounts> = {}) => ({ id, name, updated_at: "2026-12-13T00:00:00Z", counts: counts(c) });

describe("company directory", () => {
  const rows = [
    row("1", "Zeta", { openJobs: 9, jobs: 9 }),
    row("2", "Acme", { applications: 1, openJobs: 2 }),
    row("3", "Hire Partners", { asAgency: 2 }),
    row("4", "Beta", { contacts: 3 }),
    row("5", "Alpha", { openJobs: 1, jobs: 4 }),
  ];
  it("shows only companies with your activity by default, applications first", () => {
    expect(companyDirectory(rows, { show: "active" }).map((r) => r.name)).toEqual(["Hire Partners", "Acme", "Beta"]);
  });
  it("lists everything on 'all', activity first then open jobs", () => {
    expect(companyDirectory(rows, { show: "all" }).map((r) => r.name)).toEqual(["Hire Partners", "Acme", "Beta", "Zeta", "Alpha"]);
  });
  it("searches by name, case-insensitively", () => {
    expect(companyDirectory(rows, { show: "all", q: "ALP" }).map((r) => r.name)).toEqual(["Alpha"]);
  });
  it("counts an agency role as activity but jobs alone as not", () => {
    expect(hasActivity(counts({ asAgency: 1 }))).toBe(true);
    expect(hasActivity(counts({ jobs: 5, openJobs: 5 }))).toBe(false);
  });
});

describe("list state and helpers", () => {
  it("parses show and q, defaulting to yours", () => {
    expect(parseCompanyListState({})).toEqual({ q: undefined, show: "active" });
    expect(parseCompanyListState({ show: "all", q: "  acme " })).toEqual({ q: "acme", show: "all" });
    expect(parseCompanyListState({ show: "bogus" }).show).toBe("active");
  });
  it("reads PostgREST embedded counts", () => {
    expect(embeddedCount([{ count: 4 }])).toBe(4);
    expect(embeddedCount([])).toBe(0);
    expect(embeddedCount(null)).toBe(0);
  });
  it("derives a domain from a website", () => {
    expect(domainOf("https://www.acme.io/careers")).toBe("acme.io");
    expect(domainOf("not a url")).toBeNull();
    expect(domainOf(null)).toBeNull();
  });
  it("validates the edit form", () => {
    const ok = companyDetailsSchema.safeParse({ companyId: "11111111-1111-4111-8111-111111111111", website: "", notes: " hi " });
    expect(ok.success && ok.data).toMatchObject({ website: null, notes: "hi" });
    expect(companyDetailsSchema.safeParse({ companyId: "11111111-1111-4111-8111-111111111111", website: "ftp://x.y" }).success).toBe(false);
  });
});
