import { describe, expect, it } from "vitest";
import { classifyEligibility, type EligibilityProfile } from "./classify";
import { readText, splitLocation, type EligibilityJob } from "./extract";
import { findPlaces, parseCountry } from "./geo";

// Fictional profiles. Real owner answers live in the database, not here.
const BRAZIL: EligibilityProfile = {
  residenceCountry: "BR",
  authorizedCountries: ["BR"],
  needsSponsorshipElsewhere: true,
  relocation: "anywhere",
};
const GERMANY_EU: EligibilityProfile = {
  residenceCountry: "DE",
  authorizedCountries: ["DE", "FR", "NL"],
  needsSponsorshipElsewhere: true,
  relocation: "within_authorized",
};

const job = (over: Partial<EligibilityJob>): EligibilityJob => ({
  title: "Software Engineer",
  location: null,
  workplace_type: null,
  description: null,
  source: "manual",
  ...over,
});
const verdict = (j: Partial<EligibilityJob>, p = BRAZIL) => classifyEligibility(job(j), p)?.verdict;
const codes = (text: string) => [...findPlaces(text).countries].sort();

describe("places", () => {
  it("maps cities, states and countries", () => {
    expect(codes("Bengaluru, Karnataka, IN")).toEqual(["IN"]);
    expect(codes("Indianapolis, IN")).toEqual(["US"]);
    expect(codes("San Francisco, CA")).toEqual(["US"]);
    expect(codes("Toronto, ON")).toEqual(["CA"]);
    expect(codes("São Paulo")).toEqual(["BR"]);
    expect(codes("London or Berlin")).toEqual(["DE", "GB"]);
    expect(codes("Remote - U.S.")).toEqual(["US"]);
  });

  it("ignores lower-case words that look like codes", () => {
    expect(codes("Join us in building tools")).toEqual([]);
    expect(codes("Proficient in Go")).toEqual([]);
  });

  it("reads regions and worldwide", () => {
    expect([...findPlaces("Remote (EMEA)").regions]).toEqual(["emea"]);
    expect([...findPlaces("Remote, South Asia").regions]).toEqual(["south_asia"]);
    expect(findPlaces("Anywhere in the world").worldwide).toBe(true);
  });

  it("parses countries typed in Settings, not cities", () => {
    expect(parseCountry("Brazil")).toBe("BR");
    expect(parseCountry("br")).toBe("BR");
    expect(parseCountry("UK")).toBe("GB");
    expect(parseCountry("United States")).toBe("US");
    expect(parseCountry("Berlin")).toBeNull();
    expect(parseCountry("Atlantis")).toBeNull();
  });

  it("splits a location field into alternatives", () => {
    expect(splitLocation("Remote - US; São Paulo | Berlin / London")).toEqual(["Remote - US", "São Paulo", "Berlin", "London"]);
    expect(splitLocation("Remote (US or Canada)")).toEqual(["Remote (US or Canada)"]);
  });
});

describe("posting text", () => {
  it("reads sponsorship", () => {
    expect(readText("We are unable to sponsor visas at this time.").sponsorship).toBe("refused");
    expect(readText("Unfortunately we cannot provide visa sponsorship.").sponsorship).toBe("refused");
    expect(readText("No visa sponsorship is available.").sponsorship).toBe("refused");
    expect(readText("Visa sponsorship is available for this role.").sponsorship).toBe("offered");
    expect(readText("We offer visa sponsorship and relocation support.").sponsorship).toBe("offered");
    expect(readText("Great team. Competitive salary.").sponsorship).toBeNull();
  });

  it("reads location restrictions and work authorization", () => {
    expect([...readText("Candidates must be located in the United States.").restrictedTo.countries]).toEqual(["US"]);
    expect([...readText("This role is US only.").restrictedTo.countries]).toEqual(["US"]);
    expect([...readText("You must be authorized to work in the United Kingdom.").authRequiredIn.countries]).toEqual(["GB"]);
    expect([...readText("US citizenship required.").citizenshipIn.countries]).toEqual(["US"]);
    expect(readText("Security clearance required.").clearance).toBe(true);
  });

  it("ignores phrases that name no place", () => {
    const t = readText("You must be able to work in a fast-paced team. Join us! Python only shops need not apply.");
    expect(t.restrictedTo.countries.size + t.authRequiredIn.countries.size).toBe(0);
  });
});

