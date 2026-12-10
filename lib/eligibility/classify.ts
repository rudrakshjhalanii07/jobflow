// The eligibility classifier: can the owner actually take this job, given
// where they live, where they may work, whether they need sponsorship and
// where they would move? Separate from relevance (lib/matching), built the
// same way: deterministic rules, readable reasons, a manual override.
//
// Rules (docs/ARCHITECTURE.md, "Eligibility classifier"):
// - any location in a country where the owner may work (onsite, hybrid or
//   remote) -> eligible, given willingness to relocate there;
// - remote open to the owner's country, worldwide, or a region containing
//   it -> eligible;
// - remote restricted to other countries -> not eligible (sponsorship does
//   not apply to remote roles);
// - onsite/hybrid elsewhere: "sponsorship available" -> likely; "no
//   sponsorship" or an authorization requirement -> not eligible; silent ->
//   unclear.
// No time-zone rule: none is applied until the owner configures one.

import { ELIGIBILITY, RELOCATION, type Eligibility, type Relocation } from "@/lib/domain";
import { countryProse, describePlaces, emptyPlaces, hasPlaces, placesInclude, type Places } from "./geo";
import { extractSignals, type EligibilityJob, type EligibilitySignals, type LocationOption } from "./extract";

/** Bump when a rule changes, so stored verdicts can be told apart. */
export const ELIGIBILITY_RULE_VERSION = 1;

export { ELIGIBILITY, RELOCATION, type Eligibility, type Relocation };

export type EligibilityProfile = {
  residenceCountry: string | null;
  authorizedCountries: string[];
  needsSponsorshipElsewhere: boolean | null;
  relocation: Relocation | null;
};

export type EligibilityResult = {
  verdict: Eligibility;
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
  signals: EligibilitySignals;
};

type Verdict = { verdict: Eligibility; reason: string; remote: boolean };

function placesOf(code: string): Places {
  const p = emptyPlaces();
  p.countries.add(code);
  return p;
}

function includesAny(p: Places, codes: Iterable<string>): string | null {
  for (const c of codes) if (placesInclude(p, c)) return c;
  return null;
}

function remoteVerdict(places: Places, ctx: Ctx, label: string): Verdict {
  return { ...remoteRule(places, ctx, label), remote: true };
}

function remoteRule(places: Places, ctx: Ctx, label: string): Omit<Verdict, "remote"> {
  const t = ctx.signals.text;
  let allowed = places;
  let from = "";
  if (!hasPlaces(allowed) && hasPlaces(t.restrictedTo)) {
    allowed = t.restrictedTo;
    from = " (from the posting text)";
  }
  if (!hasPlaces(allowed) && hasPlaces(t.authRequiredIn)) {
    allowed = t.authRequiredIn;
    from = " (work authorization required there)";
  }
  if (!hasPlaces(allowed)) {
    if (ctx.signals.boardCountry) {
      return {
        verdict: "unclear",
        reason: `${label}: the board lists ${countryProse(ctx.signals.boardCountry)} as the posting's country, but the posting doesn't say where remote work is allowed`,
      };
    }
    return { verdict: "unclear", reason: `${label}: the posting doesn't say where remote work is allowed` };
  }
  if (allowed.worldwide) return { verdict: "eligible", reason: `${label}: open worldwide${from}` };

  const home = includesAny(allowed, ctx.home);
  if (home) return { verdict: "eligible", reason: `${label}: open to ${describePlaces(allowed)}${from}, which includes ${countryProse(home)}` };

  const elsewhere = includesAny(allowed, ctx.authorized);
  if (elsewhere && ctx.relocation !== "none") {
    return { verdict: "likely", reason: `${label}: open to ${describePlaces(allowed)}${from}; you may work in ${countryProse(elsewhere)} but would need to move there` };
  }
  return { verdict: "not_eligible", reason: `${label}: limited to ${describePlaces(allowed)}${from}` };
}

function onsiteVerdict(places: Places, ctx: Ctx, label: string): Verdict {
  return { ...onsiteRule(places, ctx, label), remote: false };
}

