// Signals for the eligibility classifier: where a job can be done from,
// read from structured board fields first and then from the posting text.
// Pure; tested in eligibility.test.ts.

import { emptyPlaces, findPlaces, hasPlaces, type Places } from "./geo";

export type WorkplaceType = "remote" | "hybrid" | "onsite";

/** The job fields the classifier reads. `raw` is the board payload as stored. */
export type EligibilityJob = {
  title: string;
  location: string | null;
  workplace_type: string | null;
  description: string | null;
  source: string;
  raw?: unknown;
};

/**
 * One place a job can be done: "Remote - US", "Bengaluru". `timeZoneOnly`:
 * the places name working hours ("AMER or EMEA time zones"), not where the
 * person may live or work from.
 */
export type LocationOption = { text: string; remote: boolean; places: Places; timeZoneOnly: boolean };

export type Sponsorship = "offered" | "refused" | "conflicting" | null;

export type TextSignals = {
  /** "must be based in …", "… only", "open to candidates in …". */
  restrictedTo: Places;
  /** "authorized / eligible / right to work in …". */
  authRequiredIn: Places;
  /** "… citizenship required", "must be a … citizen". */
  citizenshipIn: Places;
  /** Working-hours requirements: "remote within US time zones". Not a legal limit. */
  timeZones: Places;
  /**
   * The employer engages people abroad as contractors ("international
   * contractors", "via Deel", "employer of record"). `places`: where, when
   * the posting says ("contractors anywhere", "contractors in LATAM").
   */
  contractor: { offered: boolean; places: Places };
  clearance: boolean;
  sponsorship: Sponsorship;
  /** "Relocation assistance / package / support" offered. */
  relocationHelp: boolean;
  /** Short quotes behind the signals above. */
  evidence: string[];
};

export type EligibilitySignals = {
  workplace: WorkplaceType | null;
  options: LocationOption[];
  /** Lever's posting country (ISO code), when present. */
  boardCountry: string | null;
  /** Greenhouse offices attached to the posting. */
  offices: Places;
  text: TextSignals;
};

/** Working-hours words: "time zones", "EST", "Pacific time", "overlap". */
const TIME_ZONE_WORDS = /\btime[\s-]?zones?\b|\b(?:eastern|central|pacific|mountain)\s+(?:standard\s+)?time\b|\bworking\s+hours\b|\boverlap\b/i;
const TIME_ZONE_CODES = /\b(?:EST|EDT|CST|CDT|PST|PDT|MST|ET|PT|CT|CET|CEST|GMT|UTC|BST|IST)\b/;
/** A hard limit next to the time zone: "US only (EST)", "must be based in". */
const HARD_LIMIT = /\bonly\b|\bmust\s+(?:be\s+)?(?:based|located|resid|liv)|\bauthori[sz]|\bcitizen|\bright\s+to\s+work/i;

export function mentionsTimeZone(text: string): boolean {
  return TIME_ZONE_WORDS.test(text) || TIME_ZONE_CODES.test(text);
}

const REMOTE_WORD = /\b(remote|work from home|wfh|fully distributed|distributed team|anywhere)\b/i;
const ONSITE_WORD = /\b(on[- ]?site|in[- ]office|office[- ]based|hybrid)\b/i;

