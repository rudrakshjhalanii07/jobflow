// The eligibility classifier: can the owner actually take this job, given
// where they live, where they may work, whether they need sponsorship, where
// they would move and whether they take contractor work? Separate from
// relevance (lib/matching), built the same way: deterministic rules,
// readable reasons, a manual override.
//
// Each verdict also carries a route, how the job would be taken:
// - remote: from home. Open worldwide, to home or a region containing it ->
//   eligible. Limited to other countries -> not eligible, unless the
//   employer engages international contractors (and the owner takes
//   contractor work) -> likely, or eligible when the contractor clause
//   names home or anywhere. A requirement that only names time zones is not
//   a legal limit -> unclear. Unknown scope -> unclear.
// - in_country: on-site/hybrid in a country where the owner may work ->
//   eligible, given willingness to relocate there.
// - abroad: on-site/hybrid elsewhere, or remote limited to a country the
//   owner would have to move to. Visa sponsorship or relocation help offered
//   -> likely; refused, or existing authorization required -> not eligible;
//   silent -> unclear.
// A location that comes only from the company's office list, on a posting
// that doesn't say whether it is remote, never rejects a job: unclear at
// worst, with no route. A company's headquarters says nothing about where
// its remote staff may live.
// No time-zone rule: none is applied until the owner configures one.

import { ELIGIBILITY, RELOCATION, ROUTES, type Eligibility, type Relocation, type Route } from "@/lib/domain";
import { countryProse, describePlaces, emptyPlaces, fold, hasPlaces, placesInclude, type Places } from "./geo";
import { extractSignals, type EligibilityJob, type EligibilitySignals, type LocationOption } from "./extract";

/**
 * Bump when a rule changes, so stored verdicts can be told apart.
 * 3 (2026-12-11): more German cities, and German names of countries
 * ("Spanien", "Schweiz"), for boards that list offices by city alone.
 */
export const ELIGIBILITY_RULE_VERSION = 3;

export { ELIGIBILITY, RELOCATION, ROUTES, type Eligibility, type Relocation, type Route };

export type EligibilityProfile = {
  residenceCountry: string | null;
  authorizedCountries: string[];
  needsSponsorshipElsewhere: boolean | null;
  relocation: Relocation | null;
  /** Takes international contractor arrangements (Deel, EOR, independent contractor). Default yes. */
  acceptsContractor?: boolean;
  /** Home city, only for reasons ("in Lyon, your city"). */
  homeCity?: string | null;
};

export type EligibilityResult = {
  verdict: Eligibility;
  route: Route | null;
  reasons: string[];
  signals: EligibilitySignals;
};

const RANK: Record<Eligibility, number> = { not_eligible: 0, unclear: 1, likely: 2, eligible: 3 };

/** The classifier runs only once the owner has said where they may work. */
export function isConfigured(p: EligibilityProfile): boolean {
  return p.authorizedCountries.length > 0;
}

type Ctx = {
  profile: EligibilityProfile;
  /** Where the owner would work remotely from. */
  home: string[];
  authorized: Set<string>;
  relocation: Relocation;
  needsSponsorship: boolean;
  /** Whether the contractor route is open, and how far. */
  contractor: "home" | "open" | "elsewhere" | null;
  signals: EligibilitySignals;
};

type Verdict = { verdict: Eligibility; reason: string; route: Route | null };

function placesOf(code: string): Places {
  const p = emptyPlaces();
  p.countries.add(code);
  return p;
}

function includesAny(p: Places, codes: Iterable<string>): string | null {
  for (const c of codes) if (placesInclude(p, c)) return c;
  return null;
}

/** Rough distance in working hours from India, for time-zone reasons. */
function hoursFromIndia(p: Places): string | null {
  const has = (codes: string[]) => codes.some((c) => p.countries.has(c) || p.regions.has(c as never));
  if (has(["US", "CA", "MX", "BR", "AR", "CO", "CL", "north_america", "americas", "latam"])) return "India is about 9½–13½ hours ahead";
  if (has(["GB", "IE", "PT", "DE", "FR", "NL", "ES", "IT", "PL", "europe", "eu", "emea", "dach", "nordics", "benelux"])) return "India is about 3½–5½ hours ahead";
  if (has(["apac", "asia", "south_asia", "southeast_asia", "middle_east", "mena"])) return "within a few hours of India";
  return null;
}

function timeZoneReason(label: string, tz: Places, ctx: Ctx): string {
  const gap = ctx.home.includes("IN") ? hoursFromIndia(tz) : null;
  const home = countryProse(ctx.home[0] ?? "IN");
  return `${label}: asks for working hours in ${describePlaces(tz)} time zones, not a country${gap ? ` (${gap})` : ""}; check whether they hire in ${home}`;
}

