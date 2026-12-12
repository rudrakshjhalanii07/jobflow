// Recruiting-agency involvement, read from what the posting itself says.
//
// The owner's rules (DEVELOPMENT.md, Phase 5A-2): agency jobs are first-class
// opportunities. Involvement is detected from posting content and source
// metadata, never from the company's name; employer, agency and discovery
// source stay separate facts; a confidential client is never guessed; and
// nothing here touches relevance, eligibility or what Discover shows.
//
// Pure and deterministic. Every verdict carries the sentences it rests on, so
// the owner can check it against the posting.

export type AgencyInvolvement =
  /** The posting says a recruiter or agency is hiring for someone else. */
  | "agency"
  /** The posting was read and says nothing of the kind. */
  | "none_found"
  /** There is no posting text to read (LinkedIn alerts, bare links). */
  | "no_text";

export type ClientDisclosure = "disclosed" | "undisclosed" | "unknown";

export type AgencyEvidence = { kind: AgencyEvidenceKind; quote: string };
export type AgencyEvidenceKind = "client" | "agency_self" | "hiring_for" | "confidential" | "staffing";

export type AgencySignal = {
  involvement: AgencyInvolvement;
  /** Only meaningful when involvement is "agency". */
  client: ClientDisclosure;
  /** A client the posting names outright. A suggestion: never stored without the owner. */
  clientName: string | null;
  evidence: AgencyEvidence[];
};

export type AgencyInput = {
  title?: string | null;
  description?: string | null;
};

/** Below this many characters a description is too thin to say "none found". */
const MIN_TEXT = 80;

// Sentences where an employer says it does NOT work with agencies. Agoda,
// for one, ends every posting with one; they must never count as agency.
const DISCLAIMER =
  /\b(unsolicited|speculative cvs?|no (recruitment )?agencies|agencies need not|not (accept|recogni[sz]e|work with|engage)|do not (accept|recogni[sz]e|work with|engage)|don['’]t (accept|work with)|recruitment fee|agency fees?)\b/i;

const CLIENT_WORD = String.raw`(?:esteemed |valued |reputed |prestigious |leading )?client`;

const PATTERNS: { kind: AgencyEvidenceKind; re: RegExp }[] = [
  // "on behalf of our client", "for one of our clients", "representing a client"
  { kind: "client", re: new RegExp(String.raw`\b(on behalf of|hiring for|recruiting for|representing|partnered with|partnering with|working with)\s+(our|a|an|one of our)\s+${CLIENT_WORD}s?\b`, "i") },
  // "Our client, a Series B fintech, is…" (singular: "our clients" is how consultancies talk about customers)
  { kind: "client", re: new RegExp(String.raw`\bour ${CLIENT_WORD}(?!s\b)(?!['’]s\b)\s*(,|is\b|are\b|was\b|has\b|seeks\b|needs\b|wants\b|–|-|—|:|\()`, "i") },
  // "We are a recruitment agency", "XYZ is a staffing firm", "exclusive recruitment partner for"
  {
    kind: "agency_self",
    re: /\b(we are|we['’]re|is)\s+(a|an|the)\s+([\w-]+\s+){0,3}(recruitment|recruiting|staffing|placement|executive search|talent acquisition|hr|manpower)\s+(agency|firm|company|consultancy|consultants|partner|solutions provider)\b/i,
  },
  { kind: "agency_self", re: /\b(exclusive|retained|official)\s+(recruitment|recruiting|hiring|talent)\s+partner\b/i },
  // "Hiring for a leading product-based MNC"
  {
    kind: "hiring_for",
    // Not "looking for a top engineer" or "hiring for a global team": only the
    // phrases that describe an unnamed company.
    re: /\b(hiring|recruiting) for (a|an|one of the)\s+(leading|reputed|well[- ]known|fast[- ]growing|us[- ]based|uk[- ]based|product[- ]based|fortune \d+|renowned|prestigious|mnc)\b/i,
  },
  // Confidential clients
  { kind: "confidential", re: /\b(confidential|undisclosed|stealth[- ]mode)\s+client\b/i },
  { kind: "confidential", re: /\bclient(['’]s)? (name|details|identity)\s+(will|would|shall|can|to)\s+(only )?(be )?(disclosed|shared|revealed)/i },
  { kind: "confidential", re: /\b(name|identity) of the (client|company|employer) (is )?(confidential|will be (disclosed|shared|revealed))/i },
  // Contract staffing: on a vendor's payroll, placed at a client
  { kind: "staffing", re: /\b(third[- ]party|3rd[- ]party|vendor) (payroll|contract)\b/i },
  { kind: "staffing", re: /\b(deployed|placed|stationed) (at|with|to) (the |our )?client(['’]s)?\b/i },
];

const NAME_AFTER_CLIENT = /\b[Oo]ur (?:esteemed |valued |reputed |prestigious |leading )?client,?\s+((?:[A-Z][\w&.'’-]*|[A-Z]{2,})(?:\s+(?:[A-Z][\w&.'’-]*|&|of|and)){0,4})/;
const NOT_A_NAME = new Set(["A", "An", "The", "One", "This", "Our", "We", "They", "It", "Who", "Which", "Based", "Is", "Are", "Has", "In", "As", "For", "With"]);

/** Splits text into sentences (and lines), keeping them short enough to quote. */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function quoteOf(sentence: string, max = 220): string {
  return sentence.length <= max ? sentence : `${sentence.slice(0, max - 1).trimEnd()}…`;
}

/** Pulls a client name only when the posting writes it right after "our client". */
export function clientNameFrom(sentence: string): string | null {
  const m = sentence.match(NAME_AFTER_CLIENT);
  if (!m) return null;
  const words = m[1].split(/\s+/);
  while (words.length && /^(&|of|and)$/.test(words[words.length - 1])) words.pop();
  if (!words.length || NOT_A_NAME.has(words[0])) return null;
  const name = words.join(" ").replace(/[.,'’]+$/, "");
  return name.length >= 2 ? name : null;
}

export function detectAgency(input: AgencyInput): AgencySignal {
  const description = input.description?.trim() ?? "";
  const text = [input.title ?? "", description].filter(Boolean).join("\n");
  const evidence: AgencyEvidence[] = [];
  let clientName: string | null = null;

  for (const sentence of sentences(text)) {
    if (DISCLAIMER.test(sentence)) continue;
    for (const { kind, re } of PATTERNS) {
      if (!re.test(sentence)) continue;
      if (!evidence.some((e) => e.kind === kind && e.quote === quoteOf(sentence))) evidence.push({ kind, quote: quoteOf(sentence) });
      if (kind === "client") clientName ??= clientNameFrom(sentence);
    }
  }

  if (evidence.length === 0) {
    return { involvement: description.length >= MIN_TEXT ? "none_found" : "no_text", client: "unknown", clientName: null, evidence };
  }
  const confidential = evidence.some((e) => e.kind === "confidential");
  return {
    involvement: "agency",
    // A named client wins only if nothing says the client is confidential.
    client: confidential ? "undisclosed" : clientName ? "disclosed" : "unknown",
    clientName: confidential ? null : clientName,
    evidence: evidence.slice(0, 4),
  };
}

export const AGENCY_EVIDENCE_LABELS: Record<AgencyEvidenceKind, string> = {
  client: "Hiring for a client",
  agency_self: "Describes itself as an agency",
  hiring_for: "Hiring for an unnamed company",
  confidential: "Client kept confidential",
  staffing: "Contract staffing for a client",
};