describe("classifier", () => {
  it("does nothing until the owner configures eligibility", () => {
    expect(classifyEligibility(job({ location: "Berlin" }), { ...BRAZIL, authorizedCountries: [] })).toBeNull();
  });

  it("any location in an authorized country is eligible", () => {
    expect(verdict({ location: "São Paulo", workplace_type: "onsite" })).toBe("eligible");
    expect(verdict({ location: "New York, NY; São Paulo" })).toBe("eligible");
    expect(verdict({ location: "Paris", workplace_type: "hybrid" }, GERMANY_EU)).toBe("eligible");
  });

  it("remote open to the owner's country, a region containing it or worldwide is eligible", () => {
    expect(verdict({ location: "Remote - Brazil" })).toBe("eligible");
    expect(verdict({ location: "Remote (LATAM)" })).toBe("eligible");
    expect(verdict({ location: "Remote - Worldwide" })).toBe("eligible");
    expect(verdict({ location: "Remote", workplace_type: "remote", description: "We hire anywhere in the world." })).toBe("eligible");
    expect(verdict({ location: "Remote - Europe" }, GERMANY_EU)).toBe("eligible");
  });

  it("remote restricted to other countries is not eligible, sponsorship or not", () => {
    expect(verdict({ location: "Remote - US" })).toBe("not_eligible");
    expect(verdict({ location: "Remote (US or Canada)", description: "Visa sponsorship is available." })).toBe("not_eligible");
    expect(verdict({ location: "Remote", workplace_type: "remote", description: "Candidates must be located in the United States." })).toBe("not_eligible");
    expect(verdict({ location: "Remote - Worldwide", description: "You must be authorized to work in the United States." })).toBe("not_eligible");
  });

  it("remote with no stated scope is unclear", () => {
    expect(verdict({ location: "Remote", workplace_type: "remote" })).toBe("unclear");
    const r = classifyEligibility(job({ location: "Remote", workplace_type: "remote", source: "lever", raw: { country: "US" } }), BRAZIL);
    expect(r?.verdict).toBe("unclear");
    expect(r?.reasons[0]).toMatch(/board lists the United States/);
  });

  it("onsite elsewhere depends on sponsorship", () => {
    expect(verdict({ location: "Berlin", description: "We offer visa sponsorship." })).toBe("likely");
    expect(verdict({ location: "Berlin", description: "We are unable to sponsor visas." })).toBe("not_eligible");
    expect(verdict({ location: "Berlin", description: "You must have the right to work in Germany." })).toBe("not_eligible");
    expect(verdict({ location: "Berlin" })).toBe("unclear");
    // The on-site location itself is not a restriction that overrides sponsorship.
    expect(verdict({ location: "London", description: "You must be based in London. Visa sponsorship is available." })).toBe("likely");
  });

  it("respects where the owner would move", () => {
    expect(verdict({ location: "London" }, GERMANY_EU)).toBe("not_eligible");
    expect(verdict({ location: "Rio de Janeiro" }, { ...BRAZIL, relocation: "none" })).toBe("likely");
    expect(verdict({ location: "Remote - France" }, GERMANY_EU)).toBe("likely");
    expect(verdict({ location: "Berlin" }, { ...BRAZIL, needsSponsorshipElsewhere: false })).toBe("likely");
  });

  it("uses structured board fields when the location text is not enough", () => {
    expect(verdict({ location: "HQ", source: "greenhouse", raw: { offices: [{ name: "São Paulo" }] } })).toBe("eligible");
    expect(verdict({ location: "Main office", source: "lever", raw: { country: "BR", workplaceType: "onsite" } })).toBe("eligible");
    expect(verdict({ location: "Anywhere", source: "lever", raw: { workplaceType: "remote" } })).toBe("eligible");
  });

  it("citizenship and clearance requirements cap the verdict", () => {
    expect(verdict({ location: "São Paulo", description: "US citizenship required." })).toBe("not_eligible");
    expect(verdict({ location: "Remote - Worldwide", description: "Requires an active security clearance." })).toBe("unclear");
  });

  it("explains itself", () => {
    const r = classifyEligibility(job({ location: "Remote - US" }), BRAZIL)!;
    expect(r.reasons[0]).toBe("Remote - US: limited to the United States");
    expect(classifyEligibility(job({}), BRAZIL)!.reasons).toEqual(["No location given"]);
  });
});