/** Remote limited to `allowed`, which excludes home: contractor or relocation, else no. */
function remoteElsewhere(allowed: Places, from: string, ctx: Ctx, label: string): Verdict {
  const t = ctx.signals.text;
  const where = `${describePlaces(allowed)}${from}`;
  const home = countryProse(ctx.home[0] ?? "");

  const elsewhere = includesAny(allowed, ctx.authorized);
  if (elsewhere && ctx.relocation !== "none") {
    return { verdict: "likely", route: "remote", reason: `${label}: open to ${where}; you may work in ${countryProse(elsewhere)} but would need to move there` };
  }

  if (ctx.contractor === "home") {
    return { verdict: "eligible", route: "remote", reason: `${label}: employees in ${where}, but the posting hires contractors in ${describePlaces(t.contractor.places)}, which includes ${home}` };
  }
  if (ctx.contractor === "open") {
    const hard = (hasPlaces(t.restrictedTo) && !includesAny(t.restrictedTo, ctx.home)) || (hasPlaces(t.authRequiredIn) && !includesAny(t.authRequiredIn, ctx.authorized));
    if (hard) {
      return { verdict: "unclear", route: "remote", reason: `${label}: limited to ${where}, but the posting also hires international contractors; ask whether that applies to this role` };
    }
    return { verdict: "likely", route: "remote", reason: `${label}: employees in ${where}; the posting also hires international contractors` };
  }

  // Remote limited to a country the owner could move to: a relocation job.
  if (ctx.relocation === "anywhere") {
    const authElsewhere = hasPlaces(t.authRequiredIn) && !includesAny(t.authRequiredIn, ctx.authorized);
    if (!ctx.needsSponsorship) {
      return { verdict: "likely", route: "abroad", reason: `${label}: remote within ${where}; you'd move there, and you said you don't need sponsorship` };
    }
    if (t.sponsorship !== "refused" && t.sponsorship !== "conflicting" && !authElsewhere) {
      if (t.sponsorship === "offered") return { verdict: "likely", route: "abroad", reason: `${label}: remote within ${where}; the posting offers visa sponsorship, so you'd move there` };
      if (t.relocationHelp) return { verdict: "likely", route: "abroad", reason: `${label}: remote within ${where}; the posting offers relocation help (confirm visa sponsorship)` };
    }
  }
  const contractorNote = ctx.contractor === "elsewhere" ? ` (it hires contractors only in ${describePlaces(t.contractor.places)})` : "";
  return { verdict: "not_eligible", route: "remote", reason: `${label}: limited to ${where}${contractorNote}` };
}

function remoteRule(option: LocationOption | null, ctx: Ctx, label: string): Verdict {
  const t = ctx.signals.text;
  const tzOption = option?.timeZoneOnly && hasPlaces(option.places) ? option.places : null;
  let allowed = option && !tzOption ? option.places : emptyPlaces();
  let from = "";
  if (!hasPlaces(allowed) && hasPlaces(t.restrictedTo)) {
    allowed = t.restrictedTo;
    from = " (from the posting text)";
  }
  if (!hasPlaces(allowed) && hasPlaces(t.authRequiredIn)) {
    allowed = t.authRequiredIn;
    from = " (work authorization required there)";
  }
  const home = countryProse(ctx.home[0] ?? "");

  if (!hasPlaces(allowed)) {
    if (ctx.contractor === "home") return { verdict: "eligible", route: "remote", reason: `${label}: the posting hires contractors in ${describePlaces(t.contractor.places)}, which includes ${home}` };
    const tz = tzOption ?? (hasPlaces(t.timeZones) ? t.timeZones : null);
    if (ctx.contractor === "open") {
      return { verdict: "likely", route: "remote", reason: `${label}: the posting hires international contractors${tz ? ` (working hours in ${describePlaces(tz)} time zones)` : ""}` };
    }
    if (tz) return { verdict: "unclear", route: "remote", reason: timeZoneReason(label, tz, ctx) };
    if (ctx.signals.boardCountry) {
      return {
        verdict: "unclear",
        route: "remote",
        reason: `${label}: the board lists ${countryProse(ctx.signals.boardCountry)} as the posting's country, but the posting doesn't say where remote work is allowed`,
      };
    }
    return { verdict: "unclear", route: "remote", reason: `${label}: the posting doesn't say where remote work is allowed` };
  }
  if (allowed.worldwide) return { verdict: "eligible", route: "remote", reason: `${label}: open worldwide${from}` };

  const inHome = includesAny(allowed, ctx.home);
  if (inHome) return { verdict: "eligible", route: "remote", reason: `${label}: open to ${describePlaces(allowed)}${from}, which includes ${countryProse(inHome)}` };

  return remoteElsewhere(allowed, from, ctx, label);
}

