import type { TechDefinition, TechPattern } from "./dictionary";

export type DetectedTech = {
  slug: string;
  mentions: number;
  inTitle: boolean;
  /** True when every mention sits in a "nice to have" / "bonus" context. */
  optional: boolean;
};

type CompiledPattern = TechPattern & { slug: string; regex: RegExp; notBeforeRe?: RegExp; notAfterRe?: RegExp };

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Boundaries that treat ".", "+", "#" as part of a token, so "C++" is a whole
// token, "SQL" doesn't fire inside "PostgreSQL" and "Node" doesn't fire inside
// "Node.js" (the "node.js" alias covers that).
const LEFT = "(?<![A-Za-z0-9_.#+])";
const RIGHT = "(?![A-Za-z0-9_+#])(?!\\.[A-Za-z0-9])";

const cache = new WeakMap<TechDefinition[], CompiledPattern[]>();

export function compileDictionary(defs: TechDefinition[]): CompiledPattern[] {
  const hit = cache.get(defs);
  if (hit) return hit;
  const compiled: CompiledPattern[] = [];
  for (const def of defs) {
    for (const p of def.patterns) {
      const alts = p.aliases
        .filter((a) => a.trim().length > 0)
        .map((a) => escapeRegex(a.trim()).replace(/\s+/g, "[\\s-]+"))
        .sort((a, b) => b.length - a.length);
      if (alts.length === 0) continue;
      compiled.push({
        ...p,
        slug: def.slug,
        regex: new RegExp(`${LEFT}(?:${alts.join("|")})${RIGHT}`, p.cs ? "g" : "gi"),
        notBeforeRe: p.notBefore ? new RegExp(`^(?:${p.notBefore})`, "i") : undefined,
        notAfterRe: p.notAfter ? new RegExp(`(?:${p.notAfter})$`, "i") : undefined,
      });
    }
  }
  cache.set(defs, compiled);
  return compiled;
}

const OPTIONAL_HEADING =
  /(nice[\s-]to[\s-]have|bonus|preferred|good[\s-]to[\s-]have|pluses|\ba plus\b|desirable|desired|optional|extra credit)/i;
const OPTIONAL_INLINE =
  /(nice[\s-]to[\s-]have|(?:is|are|as) an? (?:big |huge |strong )?plus|\bbonus\b|\bpreferred\b|good[\s-]to[\s-]have|desirable|familiarity with|exposure to|not required|(?:is|would be) an advantage|plus point)/i;
const HEADING_WORDS =
  /(requirements|qualifications|responsibilities|about|what you|who you|you will|you'll|we offer|benefits|skills|experience|must|nice|bonus|preferred|plus|role|team|stack|tech|perks|why|offer|looking for)/i;
const BULLET = /^\s*(?:[-*•·▪◦‣–—]|\d+[.)])\s+/;

function isHeading(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 70 || BULLET.test(line)) return false;
  if (t.startsWith("#") || t.endsWith(":")) return true;
  const words = t.split(/\s+/).length;
  return words <= 6 && !/[.!?]$/.test(t) && HEADING_WORDS.test(t);
}

type Segment = { text: string; optional: boolean };

/** Split a description into sentence-sized segments, each tagged optional or not. */
export function segmentDescription(description: string): Segment[] {
  const segments: Segment[] = [];
  let optionalSection = false;
  for (const rawLine of description.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (isHeading(rawLine)) {
      optionalSection = OPTIONAL_HEADING.test(line);
      // A heading like "Tech stack: React, Node" also carries technologies.
      segments.push({ text: line, optional: optionalSection });
      continue;
    }
    for (const sentence of line.split(/(?<=[.!?;])\s+(?=[A-Z(])/)) {
      segments.push({ text: sentence, optional: optionalSection || OPTIONAL_INLINE.test(sentence) });
    }
  }
  return segments;
}

type Hit = { slug: string; optional: boolean; inTitle: boolean; conditional?: string[] };

function scan(text: string, optional: boolean, inTitle: boolean, patterns: CompiledPattern[], out: Hit[]) {
  for (const p of patterns) {
    if (p.lineContext && !p.lineContext.test(text)) continue;
    p.regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = p.regex.exec(text)) !== null) {
      const end = m.index + m[0].length;
      if (p.notBeforeRe && p.notBeforeRe.test(text.slice(end))) continue;
      if (p.notAfterRe && p.notAfterRe.test(text.slice(0, m.index))) continue;
      out.push({ slug: p.slug, optional, inTitle, conditional: p.requiresAny });
    }
  }
}

/**
 * Find the technologies mentioned in a job's title and description.
 * Deterministic: same input and dictionary, same output.
 */
export function detectTechnologies(
  input: { title: string; description?: string | null },
  dictionary: TechDefinition[],
): DetectedTech[] {
  const patterns = compileDictionary(dictionary);
  const hits: Hit[] = [];
  scan(input.title, false, true, patterns, hits);
  for (const seg of segmentDescription(input.description ?? "")) {
    scan(seg.text, seg.optional, false, patterns, hits);
  }

  // Patterns with requiresAny count only if an unconditional hit exists for
  // one of the required technologies.
  const unconditional = new Set(hits.filter((h) => !h.conditional).map((h) => h.slug));
  const accepted = hits.filter((h) => !h.conditional || h.conditional.some((s) => unconditional.has(s)));

  const bySlug = new Map<string, DetectedTech>();
  for (const h of accepted) {
    const cur = bySlug.get(h.slug);
    if (!cur) {
      bySlug.set(h.slug, { slug: h.slug, mentions: 1, inTitle: h.inTitle, optional: h.optional && !h.inTitle });
    } else {
      cur.mentions += 1;
      cur.inTitle ||= h.inTitle;
      // One required mention makes the technology required.
      cur.optional = cur.optional && h.optional && !h.inTitle;
    }
  }
  return [...bySlug.values()].sort((a, b) => b.mentions - a.mentions || a.slug.localeCompare(b.slug));
}