function onsiteRule(places: Places, ctx: Ctx, label: string): Omit<Verdict, "remote"> {
  const t = ctx.signals.text;
  const inAuthorized = includesAny(places, ctx.authorized);
  if (inAuthorized) {
    if (ctx.relocation === "none") {
      return { verdict: "likely", reason: `${label}: in ${countryProse(inAuthorized)}, where you may work; you said you'd rather not relocate, so check the city` };
    }
    return { verdict: "eligible", reason: `${label}: in ${countryProse(inAuthorized)}, where you may work` };
  }

  const where = describePlaces(places);
  if (ctx.relocation !== "anywhere") {
    return { verdict: "not_eligible", reason: `${label}: in ${where}, outside the countries you'd move to` };
  }
  if (!ctx.needsSponsorship) {
    return { verdict: "likely", reason: `${label}: in ${where}; you said you don't need sponsorship` };
  }
  const authElsewhere = hasPlaces(t.authRequiredIn) && !includesAny(t.authRequiredIn, ctx.authorized);
  if (t.sponsorship === "refused") return { verdict: "not_eligible", reason: `${label}: in ${where}, and the posting says it can't sponsor a visa` };
  if (authElsewhere) return { verdict: "not_eligible", reason: `${label}: in ${where}, and it requires existing work authorization there` };
  if (t.sponsorship === "offered") return { verdict: "likely", reason: `${label}: in ${where}; the posting offers visa sponsorship` };
  if (t.sponsorship === "conflicting") return { verdict: "unclear", reason: `${label}: in ${where}; the posting is contradictory about visa sponsorship` };
  return { verdict: "unclear", reason: `${label}: in ${where}; the posting doesn't mention visa sponsorship` };
}

function optionVerdict(option: LocationOption, ctx: Ctx): Verdict {
  const label = option.text;
  if (option.remote) return remoteVerdict(option.places, ctx, label);

  let places = option.places;
  if (!hasPlaces(places) && ctx.signals.boardCountry) places = placesOf(ctx.signals.boardCountry);
  if (!hasPlaces(places) && hasPlaces(ctx.signals.offices)) places = ctx.signals.offices;
  if (!hasPlaces(places)) return { verdict: "unclear", reason: `${label}: couldn't tell which country this is`, remote: false };
  if (places.worldwide) return { verdict: "eligible", reason: `${label}: open worldwide`, remote: false };
  return onsiteVerdict(places, ctx, label);
}

/** No location at all: decide from the workplace type and the posting text. */
function noLocationVerdict(ctx: Ctx): Verdict {
  const s = ctx.signals;
  if (s.workplace === "remote") return remoteVerdict(emptyPlaces(), ctx, "Remote");
  const fallback = s.boardCountry
    ? placesOf(s.boardCountry)
    : hasPlaces(s.offices)
      ? s.offices
      : hasPlaces(s.text.restrictedTo)
        ? s.text.restrictedTo
        : null;
  if (fallback) return onsiteVerdict(fallback, ctx, s.workplace === "hybrid" ? "Hybrid" : "On-site");
  return { verdict: "unclear", reason: "No location given", remote: false };
}

export function classifyEligibility(job: EligibilityJob, profile: EligibilityProfile): EligibilityResult | null {
  if (!isConfigured(profile)) return null;
  const signals = extractSignals(job);
  const authorized = new Set(profile.authorizedCountries);
  const ctx: Ctx = {
    profile,
    home: profile.residenceCountry ? [profile.residenceCountry] : [...authorized],
    authorized,
    relocation: profile.relocation ?? "within_authorized",
    // Unknown is treated as "needs sponsorship": the cautious reading.
    needsSponsorship: profile.needsSponsorshipElsewhere ?? true,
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
  // and authorization only for remote work (for an on-site job they describe
  // the location itself, which the on-site rules already weigh).
  const t = signals.text;
  const outside = (p: Places, codes: Iterable<string>) => hasPlaces(p) && !p.worldwide && !includesAny(p, codes);
  const canMoveTo = (p: Places) => ctx.relocation !== "none" && includesAny(p, authorized) !== null;
  if (hasPlaces(t.citizenshipIn) && !includesAny(t.citizenshipIn, authorized)) {
    verdict = "not_eligible";
    reasons.unshift(`Requires citizenship of ${describePlaces(t.citizenshipIn)}`);
  } else if (best.remote && outside(t.authRequiredIn, authorized)) {
    // Sponsorship does not apply to remote roles.
    verdict = "not_eligible";
    reasons.unshift(`Requires existing work authorization in ${describePlaces(t.authRequiredIn)}`);
  } else if (best.remote && verdict !== "not_eligible" && outside(t.restrictedTo, ctx.home) && !canMoveTo(t.restrictedTo)) {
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

  return { verdict, reasons, signals };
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
    options: s.options.map((o) => ({ text: o.text, remote: o.remote, ...places(o.places) })),
    board_country: s.boardCountry,
    offices: places(s.offices),
    restricted_to: places(s.text.restrictedTo),
    auth_required_in: places(s.text.authRequiredIn),
    citizenship_in: places(s.text.citizenshipIn),
    clearance: s.text.clearance,
    sponsorship: s.text.sponsorship,
    evidence: s.text.evidence.slice(0, 8),
  };
}