function onsiteRule(places: Places, ctx: Ctx, label: string): Verdict {
  const t = ctx.signals.text;
  const inAuthorized = includesAny(places, ctx.authorized);
  if (inAuthorized) {
    const city = ctx.profile.homeCity?.trim();
    const atHome = city && ` ${fold(label)} `.includes(` ${fold(city)} `);
    if (atHome) return { verdict: "eligible", route: "in_country", reason: `${label}: in ${city}, your city` };
    if (ctx.relocation === "none") {
      return { verdict: "likely", route: "in_country", reason: `${label}: in ${countryProse(inAuthorized)}, where you may work; you said you'd rather not relocate, so check the city` };
    }
    return { verdict: "eligible", route: "in_country", reason: `${label}: in ${countryProse(inAuthorized)}, where you may work` };
  }

  const where = describePlaces(places);
  const abroad = (verdict: Eligibility, reason: string): Verdict => ({ verdict, route: "abroad", reason: `${label}: in ${where}${reason}` });
  if (ctx.relocation !== "anywhere") return abroad("not_eligible", ", outside the countries you'd move to");
  if (!ctx.needsSponsorship) return abroad("likely", "; you said you don't need sponsorship");
  const authElsewhere = hasPlaces(t.authRequiredIn) && !includesAny(t.authRequiredIn, ctx.authorized);
  if (t.sponsorship === "refused") return abroad("not_eligible", ", and the posting says it can't sponsor a visa");
  if (authElsewhere) return abroad("not_eligible", ", and it requires existing work authorization there");
  if (t.sponsorship === "offered") return abroad("likely", "; the posting offers visa sponsorship");
  if (t.sponsorship === "conflicting") return abroad("unclear", "; the posting is contradictory about visa sponsorship");
  if (t.relocationHelp) return abroad("likely", "; the posting offers relocation help (confirm visa sponsorship)");
  return abroad("unclear", "; the posting doesn't mention visa sponsorship or relocation help");
}

/**
 * The location came from the board's office list or posting country, and the
 * posting doesn't say whether the job is remote: often just the headquarters.
 * It never rules the job out.
 */
function fromOffices(v: Verdict, label: string): Verdict {
  if (v.verdict !== "not_eligible") return v;
  return { verdict: "unclear", route: null, reason: `${label}: the only location is the company's office list and the posting doesn't say whether it's remote (${v.reason.replace(/^[^:]*:\s*/, "")})` };
}

function optionVerdict(option: LocationOption, ctx: Ctx): Verdict {
  const label = option.text;
  if (option.remote) return remoteRule(option, ctx, label);
  if (option.timeZoneOnly && hasPlaces(option.places)) return { verdict: "unclear", route: null, reason: timeZoneReason(label, option.places, ctx) };

  let places = option.places;
  let fallback = false;
  if (!hasPlaces(places) && ctx.signals.boardCountry) {
    places = placesOf(ctx.signals.boardCountry);
    fallback = true;
  }
  if (!hasPlaces(places) && hasPlaces(ctx.signals.offices)) {
    places = ctx.signals.offices;
    fallback = true;
  }
  if (!hasPlaces(places)) return { verdict: "unclear", route: null, reason: `${label}: couldn't tell which country this is` };
  if (places.worldwide) return { verdict: "eligible", route: "remote", reason: `${label}: open worldwide` };
  const v = onsiteRule(places, ctx, label);
  return fallback && ctx.signals.workplace === null ? fromOffices(v, label) : v;
}

/** No location at all: decide from the workplace type and the posting text. */
function noLocationVerdict(ctx: Ctx): Verdict {
  const s = ctx.signals;
  if (s.workplace === "remote") return remoteRule(null, ctx, "Remote");
  const label = s.workplace === "hybrid" ? "Hybrid" : s.workplace === "onsite" ? "On-site" : "Location";
  const fallback = s.boardCountry ? placesOf(s.boardCountry) : hasPlaces(s.offices) ? s.offices : null;
  if (fallback) {
    const v = onsiteRule(fallback, ctx, label);
    return s.workplace === null ? fromOffices(v, label) : v;
  }
  if (hasPlaces(s.text.restrictedTo)) return onsiteRule(s.text.restrictedTo, ctx, label);
  if (ctx.contractor === "home" || ctx.contractor === "open") return remoteRule(null, ctx, "Location not given");
  return { verdict: "unclear", route: null, reason: "No location given" };
}

