import { describe, expect, it } from "vitest";
import { CITIES, citiesIn, cityBySlug, cityOptions, cityOrFilter } from "./cities";
import { parseJobListState, jobStateParams } from "./filters";

const slugs = (l: string | null) => citiesIn(l).map((c) => c.slug);

describe("citiesIn", () => {
  it.each([
    ["Mumbai", ["mumbai"]],
    ["Mumbai Metropolitan Region", ["mumbai"]],
    ["Navi Mumbai", ["mumbai"]],
    ["Panvel", ["mumbai"]],
    ["Bangalore, India, ONSITE", ["bengaluru"]],
    ["Bengaluru, Karnataka, India", ["bengaluru"]],
    ["Gurugram", ["delhi-ncr"]],
    ["Noida, Uttar Pradesh, India", ["delhi-ncr"]],
    ["Pune District", ["pune"]],
    ["Zirakpur, India, Hybrid", ["chandigarh"]],
    ["Bangkok based", ["bangkok"]],
    ["Bangkok, Kuala Lumpur", ["bangkok", "kuala-lumpur"]],
    ["SF (Onsite)", ["san-francisco"]],
    ["3 days hybrid in San Carlos, CA", ["san-francisco"]],
    ["On-site (NYC) Full-time", ["new-york"]],
    ["El Segundo, California, United States", ["los-angeles"]],
    ["Berlin / Freiburg / NYC, ONSITE", ["berlin", "new-york"]],
  ])("%s → %j", (location, expected) => {
    expect(slugs(location)).toEqual(expected);
  });

  it.each(["Chicago, IL", "India", "Remote", "REMOTE (US or India)", "Haryana, India", "Chunar", "", null])("whole words only: %j", (location) => {
    // Chicago is its own city, never Goa; a country or "Remote" is no city.
    expect(slugs(location).filter((s) => s !== "chicago")).toEqual([]);
  });
});

describe("cityOptions", () => {
  it("lists only cities your jobs name, India first, most named first", () => {
    const o = cityOptions(["Bangkok", "Bangkok, Thailand", "Mumbai", "Navi Mumbai", "Mumbai", "Jaipur", "Remote", null]);
    expect(o.india.map((c) => c.slug)).toEqual(["mumbai", "jaipur"]);
    expect(o.elsewhere.map((c) => c.slug)).toEqual(["bangkok"]);
  });
});

describe("cityOrFilter", () => {
  it("matches every alias as a whole word, with backslashes doubled for PostgREST", () => {
    expect(cityOrFilter("bengaluru")).toBe('location.imatch."\\\\mbengaluru\\\\M",location.imatch."\\\\mbangalore\\\\M"');
    expect(cityOrFilter("nowhere")).toBeNull();
  });

  it("has no alias that would break the PostgREST filter", () => {
    for (const c of CITIES) for (const a of c.aliases) expect(a).toMatch(/^[\p{L} ]+$/u);
  });
});

describe("the city URL param", () => {
  it("round-trips, and an unknown city is dropped", () => {
    const state = parseJobListState({ city: "delhi-ncr" });
    expect(state.filters.city).toBe("delhi-ncr");
    expect(jobStateParams(state).city).toBe("delhi-ncr");
    expect(parseJobListState({ city: "atlantis" }).filters.city).toBeUndefined();
    expect(cityBySlug("delhi-ncr")?.name).toBe("Delhi NCR");
  });
});
