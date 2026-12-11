import { describe, expect, it } from "vitest";
import { listHref } from "@/lib/list-params";
import { activeFilterCount, discoverGate, jobStateParams, parseJobListState, postedSince } from "./filters";

describe("parseJobListState", () => {
  it("has sensible defaults", () => {
    const s = parseJobListState({});
    expect(s).toEqual({ filters: {}, sort: "newest", view: "list", paging: { page: 1, perPage: 25 } });
  });

  it("parses every filter", () => {
    const s = parseJobListState({
      q: " stripe ",
      relevance: "relevant",
      status: "shortlisted",
      source: "greenhouse",
      workplace: "remote",
      employment: "contract",
      exp: "3.5",
      salary: "1800000",
      currency: "inr",
      tech: ["react", "nodejs"],
      posted: "7",
      company: "6f1c1f0e-1d2a-4a8b-9c3d-1e2f3a4b5c6d",
      sort: "salary",
      view: "table",
      page: "2",
      per: "50",
    });
    expect(s.filters).toEqual({
      q: "stripe",
      relevance: "relevant",
      status: "shortlisted",
      source: "greenhouse",
      workplace: "remote",
      employment: "contract",
      exp: 3.5,
      salary: 1_800_000,
      currency: "INR",
      tech: ["react", "nodejs"],
      posted: "7",
      company: "6f1c1f0e-1d2a-4a8b-9c3d-1e2f3a4b5c6d",
    });
    expect(s.sort).toBe("salary");
    expect(s.view).toBe("table");
    expect(s.paging).toEqual({ page: 2, perPage: 50 });
  });

  it("drops invalid values instead of failing the page", () => {
    const s = parseJobListState({
      relevance: "amazing",
      employment: "gig",
      exp: "-1",
      salary: "lots",
      currency: "RUPEES",
      tech: "React!!",
      posted: "365",
      company: "not-a-uuid",
      sort: "random",
      view: "grid",
    });
    expect(s.filters).toEqual({});
    expect(s.sort).toBe("newest");
    expect(s.view).toBe("list");
  });

  it("caps technology filters at five", () => {
    const s = parseJobListState({ tech: "a,b,c,d,e,f,g" });
    expect(s.filters.tech).toEqual(["a", "b", "c", "d", "e"]);
  });
});

describe("URL round trip", () => {
  it("rebuilds the same state from its own params", () => {
    const params = { q: "go", tech: ["go", "postgresql"], exp: "4", sort: "posted", view: "table", page: "3", per: "10" };
    const state = parseJobListState(params);
    const href = listHref("/jobs", jobStateParams(state), { page: "3" });
    const back = Object.fromEntries(
      [...new URL(href, "http://x").searchParams.keys()].map((k) => [k, new URL(href, "http://x").searchParams.getAll(k)]),
    );
    expect(parseJobListState(back)).toEqual(state);
  });

  it("omits defaults from the URL", () => {
    expect(listHref("/jobs", jobStateParams(parseJobListState({})))).toBe("/jobs");
  });

  it("switching view keeps filters and sort but resets the page", () => {
    const state = parseJobListState({ relevance: "relevant", sort: "company", page: "4" });
    expect(listHref("/jobs", jobStateParams(state), { view: "table" })).toBe("/jobs?relevance=relevant&sort=company&view=table");
  });
});

describe("helpers", () => {
  it("counts filters the user set, not forced ones", () => {
    const { filters } = parseJobListState({ status: "shortlisted", q: "x", tech: "react" });
    expect(activeFilterCount(filters)).toBe(3);
    expect(activeFilterCount(filters, { status: "shortlisted" })).toBe(2);
  });

  it("computes the posted-within window", () => {
    expect(postedSince("7", new Date("2026-12-09T12:00:00Z"))).toBe("2026-12-02T12:00:00.000Z");
  });
});

describe("discoverGate", () => {
  const gate = (params: Record<string, string>, configured = true) => discoverGate(parseJobListState(params).filters, configured);

  const OPEN = "or(effective_eligibility.is.null,effective_eligibility.in.(eligible,likely))";
  const NOT_ABROAD = "or(eligibility_route.is.null,eligibility_route.neq.abroad)";
  const RELEVANT = "effective_relevance.in.(highly_relevant,relevant)";

  it("shows relevant jobs open to you that aren't abroad, and always your own submissions", () => {
    expect(gate({})).toBe(`submitted_via.eq.app_form,and(${RELEVANT},${OPEN},${NOT_ABROAD})`);
  });

  it("ignores eligibility and routes until eligibility is set up", () => {
    expect(gate({}, false)).toBe(`submitted_via.eq.app_form,${RELEVANT}`);
  });

  it("lets a chosen filter replace its part of the default", () => {
    expect(gate({ relevance: "review" })).toBe(`submitted_via.eq.app_form,and(${OPEN},${NOT_ABROAD})`);
    expect(gate({ elig: "unclear" })).toBe(`submitted_via.eq.app_form,and(${RELEVANT},${NOT_ABROAD})`);
    expect(gate({ relevance: "review", elig: "unclear" })).toBe(`submitted_via.eq.app_form,${NOT_ABROAD}`);
    expect(gate({ relevance: "review", elig: "unclear", route: "remote" })).toBeNull();
  });

  it("gives jobs abroad their own view, keeping unclear ones but not ruled-out ones", () => {
    expect(gate({ route: "abroad" })).toBe(
      `submitted_via.eq.app_form,and(${RELEVANT},or(effective_eligibility.is.null,effective_eligibility.in.(eligible,likely,unclear)))`,
    );
    expect(parseJobListState({ route: "moon" }).filters.route).toBeUndefined();
  });

  it("is off with show=all, which is not counted as a filter", () => {
    expect(gate({ show: "all" })).toBeNull();
    expect(activeFilterCount(parseJobListState({ show: "all" }).filters)).toBe(0);
    expect(parseJobListState({ show: "everything", elig: "maybe" }).filters).toEqual({});
  });
});