function contractorRoute(signals: EligibilitySignals, profile: EligibilityProfile, home: string[]): Ctx["contractor"] {
  const c = signals.text.contractor;
  if (!c.offered || profile.acceptsContractor === false) return null;
  if (!hasPlaces(c.places)) return "open";
  if (c.places.worldwide || includesAny(c.places, home)) return "home";
  return "elsewhere";
}

export function classifyEligibility(job: EligibilityJob, profile: EligibilityProfile): EligibilityResult | null {
  if (!isConfigured(profile)) return null;
  const signals = extractSignals(job);
  const authorized = new Set(profile.authorizedCountries);
  const home = profile.residenceCountry ? [profile.residenceCountry] : [...authorized];
  const ctx: Ctx = {
    profile,
    home,
    authorized,
    relocation: profile.relocation ?? "within_authorized",
    // Unknown is treated as "needs sponsorship": the cautious reading.
    needsSponsorship: profile.needsSponsorshipElsewhere ?? true,
    contractor: contractorRoute(signals, profile, home),
    signals,
  };

  const verdicts = signals.options.length > 0 ? signals.options.map((o) => optionVerdict(o, ctx)) : [noLocationVerdict(ctx)];
  const best = verdicts.reduce((a, b) => (RANK[b.verdict] > RANK[a.verdict] ? b : a));
  let verdict = best.verdict;
  const reasons = [best.reason];
  // Mention other options that were ruled out, briefly, when the best one is not great.
  for (const v of verdicts) {
    if (v !== best && reasons.length < 3 && RANK[v.verdict] < RANK[best.verdict]) reasons.push(v.reason);
  }

  // Requirements in the text cap the verdict. Citizenship always; location
  // and authorization only for remote work from home (for an on-site or
  // relocation job they describe the location itself, which those rules
  // already weigh). The contractor route was weighed in the remote rule.
  const t = signals.text;
  const outside = (p: Places, codes: Iterable<string>) => hasPlaces(p) && !p.worldwide && !includesAny(p, codes);
  const canMoveTo = (p: Places) => ctx.relocation !== "none" && includesAny(p, authorized) !== null;
  const contractorOpen = ctx.contractor === "home" || ctx.contractor === "open";
  const remoteFromHome = best.route === "remote" && !contractorOpen;
  if (hasPlaces(t.citizenshipIn) && !includesAny(t.citizenshipIn, authorized)) {
    verdict = "not_eligible";
    reasons.unshift(`Requires citizenship of ${describePlaces(t.citizenshipIn)}`);
  } else if (remoteFromHome && outside(t.authRequiredIn, authorized)) {
    // Sponsorship does not apply to remote work from home.
    verdict = "not_eligible";
    reasons.unshift(`Requires existing work authorization in ${describePlaces(t.authRequiredIn)}`);
  } else if (remoteFromHome && verdict !== "not_eligible" && outside(t.restrictedTo, ctx.home) && !canMoveTo(t.restrictedTo)) {
    verdict = "not_eligible";
    reasons.unshift(`The posting limits candidates to ${describePlaces(t.restrictedTo)}`);
  }
  if (t.clearance && verdict !== "not_eligible") {
    verdict = RANK[verdict] > RANK.unclear ? "unclear" : verdict;
    reasons.push("Mentions a security clearance");
  }
  if (verdict !== "not_eligible" && t.sponsorship === "refused" && !reasons.some((r) => r.includes("sponsor"))) {
    reasons.push("Says it can't sponsor visas (only matters if you'd need one)");
  }

  return { verdict, route: best.route, reasons, signals };
}

/** Summary of the signals for storage (`job_eligibility.signals`). */
export function signalsForStorage(s: EligibilitySignals) {
  const places = (p: Places) => ({
    countries: [...p.countries],
    regions: [...p.regions],
    worldwide: p.worldwide,
  });
  return {
    workplace: s.workplace,
    options: s.options.map((o) => ({ text: o.text, remote: o.remote, time_zone_only: o.timeZoneOnly, ...places(o.places) })),
    board_country: s.boardCountry,
    offices: places(s.offices),
    restricted_to: places(s.text.restrictedTo),
    time_zones: places(s.text.timeZones),
    auth_required_in: places(s.text.authRequiredIn),
    citizenship_in: places(s.text.citizenshipIn),
    contractor: { offered: s.text.contractor.offered, ...places(s.text.contractor.places) },
    clearance: s.text.clearance,
    sponsorship: s.text.sponsorship,
    relocation_help: s.text.relocationHelp,
    evidence: s.text.evidence.slice(0, 8),
  };
}