function record(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asWorkplace(v: string | null | undefined): WorkplaceType | null {
  return v === "remote" || v === "hybrid" || v === "onsite" ? v : null;
}

/** Split a location field into its alternatives: "Remote - US; Bengaluru" -> 2. */
export function splitLocation(location: string): string[] {
  return location
    .split(/\s*(?:;|\||\n|\s\/\s|\s·\s)\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function structured(job: EligibilityJob): { boardCountry: string | null; offices: Places } {
  const raw = record(job.raw);
  let boardCountry: string | null = null;
  const offices = emptyPlaces();
  if (!raw) return { boardCountry, offices };

  if (job.source === "lever" && typeof raw.country === "string" && /^[A-Z]{2}$/.test(raw.country)) {
    boardCountry = raw.country === "UK" ? "GB" : raw.country;
  }
  if (job.source === "greenhouse" && Array.isArray(raw.offices)) {
    for (const o of raw.offices) {
      const office = record(o);
      if (!office) continue;
      for (const key of ["name", "location"] as const) {
        const value = office[key];
        if (typeof value !== "string") continue;
        const p = findPlaces(value);
        p.countries.forEach((c) => offices.countries.add(c));
        p.regions.forEach((r) => offices.regions.add(r));
        offices.matched.push(...p.matched);
      }
    }
  }
  return { boardCountry, offices };
}

function locationOptions(job: EligibilityJob, workplace: WorkplaceType | null): LocationOption[] {
  const parts = job.location ? splitLocation(job.location) : [];
  // No location field: a title like "Engineer (Remote, India)" may carry it.
  if (parts.length === 0) {
    const fromTitle = job.title.match(/\(([^)]{2,60})\)/)?.[1];
    if (fromTitle && (REMOTE_WORD.test(fromTitle) || hasPlaces(findPlaces(fromTitle)))) parts.push(fromTitle);
  }
  return parts.map((text) => {
    const saysRemote = REMOTE_WORD.test(text);
    const saysOnsite = ONSITE_WORD.test(text);
    const remote = saysRemote || (workplace === "remote" && !saysOnsite);
    return { text, remote, places: findPlaces(text), timeZoneOnly: mentionsTimeZone(text) && !HARD_LIMIT.test(text) };
  });
}

// ---------------------------------------------------------------------------
// Posting text
// ---------------------------------------------------------------------------

/** A clause after the trigger phrase: up to the end of the sentence. */
const CLAUSE = String.raw`([^.;:!?\n]{2,90})`;

const RESTRICTION_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\b(?:must|should|need to|needs to|required to|have to|has to)\s+(?:be\s+)?(?:currently\s+|physically\s+)?(?:based|located|living|residing|reside|live|work(?:ing)?\s+from)\s+(?:in|within|from)\s+` + CLAUSE, "gi"),
  new RegExp(String.raw`\b(?:only|exclusively)\s+(?:open\s+to|accepting|considering|hiring)\s+(?:candidates|applicants|people|applications|residents)?\s*(?:who\s+(?:are|live)\s+)?(?:based\s+|located\s+|living\s+|residing\s+)?(?:in|from|within)\s+` + CLAUSE, "gi"),
  new RegExp(String.raw`\bopen\s+to\s+(?:candidates|applicants|residents|people)\s+(?:based\s+|located\s+|living\s+)?(?:in|from|across|within)\s+` + CLAUSE, "gi"),
  new RegExp(String.raw`\b(?:we\s+(?:are\s+)?(?:only\s+)?(?:hiring|recruiting))\s+(?:only\s+)?(?:in|from|across|within)\s+` + CLAUSE, "gi"),
  new RegExp(String.raw`\bremote\s*(?:\(|-|–|—|,|:)?\s*(?:within|in|across|from)\s+(?:the\s+)?` + CLAUSE, "gi"),
  new RegExp(String.raw`\b(?:in|within)\s+the\s+following\s+(?:countries|locations|regions)\s*:?\s*([^.\n]{2,200})`, "gi"),
  // Openness, read the same way: "we hire anywhere in the world", "work from anywhere".
  new RegExp(String.raw`\b(?:hire|hiring|recruit|recruiting|work|working)\s+(?:from\s+)?(anywhere[^.;:!?\n]{0,40})`, "gi"),
];
/** "US only", "EU-only", "(UK only)". The word before "only" must be a place. */
const ONLY_PATTERN = /\b([A-Za-z][A-Za-z.]*(?:\s+[A-Za-z][A-Za-z.]*){0,2})[\s-]+only\b/g;

const AUTH_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\b(?:authori[sz]ed|eligible|legally\s+(?:able|permitted|allowed)|permitted|entitled|able)\s+to\s+work\s+(?:in|within|for)\s+(?:the\s+)?` + CLAUSE, "gi"),
  new RegExp(String.raw`\b(?:right|permission|authori[sz]ation|eligibility)\s+to\s+work\s+(?:in|within)\s+(?:the\s+)?` + CLAUSE, "gi"),
  new RegExp(String.raw`\bwork\s+(?:authori[sz]ation|permit|visa)\s+(?:in|for)\s+(?:the\s+)?` + CLAUSE, "gi"),
];

const CITIZENSHIP_PATTERNS: RegExp[] = [
  /\b((?:[A-Z][A-Za-z.]+\s){0,2}[A-Z][A-Za-z.]+)\s+citizen(?:ship)?\s+(?:is\s+)?(?:required|only|needed|mandatory)/g,
  /\bmust\s+(?:be|hold)\s+(?:a|an)\s+((?:[A-Z][A-Za-z.]+\s){0,2}[A-Z][A-Za-z.]+)\s+(?:citizen|national|passport)/g,
  /\bcitizens?\s+of\s+(?:the\s+)?([^.;:!?\n]{2,40})\s+only\b/gi,
];

/** Employers that hire abroad through contractor or employer-of-record arrangements. */
const CONTRACTOR_PATTERNS: { re: RegExp; international: boolean; hiringContext?: boolean }[] = [
  // "paid through Deel", "via an employer of record". Needs a hiring word nearby
  // ("integrations with Deel" in a product posting is not an arrangement).
  {
    re: /\b(?:via|through|using|with|on)\s+(?:deel|remote\.com|oyster(?:\s*hr)?|papaya(?:\s+global)?|multiplier|velocity\s+global|an?\s+employer\s+of\s+record|an?\s+EOR)\b[^.;!?\n]{0,80}/gi,
    international: true,
    hiringContext: true,
  },
  { re: /\b(?:an?\s+)?employer\s+of\s+record\b[^.;!?\n]{0,80}/gi, international: true, hiringContext: true },
  { re: /\b(?:international|global|overseas|foreign|non-?US|non-?EU|worldwide)\s+(?:independent\s+)?contractors?\b[^.;!?\n]{0,80}/gi, international: true },
  // "candidates outside the US are hired as contractors".
  { re: /\b(?:outside(?:\s+of)?|international(?:ly)?|other\s+countries|abroad)\b[^.;!?\n]{0,60}?\b(?:as|via|through)\s+(?:an?\s+)?(?:independent\s+)?contractors?\b[^.;!?\n]{0,40}/gi, international: true },
  // "contractors anywhere", "contractors in LATAM": the places decide.
  {
    re: /\b(?:independent\s+)?contractors?\s+(?:(?:in|from|across|based\s+in|located\s+in|located)\s+[^.;!?\n]{2,60}|anywhere[^.;!?\n]{0,40}|worldwide|globally|around\s+the\s+world)/gi,
    international: false,
  },
];
const HIRING_WORD = /\b(?:hire|hiring|hired|employ|employed|engage|engaged|pay|paid|contract|onboard|work\s+with\s+(?:people|team\s+members|candidates))\b/i;
/** "outside the US", "non-US": places a contractor clause excludes, not where it hires. */
const EXCLUDED_PLACE = /\boutside(?:\s+of)?\s+(?:the\s+)?(?:[A-Z][\w.]*\s*){1,3}|\bnon-?\s?[A-Z][\w.]*/g;

const RELOCATION_OFFERED: RegExp[] = [
  /\brelocation\s+(?:assistance|support|package|packages|bonus|allowance|help|stipend|benefits?)\b/i,
  /\b(?:help|assist|support)\s+(?:you\s+)?(?:with\s+)?(?:your\s+)?relocat(?:e|ion|ing)\b/i,
  /\brelocation\s+(?:is\s+)?(?:available|offered|provided|covered|supported)\b/i,
];

const NEGATION_BEFORE = /\b(?:not|no|unable|cannot|can['’]?t|won['’]?t|don['’]?t|doesn['’]?t|never)\b[^.;\n]*$/i;

const CLEARANCE = /\b(security|government|secret|ts\/sci|top secret)\s+clearance\b/i;

const SPONSOR_REFUSED: RegExp[] = [
  /\b(?:not|unable\s+to|cannot|can['’]?t|can\s+not|won['’]?t|will\s+not|do\s+not|don['’]?t|does\s+not|doesn['’]?t|are\s+not\s+able\s+to|is\s+not\s+able\s+to)\b[^.;\n]{0,40}\bsponsor/i,
  /\bno\s+(?:visa\s+|work\s+visa\s+|immigration\s+)?sponsorship\b/i,
  /\bsponsorship\s+(?:is\s+)?(?:not|unavailable|isn['’]?t)\b/i,
  /\bwithout\s+(?:the\s+need\s+for\s+|requiring\s+|needing\s+)?(?:current\s+or\s+future\s+|future\s+)?(?:visa\s+|employment\s+visa\s+|immigration\s+)?sponsorship/i,
  /\bnot\s+eligible\s+for\s+(?:visa\s+)?sponsorship\b/i,
];
const SPONSOR_OFFERED: RegExp[] = [
  /\b(?:visa|work\s+visa|immigration)\s+sponsorship\s+(?:is\s+)?(?:available|provided|offered|possible|supported)\b/i,
  /\bsponsorship\s+(?:is\s+)?(?:available|provided|offered|possible)\b/i,
  /\b(?:we|company)\s+(?:can|will|do|are\s+able\s+to|are\s+happy\s+to|are\s+open\s+to)\s+sponsor\b/i,
  /\b(?:offer|provide|including|includes|with)\s+(?:full\s+)?(?:visa\s+sponsorship|visa\s+support|sponsorship\s+for\s+visas?)\b/i,
  /\bvisa\s+(?:support|assistance)\s+(?:is\s+)?(?:available|provided|offered)\b/i,
];

function merge(into: Places, from: Places) {
  from.countries.forEach((c) => into.countries.add(c));
  from.regions.forEach((r) => into.regions.add(r));
  into.worldwide ||= from.worldwide;
  into.matched.push(...from.matched);
}

function quote(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > 120 ? `${t.slice(0, 117)}…` : t;
}

/** Read restrictions, work authorization and sponsorship from posting text. */
export function readText(description: string | null): TextSignals {
  const out: TextSignals = {
    restrictedTo: emptyPlaces(),
    authRequiredIn: emptyPlaces(),
    citizenshipIn: emptyPlaces(),
    timeZones: emptyPlaces(),
    contractor: { offered: false, places: emptyPlaces() },
    clearance: false,
    sponsorship: null,
    relocationHelp: false,
    evidence: [],
  };
  if (!description) return out;
  const text = description.replace(/\s+/g, " ");

  const collect = (patterns: RegExp[], into: Places) => {
    for (const re of patterns) {
      for (const m of text.matchAll(re)) {
        const places = findPlaces(m[1]);
        if (!hasPlaces(places)) continue;
        merge(into, places);
        out.evidence.push(quote(m[0]));
      }
    }
  };
  // A restriction that is about working hours ("remote within US time
  // zones") is kept apart: it limits when, not where. Only the clause's head
  // counts, so "based in the US and work EST hours" stays a restriction.
  for (const re of RESTRICTION_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const places = findPlaces(m[1]);
      if (!hasPlaces(places)) continue;
      const head = m[1].split(/\b(?:and|but|with|while|who|to)\b/i)[0];
      merge(mentionsTimeZone(head) && !HARD_LIMIT.test(m[0]) ? out.timeZones : out.restrictedTo, places);
      out.evidence.push(quote(m[0]));
    }
  }
  collect(AUTH_PATTERNS, out.authRequiredIn);
  collect(CITIZENSHIP_PATTERNS, out.citizenshipIn);
  for (const m of text.matchAll(ONLY_PATTERN)) {
    const places = findPlaces(m[1]);
    // "worldwide only" is not a restriction; a place word must be the whole capture's point.
    if (!hasPlaces(places) || places.worldwide) continue;
    merge(out.restrictedTo, places);
    out.evidence.push(quote(m[0]));
  }

  for (const { re, international, hiringContext } of CONTRACTOR_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const at = m.index ?? 0;
      const before = text.slice(Math.max(0, at - 60), at);
      if (NEGATION_BEFORE.test(before.slice(-40))) continue;
      if (hiringContext && !HIRING_WORD.test(before + m[0])) continue;
      const places = findPlaces(m[0].replace(EXCLUDED_PLACE, " "));
      if (!international && !hasPlaces(places)) continue;
      out.contractor.offered = true;
      merge(out.contractor.places, places);
      out.evidence.push(quote(m[0]));
    }
  }

  const reloc = RELOCATION_OFFERED.map((re) => text.match(re)).find(
    (m) => m && !NEGATION_BEFORE.test(text.slice(Math.max(0, (m.index ?? 0) - 40), m.index)),
  );
  if (reloc) {
    out.relocationHelp = true;
    out.evidence.push(quote(reloc[0]));
  }

  if (CLEARANCE.test(text)) {
    out.clearance = true;
    out.evidence.push(quote(text.match(CLEARANCE)![0]));
  }

  const refused = SPONSOR_REFUSED.map((re) => text.match(re)).find(Boolean);
  // "cannot provide visa sponsorship" contains an offer phrase: skip negated ones.
  const offered = SPONSOR_OFFERED.map((re) => text.match(re)).find(
    (m) => m && !NEGATION_BEFORE.test(text.slice(Math.max(0, (m.index ?? 0) - 40), m.index)),
  );
  if (refused && offered) out.sponsorship = "conflicting";
  else if (refused) out.sponsorship = "refused";
  else if (offered) out.sponsorship = "offered";
  if (refused) out.evidence.push(quote(refused[0]));
  if (offered) out.evidence.push(quote(offered[0]));
  return out;
}

export function extractSignals(job: EligibilityJob): EligibilitySignals {
  let workplace = asWorkplace(job.workplace_type);
  const raw = record(job.raw);
  // Lever's own workplaceType is more precise than an inferred value.
  if (job.source === "lever" && typeof raw?.workplaceType === "string") {
    workplace = asWorkplace(raw.workplaceType.toLowerCase()) ?? workplace;
  }
  const { boardCountry, offices } = structured(job);
  return {
    workplace,
    options: locationOptions(job, workplace),
    boardCountry,
    offices,
    text: readText(job.description),
  };
}
